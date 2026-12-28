import { setupRules as rules } from './DependencyPolicy';

const invalid = () => new Error('Invalid AI-Toolkit setup decision. Rebuild or repair Studio before retrying.');
let page = 0;

// Diagnostics, versions and paths can be longer than one page. Reuse one
// buffer per rules instance. The diagnostic scanner needs a short overlap
// for split markers. The version scanner carries its decimal component.
function inspect(mode: number, text: string) {
  if (!rules) {
    // Only a pristine checkout can lack compiled setup rules.
    if (mode === 0) return /GLIBC_\d|GLIBCXX_\d|CXXABI_\d/.test(text) ? 2 : +text.includes('Could not locate the bindings file');
    if (mode === 1) return /^\d+\.\d+\.\d+$/.test(text) ? 5 : 255;
    if (mode === 2) return +!/\s/.test(text);
    return +/^[a-f0-9]{40}$/i.test(text);
  }
  const size = 4096;
  page ||= rules.blood_alloc(size * 2, 16);
  if (!page) throw invalid();
  let state = 0;
  for (let start = 0; ; ) {
    const length = Math.min(size, text.length - start);
    const view = new Uint16Array(rules.memory.buffer, page, length);
    for (let i = 0; i < length; i++) view[i] = text.charCodeAt(start + i);
    state = rules.toolkitText(mode, page, length, state);
    if (start + length === text.length || state === 255 || (mode === 0 && state === 2) || (mode === 2 && !state)) return state;
    start += mode === 0 ? size - 34 : size;
  }
}

export function toolkitRevision(status: number | null, revision: string) {
  return status === 0 && revision.length === 40 && inspect(3, revision) === 1;
}

type Receipt = readonly [boolean, boolean, boolean, boolean];
const flags = ([a, b, c, d]: Receipt) => +a | (+b << 1) | (+c << 2) | (+d << 3);
type Preparation = {
  manifest(): boolean;
  node(): boolean;
  packages(): Receipt;
  install(): boolean;
  reusePackages(): void;
  sqlite(): boolean;
  output(): Receipt;
  database(): boolean;
  create(options: { encoding: 'utf-8'; flag: 'wx' }): boolean;
  update(): boolean;
  build(): boolean;
  publish(): void;
};
const results = ['ready', 'reuse', 'manifest', 'node', 'install', 'sqlite', 'database', 'build'] as const;

// Source-only equivalent for setup before the first rules build.
function bootstrap(step: number, value: number, windows: boolean, revision: boolean) {
  const next = windows ? 6 : 5;
  return [value ? 1 : 14, value ? 2 : 15, value === 15 ? 4 : 3, value ? next : 16, next,
    value ? 6 : 17, value === 15 ? 13 : 7, value ? 9 : 8, value ? 9 : 18, value ? 10 : 19,
    !value ? 19 : revision ? 11 : 12, 12][step];
}

export function prepareToolkit(windows: boolean, host: Preparation) {
  let revision = false;
  const steps = [
    () => +host.manifest(), () => +host.node(), () => flags(host.packages()), () => +host.install(),
    () => { host.reusePackages(); return 0; }, () => +host.sqlite(),
    () => { const data = host.output(); revision = data[2]; return flags(data); },
    () => +host.database(), () => +host.create({ encoding: 'utf-8', flag: 'wx' }),
    () => +host.update(), () => +host.build(), () => { host.publish(); return 0; },
  ];
  let step = 0;
  while (step < steps.length) {
    const observation = steps[step]();
    const next = rules ? rules.toolkitPrepare(step, observation, +windows, +revision)
      : bootstrap(step, observation, windows, revision);
    if (next <= step) throw invalid();
    step = next;
  }
  const result = results[step - steps.length];
  if (!result) throw invalid();
  return result;
}

