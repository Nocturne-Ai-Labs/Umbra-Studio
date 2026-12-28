import { Probe } from './ManagedDependencyRules';
import { repairRules } from './ManagedPolicy';
import { catalogEvidence } from './ManagedVerification';

type Requirements = {
  classes: string[]; api: string[]; official: string[]; issues: string[];
  steps: { target: string; verified: boolean }[];
};
const enum Finding {
  NoClasses = 1, BackgroundClass, Class, UnverifiedStep, Catalog, MissingApi, MissingOfficial,
  OfficialIssues, OfficialHeld, BackgroundChanged, OwnerChanged, Graph, Runtime, Resources, Unowned, Frontend,
}

function render(issues: Set<string>, step: Probe, code: Finding, name = '', details?: string[]) {
  switch (code) {
    case Finding.NoClasses: return issues.add('Owned runtime class catalog is unavailable.');
    case Finding.BackgroundClass: return issues.add(`Background removal node ${name} is not registered. Review the custom-node import log.`);
    case Finding.Class: return issues.add(`ComfyUI has not registered: ${name}. Review its node import log and Python dependencies.`);
    case Finding.UnverifiedStep: return issues.add(`${name}: managed files or Python Setup installation remain unverified.`);
    case Finding.Catalog: return issues.add(step === Probe.Pipelines
      ? 'Owned Umbra UI pipeline catalog is unavailable.' : 'Owned official workflow catalogs are unavailable.');
    case Finding.MissingApi: return issues.add(`${name}: locked API pipeline is unavailable.`);
    case Finding.MissingOfficial: return issues.add(`${name}: use its normal pipeline preflight; official runtime qualification is unavailable.`);
    case Finding.OfficialIssues:
      for (const issue of details!) issues.add(issue);
      return;
    case Finding.OfficialHeld:
    case Finding.Runtime: return issues.add(`${name}: runtime node registration is held.`);
    case Finding.Graph: return issues.add(`${name}: locked API graph validation is held.`);
    case Finding.Resources: return issues.add(`${name}: required model resources are missing or unverified.`);
    case Finding.BackgroundChanged: return issues.add('The owned ComfyUI process changed during background preflight. Refresh readiness.');
    case Finding.OwnerChanged: return issues.add('The owned ComfyUI process or port changed during preflight. Refresh readiness before resuming any queue.');
    case Finding.Unowned: return issues.add('Start the managed ComfyUI instance normally, then refresh readiness. Unowned or stale runtime evidence is held.');
    case Finding.Frontend: return issues.add('Native frontend hooks remain unverified. Refresh the ComfyUI frontend and import/capture the pinned original workflow through its native bridge before explicitly resuming its queue. GPU execution and quality remain unqualified.');
    default: throw new Error('Invalid managed dependency preflight.');
  }
}

// Object keys and localized detail strings stay on the host. Catalog
// folding can grow memory, so take a fresh view only when flushing.
const capacity = 512;
let address: number | undefined;
export function reviewManagedObservation(issues: Set<string>, step: Probe, checks: number, repair: Requirements,
  observed?: Record<string, any>, owned = false) {
  const api = repairRules();
  address ||= api.blood_alloc(4 * capacity, 8);
  if (!address) throw new Error('Unable to allocate managed dependency review storage.');
  const ptr = address, facts: number[] = [], names: string[] = [], details: (string[] | undefined)[] = [];
  let header = +owned;
  const flush = () => {
    const page = new Uint32Array(api.memory.buffer, ptr, facts.length);
    page.set(facts);
    const result = api.managedReviewPage(ptr, facts.length, step, checks, header);
    if (!result) throw new Error('Invalid managed dependency preflight.');
    if (result < 0) render(issues, step, -result);
    else if (step === Probe.Snapshot) for (const issue of repair.issues) issues.add(issue);
    for (let i = 0; i < page.length; i++) {
      for (let codes = page[i]; codes; codes >>>= 4) render(issues, step, codes & 15, names[i], details[i]);
    }
    names.length = facts.length = details.length = 0;
    return result > 0;
  };
  const add = (name: string, fact: number, lines?: string[]) => {
    if (facts.length === capacity) flush();
    names.push(name);
    facts.push(fact);
    details.push(lines);
  };
  if (step === Probe.Classes) {
    const valid = !!observed && typeof observed === 'object' && !Array.isArray(observed);
    header = +valid;
    if (valid) {
      for (const key in observed) {
        if (Object.prototype.hasOwnProperty.call(observed, key)) { header |= 2; break; }
      }
      for (const name of repair.classes) add(name, +Object.prototype.hasOwnProperty.call(observed, name));
    }
    for (const item of repair.steps) add(item.target, 2 | +!!item.verified);
  } else if (step === Probe.Pipelines || step === Probe.Official) {
    const official = step === Probe.Official;
    const rows = official ? observed?.items : observed?.pipelines;
    header = +(observed?.success === true) | (+Array.isArray(rows) << 1);
    // Ask Blood to validate the envelope before folding any untrusted rows.
    if (!flush()) return;
    const ids = official ? repair.official : repair.api;
    for (const [id, { state }] of catalogEvidence(ids, rows, official)) {
      if (!official) { add(id, state); continue; }
      const status = state ? rows[state - 1].readiness : undefined;
      const lines: string[] = Array.isArray(status?.issues)
        ? status.issues.filter((issue: unknown) => typeof issue === 'string' && !!issue.trim()) : [];
      add(id, +!!state | (+(status?.ready === true) << 1) | (+!!lines.length << 2), lines);
    }
  }
  flush();
}
