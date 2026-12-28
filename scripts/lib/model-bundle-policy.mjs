import { lstatSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Standalone Node commands can run from an empty checkout before the first
// build. Only this case uses the compatibility table. Never fall back for
// damaged, redirected or packaged modules, or search the working directory.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const packaged = basename(root).toLowerCase() === 'app' && basename(dirname(root)).toLowerCase() === 'resources';
const bootstrap = {
  modelBundlePlan: (auto, manual, missing, target, probe, installed) =>
    manual && !target && missing ? 1 : !auto ? (!manual ? 2 : installed ? 3 : 4)
      : target ? (installed ? 5 : 4) : probe ? 6 : installed ? 7 : 4,
  modelBundlePrompt: (action, a, b, c, d, e) => action === 0 ? (a ? 1 : b > 0 ? 2 : 3)
    : action === 1 ? +(!a && !b && !c && !d && !!e) : +(Number.isInteger(a) && a >= 1 && a <= b),
  modelBundleFamily: (kind, family, selected, requested, matches, optional) =>
    +(kind === family && (kind === 1 ? !selected : kind === 2 && !!(requested ? matches : !optional))),
  modelBundleFile: (action, verified, check, cancelled, caption, bytes, expected) =>
    action === 1 ? +(!!caption && bytes > 0 && bytes < expected) : cancelled ? 4
      : action === 0 ? (verified ? 1 : check ? 2 : 3) : verified && bytes === expected ? 1 : 5,
  modelBundleResponse: (status, body, offset, total, first, last, length) =>
    !body || status < 200 || status >= 300 ? 0 : status !== 206 ? 1
      : offset < 0 || offset >= total || first !== offset || last !== total - 1 || length !== total ? 3 : offset ? 2 : 1,
  modelBundleProgress: (checking, cancelled, bytes, total, elapsed) =>
    cancelled ? 3 : bytes > total ? 2 : +(checking ? elapsed >= 500 || bytes === total : elapsed >= 2000),
};
let cached;
export function bundleRules() {
  if (cached) return cached;
  const native = join(root, 'native');
  const bin = join(native, 'bin');
  const file = join(bin, 'umbra-rules.wasm');
  try {
    for (const dir of [root, native, bin]) {
      if (!lstatSync(dir).isDirectory()) throw new Error('Redirected model rules directory.');
    }
    const info = lstatSync(file);
    if (!info.isFile() || info.size > 1024 * 1024) throw new Error('Invalid Studio model rules file.');
  } catch (error) {
    // Do not cache this decision. The support manifest command may build
    // the runtime between argument processing and verification.
    if (error.code === 'ENOENT' && !packaged) return bootstrap;
    throw error;
  }
  const module = new WebAssembly.Module(readFileSync(file));
  if (WebAssembly.Module.imports(module).length) throw new Error('Unexpected Studio model rules imports.');
  const rules = new WebAssembly.Instance(module).exports;
  if (!Object.keys(bootstrap).every(key => typeof rules[key] === 'function')) {
    throw new Error('Missing model bundle rules. Rebuild or repair the Studio runtime.');
  }
  return cached = rules;
}

export const Plan = Object.freeze({ Licensed: 1, Empty: 2, Manual: 3, NeedRoot: 4, Target: 5, Probe: 6, Install: 7 });
export const FileAction = Object.freeze({ Verified: 1, Missing: 2, Transfer: 3, Cancelled: 4, Invalid: 5 });
export const ResponseAction = Object.freeze({ HttpError: 0, Restart: 1, Resume: 2, InvalidRange: 3 });

export function bundlePlan(automatic, manual, missing, target, probe, installed) {
  return bundleRules().modelBundlePlan(+!!automatic, +!!manual, +!!missing, +target, +probe, +installed);
}

export const FamilySource = Object.freeze({ All: 1, Requested: 2, Menu: 3 });
export function familySource(all, requested) {
  return bundleRules().modelBundlePrompt(0, +all, requested, 0, 0, 0);
}

export function needConfirmation(check, probe, target, yes, interactive) {
  return !!bundleRules().modelBundlePrompt(1, +check, +probe, +target, +yes, +!!interactive);
}

export function menuFamilies(answer, ids) {
  const value = answer.trim();
  if (!value || /^q$/i.test(value)) return [];
  if (/^a$/i.test(value)) return ['all'];
  const policy = bundleRules();
  return value.split(',').map(item => {
    const number = Number.parseInt(item.trim(), 10);
    if (!policy.modelBundlePrompt(2, number, ids.length, 0, 0, 0)) {
      throw new Error('Choose valid menu numbers separated by commas.');
    }
    return ids[number - 1];
  });
}

export function selectedModels(models, family, requestedId = '') {
  const rules = bundleRules();
  const code = name => name === 'DataForgeCaption' ? 1 : name === 'WaifuTagger' ? 2 : 0;
  const result = [];
  for (const model of models || []) {
    if (rules.modelBundleFamily(code(family), code(model.family), result.length, +!!requestedId,
      +(model.id === requestedId), +(model.installPolicy === 'optional'))) result.push(model);
  }
  return result;
}

export function installedAction(verified, checkOnly = false, cancelled = false) {
  return bundleRules().modelBundleFile(0, +verified, +checkOnly, +cancelled, 0, 0, 0);
}

export function partialAllowed(caption, bytes, expected) {
  return !!bundleRules().modelBundleFile(1, 0, 0, 0, +caption, bytes, expected);
}

export function transferResponse(response, offset, expected) {
  const range = response.status === 206
    ? /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(response.headers.get('content-range')?.trim() || '') : null;
  return bundleRules().modelBundleResponse(response.status, +!!response.body, offset, expected,
    Number(range?.[1]), Number(range?.[2]), Number(range?.[3]));
}
