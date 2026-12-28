import { basename, dirname, join, resolve } from 'node:path';
import { setupRules } from './DependencyPolicy';
import { beginSwap, disk, snapshot, Step, Swap, type TransferIO, type TransferRules } from './ProvisionSwap';

// Only setupRules' existing, unbuilt source checkout exception may use
// this fallback. The worker always passes the mandatory detached ABI.
const api: TransferRules = setupRules ?? {
  provisionSwap(kind, done, recovering, pending) {
    if (kind !== Swap.Checkout) return 99;
    return recovering ? pending ? Step.Undo : Step.Finish : done < Step.Publish ? done + 1 : Step.Finish;
  },
  provisionPath(op, source, target, stable) {
    if (!stable || source > 2 || target > 2) return 4;
    if (op === 3) return source && target ? 1 : 0;
    if (op === 4) return source === 2 ? 0 : source ? 4 : 2;
    if (op === 6) return source === 2 ? 3 : 4;
    return !source ? op === 2 ? 0 : 4 : target ? 5 : 1;
  },
  provisionJournal(op, done, source, target, evidence) {
    // Checkout-only bootstrap, never available to an update worker.
    if (op === 8) {
      const match = evidence & 4 ? 1 : 2;
      return (done !== Step.Archive || !source) && (evidence & match) ? 6 : -2;
    }
    if (done === 2 || done === 5) return !source && target && (evidence & 2) ? 6 : -2;
    if (done === 3) return source === 2 ? 6 : -2;
    if (done === 4) return !source ? 6 : -2;
    const decision = this.provisionPath(op, source, target, 1);
    if (decision === 5) return -1;
    if (evidence !== 3 || decision === 4) return -2;
    if (!done) return !decision ? 0 : op === 3 ? 7 : 1;
    if (done !== 1 || !decision) return -2;
    return op === 5 ? 5 : decision + 1;
  },
};
function version(stage: number, valid: boolean, present = true, release = false, owned = false, newer = false) {
  if (setupRules) return setupRules.provisionVersion(stage, +present, +valid, +release, +owned, +newer);
  if (stage === 0) return !present ? 1 : valid ? 3 : 2;
  if (stage === 1) return release && owned && newer ? 4 : 5;
  return valid ? stage + 4 : 0;
}

export function versionRef(ref: string) {
  const code = version(0, /^[A-Za-z0-9._/-]+$/.test(ref) && !ref.startsWith('-'), !!ref);
  if (code < 1 || code > 3) throw new Error('Invalid version policy.');
  return (['', 'missing', 'invalid', 'valid'] as const)[code];
}
export function retainComfyEnvironment(release: boolean, owned: boolean, newer: boolean) {
  const code = version(1, true, true, release, owned, newer);
  if (code !== 4 && code !== 5) throw new Error('Invalid ComfyUI checkout policy.');
  return code === 4;
}

const entries = ['models', 'input', 'output', 'user', 'extra_model_paths.yaml', 'comfy.settings.json'];

export function stageComfyVersion(runtime: string, tool: string, ref: string, hooks: {
  clone(path: string): boolean;
  fetch(path: string): void;
  resolve(path: string): boolean;
  checkout(path: string): boolean;
  submodules(path: string): boolean;
}, io: TransferIO = disk) {
  const root = resolve(runtime), tools = join(root, 'Tools'), original = resolve(tool);
  if (dirname(original) !== tools || basename(original).startsWith('.') || versionRef(ref) !== 'valid') {
    throw new Error('Invalid ComfyUI version switch target.');
  }
  const checkRoot = snapshot(io, root), checkTools = snapshot(io, tools), checkTool = snapshot(io, original);
  // A hidden sibling keeps every move on the same volume. Neither the
  // temporary name nor its children are candidates for tool discovery.
  const work = io.temp(join(tools, '.umbra-switch-'));
  if (dirname(work) !== tools || !basename(work).startsWith('.umbra-switch-')) throw new Error('Invalid staging path.');
  const checkWork = snapshot(io, work);
  const next = join(work, 'candidate'), previous = join(work, 'previous'), templates = join(work, 'templates');
  const moved: string[] = [];
  try {
    io.mkdir(next);
    const checkNext = snapshot(io, next);
    const stable = () => { checkRoot(); checkTools(); checkTool(); checkWork(); checkNext(); };
    let stage = 2;
    let valid = true;
    for (;;) {
      stable();
      const action = version(stage, valid);
      if (action === 10) break;
      switch (action) {
        case 6: valid = hooks.clone(next); break;
        case 7: hooks.fetch(next); valid = hooks.resolve(next); break;
        case 8: valid = hooks.checkout(next); break;
        case 9: valid = hooks.submodules(next); break;
        case 0: throw new Error(['ComfyUI source clone failed.',
          'Requested ComfyUI version reference was not found after clone: ' + ref,
          'Failed to checkout requested ComfyUI version: ' + ref,
          'ComfyUI submodule refresh failed.'][stage - 3]);
        default: throw new Error('Invalid ComfyUI staging action.');
      }
      stage++;
    }
    const tx = beginSwap(api, io, [root, tools, work]);
    tx.run(Swap.Checkout, true, work, step => {
      switch (step) {
        case Step.Templates:
          stable();
          tx.directory(templates);
          for (const name of entries) tx.template(join(original, name), join(next, name), join(templates, name));
          break;
        case Step.Data:
          stable();
          for (const name of entries) if (tx.transfer(join(original, name), join(next, name), true)) moved.push(name);
          break;
        case Step.Archive:
          stable();
          tx.confirmCheckout(Step.Archive);
          tx.transfer(original, previous);
          break;
        case Step.Publish:
          checkNext();
          tx.confirmCheckout(Step.Publish);
          tx.transfer(next, original);
          tx.confirmCheckout(Step.Finish);
          break;
        default: throw new Error('Invalid version switch phase.');
      }
    });
    // Keep the old checkout. Its unclassified files, custom nodes and
    // environments cannot be assumed to be reconstructible.
    return { previous, moved };
  } catch (error) {
    throw new Error((error instanceof Error ? error.message : String(error)) +
      ' Retain the recovery folder for review: ' + work + '. Staged files can occupy additional disk space.');
  }
}
