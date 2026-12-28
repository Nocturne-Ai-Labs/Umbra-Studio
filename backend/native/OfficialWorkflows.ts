import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { bloodRoot, runBlood } from './BloodSession';
import { CoreError, decodeBlood } from './CoreError';
import type { OfficialApiGraph, OfficialWorkflowCapture } from '../OfficialVideoWorkflowService';
import type { OfficialVideoWorkflowId } from '../../shared/umbra-ui/officialVideoWorkflow';

type Selection = { workflowId: OfficialVideoWorkflowId; captureId: string };
type Pin = { workflowId: OfficialVideoWorkflowId; sourceSha256: string };
type NativeExports = { workflowText: string; apiText: string };

export const readOfficialSource = (directory: string, pin: Pin) =>
  runBlood<string>('official-workflows', { action: 'source', directory, ...pin });

export const inspectOfficialSource = (directory: string, pin: Pin) =>
  runBlood<string[]>('official-workflows', { action: 'inventory', directory, ...pin });

export async function readOfficialCapture(directory: string, { workflowId, captureId }: Selection) {
  const { document } = await runBlood<{ document: any }>('official-workflows', { action: 'load', directory, workflowId, captureId });
  return document;
}

export async function verifyOfficialExports(directory: string, { workflowId, captureId }: Selection,
  { workflowTextSha256, apiTextSha256 }: NonNullable<OfficialWorkflowCapture['nativeExport']>) {
  if (typeof workflowTextSha256 !== 'string' || typeof apiTextSha256 !== 'string') {
    throw new Error('The retained native export changed. Import both original exports again.');
  }
  await runBlood('official-workflows', { action: 'verify', directory, workflowId, captureId, workflowTextSha256, apiTextSha256 });
}

// The hashes of the graph and workflow cover JSON.stringify, while native
// import hashes cover the original bytes including BOM and whitespace.
// Write each range once, without doubling escapes or disclosing it on argv.
export async function storeOfficialCapture(options: Selection & Pin & {
  sourceCommit: string;
  directory: string;
  exportRoot: string;
  saveLastFrame?: boolean;
}, graph: OfficialApiGraph, workflow: unknown, nativeExports?: NativeExports): Promise<OfficialWorkflowCapture> {
  const prompt = JSON.stringify(graph);
  const snapshot = JSON.stringify(workflow);
  const { workflowText = '', apiText = '' } = nativeExports ?? {};
  const sizes = {
    graphSize: Buffer.byteLength(prompt), workflowSize: Buffer.byteLength(snapshot),
    workflowTextSize: Buffer.byteLength(workflowText), apiTextSize: Buffer.byteLength(apiText),
  };
  if (sizes.graphSize + sizes.workflowSize > 64 * 1024 * 1024 - 256) throw new CoreError('Workflow exceeds the native response limit.', 413);
  if (sizes.workflowTextSize > 16 * 1024 * 1024 || sizes.apiTextSize > 16 * 1024 * 1024) throw new CoreError('Native exports must each be at most 16 MiB.', 413);
  return new Promise((resolve, reject) => {
    const exe = join(bloodRoot, 'native', 'bin', process.platform === 'win32' ? 'umbra-core.exe' : 'umbra-core');
    const child = execFile(exe, ['official-capture'], {
      cwd: bloodRoot, windowsHide: true, timeout: 60_000, maxBuffer: 64 * 1024, encoding: 'utf8',
    }, (error, stdout) => {
      if (error) return reject(new CoreError('Official workflow storage stopped. Check the saved capture before retrying.'));
      try { resolve(decodeBlood<OfficialWorkflowCapture>(stdout)); }
      catch (problem) { reject(problem); }
    });
    child.stdin?.on('error', () => { /* execFile reports failure. Never replay a capture. */ });
    child.stdin?.write(JSON.stringify({ ...options, ...sizes }) + '\n');
    child.stdin?.write(prompt);
    child.stdin?.write(snapshot);
    child.stdin?.write(workflowText);
    child.stdin?.end(apiText);
  });
}
