import { appendFileSync, closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync,
  readSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync, type BigIntStats } from 'node:fs';
import { Append, Check, Decision, Evidence, FileType, checkWriter, finalSetupSummary, logLimits,
  nextAppend, validSetupJobId, withinLimit, writer, type Writer } from './SetupLogPolicy';
export { validSetupJobId } from './SetupLogPolicy';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export type SetupLogStatus = { available: boolean; bytes: number; truncated: boolean; error: string };
export type LoggedSetupJob = { id: string; kind: string; phase: 'running' | 'complete' | 'failed' | 'cancelled'; step: string; lines: string[]; startedAt: string; completedAt: string | null; error: string; log?: SetupLogStatus; ownerPid?: number };
export function redactSetupOutput(value: string, secrets: string[] = []): string {
  let safe = String(value);
  for (const secret of secrets.filter(Boolean).sort((a, b) => b.length - a.length)) {
    const forms = new Set([secret, JSON.stringify(secret).slice(1, -1)]);
    try { forms.add(encodeURIComponent(secret)); } catch { /* A lone UTF-16 surrogate has no URI encoding. */ }
    for (const form of forms) safe = safe.split(form).join('[redacted]');
  }
  return safe.replace(/\bhf_[A-Za-z0-9]{20,}\b/g, '[redacted]')
    .replace(/(https?:\/\/)[^\s/"<>@]+@/gi, '$1[redacted]@')
    .replace(/([?&](?:token|access_token|hf_token|api_key)=)[^\s&"<>]+/gi, '$1[redacted]');
}

type OpenJob = { job: LoggedSetupJob; secrets: string[]; fd?: number };
type Snapshot = LoggedSetupJob & { progress?: unknown };
type RecordVersion = { manifest: string; owner: Writer; log?: string };
const changed = () => new Error('Setup log file changed during access.');
const probeOwner = (pid: number) => { process.kill(pid, 0); };

function inspect(stat: BigIntStats) {
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n) throw new Error('Setup log is not a regular owned file.');
  return { version: [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join('/'), size: Number(stat.size) };
}
function observe(path: string) {
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return stat && inspect(stat);
}

// Bound allocation by the checked size. A writer replacing or growing the
// file between lstat and open cannot redirect the read or exceed its budget.
function readStable(path: string, before: ReturnType<typeof inspect>, type: FileType) {
  if (!withinLimit(type, before.size)) throw new Error('Saved setup log exceeds its resource limit.');
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    if (inspect(fstatSync(fd, { bigint: true })).version !== before.version) throw changed();
    const bytes = Buffer.allocUnsafe(before.size);
    for (let at = 0; at < bytes.length;) {
      const count = readSync(fd, bytes, at, bytes.length - at, null);
      if (!count) throw changed();
      at += count;
    }
    if (observe(path)?.version !== before.version) throw changed();
    return bytes;
  } finally { closeSync(fd); }
}

function readManifest(path: string, before: ReturnType<typeof inspect>) {
  const value = JSON.parse(readStable(path, before, FileType.Manifest).toString('utf8'));
  if (!value || typeof value !== 'object') throw new Error('Invalid setup log manifest.');
  return value as Snapshot;
}

// Never retain unrecognized fields from a recovered manifest. Redact
// progress keys as well as values before exposing or persisting them.
function snapshot(job: Snapshot, redact: (text: string) => string): Snapshot {
  const { lines, width, error } = logLimits();
  const tail: string[] = [];
  for (let i = job.lines.length - 1; i >= 0 && tail.length < lines; i--) {
    if (typeof job.lines[i] === 'string') tail.push(redact(job.lines[i]).slice(0, width));
  }
  const scrub = (value: unknown, depth = 0): unknown => {
    if (depth > 24) return undefined;
    if (typeof value === 'string') return redact(value);
    if (Array.isArray(value)) return value.map(item => scrub(item, depth + 1));
    if (value && typeof value === 'object') return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [redact(key), scrub(item, depth + 1)]));
    return value;
  };
  const size = Number(job.log?.bytes);
  return {
    id: job.id, kind: redact(String(job.kind || '')).slice(0, width), phase: job.phase,
    ...(Number.isSafeInteger(job.ownerPid) ? { ownerPid: job.ownerPid } : {}),
    startedAt: redact(job.startedAt).slice(0, width),
    completedAt: typeof job.completedAt === 'string' ? redact(job.completedAt).slice(0, width) : null,
    log: { available: job.log?.available === true, bytes: Number.isSafeInteger(size) && size >= 0 ? size : 0,
      truncated: job.log?.truncated === true, error: redact(String(job.log?.error || '')).slice(0, error) },
    step: redact(String(job.step || '')).slice(0, width), error: redact(String(job.error || '')).slice(0, error),
    lines: tail.reverse(), ...(job.progress !== undefined ? { progress: scrub(job.progress) } : {}),
  };
}

export class SetupJobLogStore {
  private readonly root: string;
  private readonly jobs = new Map<string, LoggedSetupJob>();
  private readonly open = new Map<string, OpenJob>();
  // Cache metadata only. Every busy check still observes directory changes,
  // compares the exact manifest version and probes any possible live owner.
  private readonly versions = new Map<string, RecordVersion>();
  constructor(private readonly runtimeRoot: string, private readonly probe = probeOwner) {
    logLimits();
    this.root = join(resolve(runtimeRoot), 'User', 'Logs', 'Setup');
    try {
      for (const id of this.ids()) {
        try {
          const path = this.path(id, '.json'), before = observe(path);
          if (!before) continue;
          const raw = readManifest(path, before), owner = writer(raw, id);
          const decision = checkWriter(Check.Recover, owner, this.probe);
          if (decision === Decision.Skip) continue;
          const job = snapshot(raw, value => this.sanitize(raw, value));
          let log;
          try { log = observe(this.path(id, '.log')); } catch { /* Never follow an unowned log. */ }
          job.log!.available = !!log;
          this.jobs.set(id, job);
          this.versions.set(id, { manifest: before.version, owner, log: log?.version });
          if (decision === Decision.Recover) {
            job.phase = 'failed';
            delete job.ownerPid;
            job.completedAt = new Date().toISOString();
            job.error = 'Setup stopped before this job completed; the installer result is unknown. Review the saved log.';
            job.step = 'Installation interrupted';
            this.save(job);
          }
        } catch { /* Ignore malformed or concurrently replaced manifests. */ }
      }
      this.prune();
    } catch { /* A new job exposes a logging error without blocking Setup startup. */ }
  }
  private ensureRoot() {
    let parent = realpathSync(resolve(this.runtimeRoot));
    for (const name of ['User', 'Logs', 'Setup']) {
      const next = join(parent, name);
      if (!existsSync(next)) mkdirSync(next);
      const stat = lstatSync(next), physical = realpathSync(next);
      if (!stat.isDirectory() || stat.isSymbolicLink() || (process.platform === 'win32' ? dirname(physical).toLowerCase() !== parent.toLowerCase() : dirname(physical) !== parent)) throw new Error('Setup log directory is not a regular owned directory.');
      parent = physical;
    }
  }
  private path(id: string, suffix: '.log' | '.json') {
    if (!validSetupJobId(id)) throw new Error('Invalid setup job ID.');
    return join(this.root, id + suffix);
  }
  private *ids() {
    this.ensureRoot();
    for (const name of readdirSync(this.root)) {
      if (!name.endsWith('.json')) continue;
      const id = name.slice(0, -5);
      if (validSetupJobId(id)) yield id;
    }
  }
  private active(job: LoggedSetupJob) {
    const entry = this.open.get(job.id);
    return entry?.job === job ? entry : undefined;
  }
  start(job: LoggedSetupJob, secrets: string[] = []) {
    if (this.active(job)) return;
    const known = this.jobs.has(job.id) ? Evidence.Known : 0;
    if (!validSetupJobId(job.id) || checkWriter(Check.Admit, writer(job, job.id), this.probe, known) !== Decision.Admit) {
      throw new Error('Invalid or duplicate setup job ID.');
    }
    job.ownerPid = process.pid;
    job.log = { available: false, bytes: 0, truncated: false, error: '' };
    const entry: OpenJob = { job, secrets: [...secrets, String(process.env.HF_TOKEN || '')].filter(Boolean) };
    this.jobs.set(job.id, job);
    this.open.set(job.id, entry);
    try {
      this.ensureRoot();
      if (observe(this.path(job.id, '.json'))) throw changed();
      entry.fd = openSync(this.path(job.id, '.log'), 'wx', 0o600);
      job.log.available = true;
      this.append(job, 'Setup job ' + job.id + ' (' + job.kind + ') started ' + job.startedAt);
      this.save(job);
      this.prune();
    } catch (error) { this.failed(job, error); }
  }
  addSecrets(job: LoggedSetupJob, secrets: string[]) { this.active(job)?.secrets.push(...secrets.filter(Boolean)); }
  sanitize(job: LoggedSetupJob, value: string) {
    return redactSetupOutput(value, this.active(job)?.secrets ?? [String(process.env.HF_TOKEN || '')]);
  }
  append(job: LoggedSetupJob, value: string): string {
    const safe = this.sanitize(job, value), fd = this.active(job)?.fd;
    const decision = nextAppend(fd !== undefined, job.log, safe);
    if (fd !== undefined && job.log) {
      try {
        if (decision === Append.Marker) {
          appendFileSync(fd, '\n[Full log truncated at the 8 MiB resource limit; final job summary follows.]\n');
          job.log.truncated = true;
        } else if (decision === Append.Line) {
          const bytes = Buffer.from(safe + '\n');
          appendFileSync(fd, bytes);
          job.log.bytes += bytes.length;
        }
      } catch (error) { this.failed(job, error); }
    }
    return safe;
  }
  private failed(job: LoggedSetupJob, error: unknown) {
    if (job.log) job.log.error = this.sanitize(job, 'Full installer log storage failed: ' +
      (error instanceof Error ? error.message : String(error)));
  }
  private save(job: LoggedSetupJob, safe = snapshot(job, text => this.sanitize(job, text))) {
    this.ensureRoot();
    const prior = this.versions.get(job.id);
    const path = this.path(job.id, '.json'), temporary = path + '.tmp-' + randomUUID();
    let text = JSON.stringify(safe);
    if (!withinLimit(FileType.Manifest, Buffer.byteLength(text))) {
      delete safe.progress;
      delete (job as Snapshot).progress;
      text = JSON.stringify(safe);
      if (!withinLimit(FileType.Manifest, Buffer.byteLength(text))) throw new Error('Setup log manifest is too large.');
    }
    const fd = openSync(temporary, 'wx', 0o600);
    try {
      try { writeFileSync(fd, text, 'utf8'); } finally { closeSync(fd); }
      if (observe(path)?.version !== prior?.manifest) throw changed();
      renameSync(temporary, path);
      this.versions.set(job.id, { manifest: observe(path)!.version, owner: writer(safe, job.id),
        log: observe(this.path(job.id, '.log'))?.version });
    } finally { if (existsSync(temporary)) unlinkSync(temporary); }
  }
  finish(job: LoggedSetupJob) {
    const entry = this.active(job);
    if (!entry) return;
    job.error = this.sanitize(job, job.error);
    job.step = this.sanitize(job, job.step);
    try {
      if (entry.fd !== undefined) {
        const fd = entry.fd;
        appendFileSync(fd, finalSetupSummary(fstatSync(fd).size, job.phase, job.step, job.error));
        fsyncSync(fd);
        if (job.log) job.log.bytes = fstatSync(fd).size;
      }
    } catch (error) { this.failed(job, error); }
    finally { if (entry.fd !== undefined) { try { closeSync(entry.fd); } catch (error) { this.failed(job, error); } } }
    delete job.ownerPid;
    try {
      // The completed job remains visible in memory after forgetting secrets.
      const safe = snapshot(job, text => this.sanitize(job, text));
      Object.assign(job, { ...safe, step: job.step, error: job.error });
      if (entry.fd !== undefined) this.save(job, safe);
    } catch (error) { this.failed(job, error); }
    finally { entry.secrets.length = 0; this.open.delete(job.id); }
  }
  private ordered() { return [...this.jobs.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt)); }
  list() { return this.ordered().map(job => ({ ...job, lines: [...job.lines] })); }
  history() { return this.ordered().map(({ id, kind, phase, startedAt, completedAt, log }) => ({ id, kind, phase, startedAt, completedAt, log })); }
  latest() {
    const found = this.ordered().find(job => checkWriter(Check.Latest, writer(job, job.id), this.probe,
      this.active(job) ? Evidence.Local : 0) === Decision.Include);
    return found ? { ...found, lines: [...found.lines] } : null;
  }
  hasLiveJobs() {
    if (this.open.size) return true;
    try {
      for (const id of this.ids()) {
        try {
          const path = this.path(id, '.json'), current = observe(path);
          if (!current) continue;
          const known = this.versions.get(id);
          const owner = known?.manifest === current.version ? known.owner : writer(readManifest(path, current), id);
          if (checkWriter(Check.Busy, owner, this.probe) === Decision.Busy) return true;
        } catch { /* Unavailable metadata cannot establish a live installer. */ }
      }
    } catch { /* Logging failure is separate from installer ownership. */ }
    return false;
  }
  download(id: string): Buffer | null {
    const job = this.jobs.get(id);
    if (!job?.log?.available) return null;
    this.ensureRoot();
    const path = this.path(id, '.log'), before = observe(path);
    if (!before) return null;
    const bytes = readStable(path, before, FileType.Download);
    // Old installations may have persisted unsanitized helper output.
    const text = bytes.toString('utf8'), safe = this.sanitize(job, text);
    if (safe === text) return bytes;
    if (!withinLimit(FileType.Download, Buffer.byteLength(safe))) throw new Error('Saved setup log exceeds its resource limit.');
    return Buffer.from(safe);
  }
  close() { for (const { job } of this.open.values()) this.finish(job); }
  private prune() {
    for (const [rank, job] of this.ordered().entries()) {
      const local = this.active(job) ? Evidence.Local : 0;
      if (checkWriter(Check.Retain, writer(job, job.id), this.probe, local, rank) !== Decision.Recheck) continue;
      try {
        this.ensureRoot();
        const record = this.versions.get(job.id);
        if (!record) continue;
        const path = this.path(job.id, '.json'), log = this.path(job.id, '.log');
        const same = observe(path)?.version === record.manifest && observe(log)?.version === record.log;
        if (checkWriter(Check.Confirm, record.owner, this.probe, same ? Evidence.Unchanged : 0, rank) !== Decision.Remove) continue;
        // A foreign process could have replaced either file during the probe.
        if (observe(path)?.version !== record.manifest || observe(log)?.version !== record.log) continue;
        if (record.log) unlinkSync(log);
        unlinkSync(path);
        this.jobs.delete(job.id);
        this.versions.delete(job.id);
      } catch { /* Leave unowned, in-use or changed records intact. */ }
    }
  }
}
