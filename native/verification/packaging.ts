// Run after building the host core. Every simulated installation is disposable.
import { strict as assert } from 'node:assert';
import { pathToFileURL } from 'node:url';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { applyPayload, rollbackSwap } from '../../launcher/UmbraUpdateWorker';
import { copyBloodRuntime } from '../../scripts/package-blood.mjs';
import type { UmbraUpdateWorkerRequest } from '../../shared/appUpdate';
import { bloodExecutable, bloodNotices, verifyBloodRuntime } from '../../shared/bloodRuntime.mjs';

const source = resolve(import.meta.dir, '../..');
const temp = mkdtempSync(join(tmpdir(), 'studio-package-'));
const install = join(temp, 'previous');
const workspace = join(temp, 'update');
const payload = join(workspace, 'payload');
const request = { runtimeRoot: install, workspaceRoot: workspace, currentVersion: 'fixture' } as UmbraUpdateWorkerRequest;
const binary = 'resources/app/native/bin/' + bloodExecutable(process.platform);
const put = (base: string, name: string, value: string) => {
  const path = join(base, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, value);
};
const protectedFiles = ['User/Config/GalleryDb.db', 'Tools/ComfyUI/marker', 'Runtime/Python311/marker', 'Runtime/Python312/marker'];
function checkPreserved() {
  for (const path of protectedFiles) assert.equal(readFileSync(join(install, path), 'utf8'), 'original');
}
function checkRestored() {
  checkPreserved();
  assert.equal(readFileSync(join(install, 'public/index.html'), 'utf8'), 'legacy');
  assert.equal(readFileSync(join(install, binary), 'utf8'), 'old core');
  assert.ok(!existsSync(join(install, 'resources/app/public/index.html')));
}
function stage() {
  put(payload, 'resources/app/public/index.html', 'new');
  put(payload, 'User/Config/GalleryDb.db', 'unwanted');
  put(payload, 'Tools/ComfyUI/marker', 'unwanted');
  copyBloodRuntime(source, join(payload, 'resources/app'), process.platform);
  verifyBloodRuntime(payload, process.platform);
}

try {
  for (const name of protectedFiles) put(install, name, 'original');
  put(install, 'public/index.html', 'legacy');
  put(install, binary, 'old core');
  stage();
  const fallback = readFileSync(join(payload, 'resources/app/backend/native/GenerationRules.ts'), 'utf8');
  assert.ok(fallback.startsWith('const rulesPackage = '));
  assert.ok(fallback.includes(JSON.stringify(readFileSync(join(source, 'native/rules/package.blood'), 'utf8'))));
  assert.ok(!existsSync(join(payload, 'resources/app/native/rules')));
  const adapter = 'resources/app/backend/native/';
  for (const file of ['BloodSession.ts', 'ThumbnailWire.ts', 'CoreError.ts']) {
    put(payload, adapter + file, readFileSync(join(source, 'backend/native', file), 'utf8'));
  }
  const staged = await import(pathToFileURL(join(payload, adapter + 'GenerationRules.ts')).href);
  assert.equal(typeof staged.generationRules().frames, 'function');
  const verify = () => verifyBloodRuntime(payload, process.platform);
  put(payload, 'public/index.html', 'stale');
  assert.throws(verify, /top-level public/);
  rmSync(join(payload, 'public'), { recursive: true });
  const extra = binary.endsWith('.exe') ? binary.slice(0, -4) : binary + '.exe';
  put(payload, extra, 'wrong platform');
  assert.throws(verify, /Expected only/);
  rmSync(join(payload, extra));
  if (process.platform === 'linux') {
    chmodSync(join(payload, binary), 0o644);
    assert.throws(verify, /executable permissions/);
    chmodSync(join(payload, binary), 0o755);
  }
  put(payload, binary, 'truncated');
  assert.throws(verify, /Truncated/);
  stage();
  const rules = join(payload, 'resources/app/native/bin/umbra-rules.wasm');
  const original = readFileSync(rules);
  rmSync(rules);
  assert.throws(verify, /Expected only/);
  writeFileSync(rules, original.subarray(0, 8));
  assert.throws(verify, /Incompatible Studio generation rules/);
  writeFileSync(rules, original.subarray(0, -1));
  assert.throws(verify, /Invalid Studio generation rules/);
  writeFileSync(rules, original);
  rmSync(join(payload, 'resources/app/native/licenses', bloodNotices[0]));
  assert.throws(verify, /Expected only/);
  stage();
  const swap = applyPayload(request, payload);
  verifyBloodRuntime(install, process.platform);
  checkPreserved();
  rollbackSwap(request, swap.backupRoot, swap.preservedRoot);
  checkRestored();

  // Conflict after the first preserved interpreter moved. The worker must
  // recover both interpreters and the original app without manual rollback.
  stage();
  put(payload, 'Runtime/Python312/marker', 'collision');
  assert.throws(() => applyPayload(request, payload), /conflicts with preserved Python/);
  checkRestored();
  console.log('PASS native inventory, frontend, upgrade, manual and automatic rollback, preserved runtime');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
