import type { ChildProcess } from 'node:child_process';
import { parseInstallerFailure, type InstallerFailure } from '../shared/installerFailure';
import { evictionCount, toolCompletion } from './native/ToolActions';
import { createToolLineFramer, MAX_TOOL_JOBS, MAX_TOOL_LOGS } from './ToolActionConsole';
import type { ToolOperationClaim } from './ToolOperationAdmission';

export interface ToolActionJob {
  id: string;
  action: string;
  tool?: 'comfyui' | 'aitoolkit';
  startedAt: number;
  endedAt?: number;
  status: 'running' | 'completed' | 'failed';
  exitCode?: number | null;
  logs: string[];
  logStart: number;
  logEnd: number;
  droppedLogs: number;
  error?: string;
  verifyFailure?: InstallerFailure;
}

interface JobIO {
  spawn(): ChildProcess;
  broadcast(event: string, payload: Record<string, unknown>): void;
  useSage(): void;
  invalidate(): void;
}

export function latestToolJobs(jobs: Map<string, ToolActionJob>) {
  const latest: Record<'comfyui' | 'aitoolkit', ToolActionJob | null> = { comfyui: null, aitoolkit: null };
  for (const job of jobs.values()) if (job.tool) latest[job.tool] = job;
  return latest;
}

export function runToolJob(jobs: Map<string, ToolActionJob>, action: string, tool: ToolActionJob['tool'],
  claim: ToolOperationClaim | undefined, io: JobIO): ToolActionJob {
  const id = crypto.randomUUID();
  if (claim) claim.actionId = id;
  const job: ToolActionJob = {
    id, action, tool, startedAt: Date.now(), status: 'running',
    logs: [], logStart: 0, logEnd: 0, droppedLogs: 0,
  };
  let excess = evictionCount(jobs.size, MAX_TOOL_JOBS);
  for (const [key, previous] of jobs) {
    if (!excess) break;
    if (previous.status === 'running') continue;
    jobs.delete(key);
    --excess;
  }
  jobs.set(id, job);

  // Keep verification evidence private and independent of bounded log history.
  // A terminal failure on either pipe overrides any prior success marker.
  let verified = false;
  let malformedFailure = false;
  const appendLog = (line: string, stream: 'stdout' | 'stderr') => {
    const failure = parseInstallerFailure(line);
    if (failure) {
      job.verifyFailure = failure;
      const nextStep = failure.nextSteps[0];
      job.error = `${failure.title} (${failure.code})` + (nextStep ? ' - ' + nextStep : '');
      return;
    }
    if (line.trimStart().startsWith('UMBRA_VERIFY_FAIL|')) malformedFailure = true;
    if (stream === 'stdout' && line === 'UMBRA_VERIFY_OK|setup-tools') verified = true;
    const sequence = job.logEnd++;
    job.logs.push(line);
    if (job.logs.length > MAX_TOOL_LOGS) job.logs.shift();
    job.logStart = job.droppedLogs = job.logEnd - job.logs.length;
    io.broadcast('log_tool_action', {
      actionId: id, action, tool: tool || null, stream, message: line,
      sequence, logStart: job.logStart, logEnd: job.logEnd, droppedLogs: job.droppedLogs,
    });
  };
  const stdout = createToolLineFramer(line => appendLog(line, 'stdout'));
  const stderr = createToolLineFramer(line => appendLog(line, 'stderr'));

  const finalize = (code: number | null, processError?: Error) => {
    if (job.status !== 'running') return;
    try {
      stdout.end();
      stderr.end();
      const decision = toolCompletion(tool, action, !!processError, !!job.verifyFailure, code, verified, malformedFailure);
      job.exitCode = code;
      job.endedAt = Date.now();
      job.status = decision.status;
      if (decision.processError) job.error = processError?.message || 'spawn failed';
      if (decision.exitError) job.error ||= `setup-tools exited with code ${code ?? 'unknown'}`;
      if (decision.useSage) io.useSage();
      io.invalidate();
    } finally {
      claim?.release();
    }
    io.broadcast('log_tool_action_status', {
      actionId: id, action, tool: tool || null, status: job.status, exitCode: code, error: job.error,
      verifyFailure: job.verifyFailure, logs: [...job.logs],
      logStart: job.logStart, logEnd: job.logEnd, droppedLogs: job.droppedLogs,
    });
  };

  let proc: ChildProcess;
  try { proc = io.spawn(); }
  catch (error) {
    finalize(null, error instanceof Error ? error : new Error(String(error)));
    return job;
  }
  proc.stdout?.on('data', chunk => stdout.write(chunk));
  proc.stderr?.on('data', chunk => stderr.write(chunk));
  let spawnError: Error | undefined;
  proc.once('error', error => { spawnError = error; });
  proc.once('close', code => finalize(code, spawnError));
  return job;
}