type DatasetHost = {
  inspect(): { isSymbolicLink(): boolean; isDirectory(): boolean } | undefined;
  targets(): [string, string];
  empty(): boolean;
  removeEmpty(): void;
};
const datasets = ['create', 'replace', 'shared', 'foreign', 'occupied', 'file'] as const;
export function prepareToolkitDatasets(windows: boolean, host: DatasetHost) {
  const existing = host.inspect();
  const facts = existing ? 1 | (+existing.isSymbolicLink() << 1) | (+existing.isDirectory() << 2) : 0;
  let action = rules ? rules.toolkitDatasets(facts) : !facts ? 3 : facts & 2 ? 1 : facts & 4 ? 2 : 8;
  if (action === 1 || action === 2) {
    let match: boolean;
    if (action === 1) {
      const [current, desired] = host.targets();
      match = windows ? current.toLowerCase() === desired.toLowerCase() : current === desired;
    } else match = host.empty();
    action = rules ? rules.toolkitDatasets(facts | 8 | (+match << 4))
      : action === 1 ? (match ? 5 : 6) : (match ? 4 : 7);
  }
  const result = datasets[action - 3];
  if (!result) throw invalid();
  if (result === 'replace') host.removeEmpty();
  return result;
}

type Repair = {
  installed(): boolean;
  initial(): { ok: boolean; stderr: string; fallback: string };
  binding(): boolean;
  version(): unknown;
  scratch(): string;
  build(version: string, scratch: string): boolean;
  probe(scratch: string): boolean;
  binary(scratch: string): { isFile(): boolean; isSymbolicLink(): boolean };
  promote(scratch: string): boolean;
  verified(): void;
  directChild(scratch: string): boolean;
  linked(scratch: string): boolean;
  cleanup(scratch: string): void;
};

function sqlite(step: number, value: number) {
  if (rules) return rules.toolkitSqlite(step, value);
  return [value ? 1 : 10, value ? 10 : 2, [1, 2, 6].includes(value) ? 3 : 11,
    value === 5 ? 4 : 12, value ? 5 : 13, value ? 6 : 14, value ? 7 : 14,
    value === 1 ? 8 : 15, value ? 9 : 16, value === 1 ? 17 : 10][step];
}

// Preserve unrelated probe errors and retain failed builds for diagnosis.
export function prepareToolkitSqlite(host: Repair): void {
  let step = 0, previous = -1;
  let stderr = '', fallback = '', version = '', scratch = '';
  for (;;) {
    if (step <= previous) throw invalid();
    previous = step;
    switch (step) {
      case 0: step = sqlite(0, +host.installed()); break;
      case 1: {
        const probe = host.initial();
        stderr = probe.stderr;
        fallback = probe.fallback;
        step = sqlite(1, +probe.ok);
        break;
      }
      case 2: step = sqlite(2, inspect(0, stderr) | (+host.binding() << 2)); break;
      case 3: {
        const found = host.version();
        version = typeof found === 'string' ? found : '';
        step = sqlite(3, inspect(1, version));
        break;
      }
      case 4: scratch = host.scratch(); step = sqlite(4, inspect(2, scratch)); break;
      case 5: step = sqlite(5, +host.build(version, scratch)); break;
      case 6: step = sqlite(6, +host.probe(scratch)); break;
      case 7: {
        const binary = host.binary(scratch);
        step = sqlite(7, +binary.isFile() | (+binary.isSymbolicLink() << 1));
        break;
      }
      case 8: step = sqlite(8, +host.promote(scratch)); break;
      case 9:
        try { host.verified(); }
        finally {
          const child = host.directChild(scratch);
          const end = sqlite(9, +child | (+(child && host.linked(scratch)) << 1));
          if (end === 17) host.cleanup(scratch);
          else if (end !== 10) throw invalid();
        }
        return;
      case 10: return;
      case 11: throw new Error((stderr || fallback).slice(-2000));
      case 12: throw new Error('SQLite package identity could not be verified before native repair.');
      case 13: throw new Error(`A space-free temporary directory is required for SQLite repair: ${scratch}`);
      case 14: throw new Error(`SQLite native build failed; retained ${scratch}. Install C++ build tools, make and Python 3, then retry.`);
      case 15: throw new Error('SQLite native build produced an unverified file.');
      case 16: throw new Error(`SQLite native verification failed after repair; retained ${scratch}.`);
      default: throw invalid();
    }
  }
}
