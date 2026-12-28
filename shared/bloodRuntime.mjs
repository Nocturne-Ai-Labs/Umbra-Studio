import { closeSync, lstatSync, openSync, readFileSync, readSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const bloodRules = 'umbra-rules.wasm';

export const bloodNotices = [
  'blood-LICENSE.txt',
  'blood-THIRD-PARTY-NOTICES.txt',
  'blood-UNICODE-LICENSE.txt',
];

export function bloodExecutable(platform) {
  if (platform === 'win32') return 'umbra-core.exe';
  if (platform === 'linux') return 'umbra-core';
  throw new Error(`Unsupported Studio core platform: ${platform}`);
}

function checkEntries(folder, directories, files) {
  if (!lstatSync(folder).isDirectory()) throw new Error(`Expected a directory: ${folder}`);
  const expected = [...directories, ...files];
  const entries = readdirSync(folder);
  if (entries.length !== expected.length || entries.some(name => !expected.includes(name))) {
    throw new Error(`Expected only ${expected.join(', ')} in ${folder}`);
  }
  for (const file of files) {
    const entry = lstatSync(join(folder, file));
    if (!entry.isFile() || !entry.size) throw new Error(`Missing or empty runtime file: ${file}`);
  }
}

// Validate the downloaded payload without running any executable from it.
export function verifyBloodRuntime(packageRoot, platform) {
  if (readdirSync(packageRoot).some(name => name.toLowerCase() === 'public')) {
    throw new Error('Unexpected top-level public folder. Studio serves resources/app/public.');
  }
  const app = join(packageRoot, 'resources', 'app');
  const index = lstatSync(join(app, 'public', 'index.html'));
  if (!index.isFile() || !index.size) throw new Error('Missing packaged frontend.');
  const native = join(app, 'native');
  const name = bloodExecutable(platform);
  checkEntries(native, ['bin', 'licenses'], []);
  checkEntries(join(native, 'bin'), [], [name, bloodRules]);
  checkEntries(join(native, 'licenses'), [], bloodNotices);
  const rules = join(native, 'bin', bloodRules);
  if (lstatSync(rules).size > 1024 * 1024) throw new Error('Oversized Studio generation rules.');
  const bytes = readFileSync(rules);
  if (!WebAssembly.validate(bytes)) throw new Error('Invalid Studio generation rules.');
  const module = new WebAssembly.Module(bytes);
  const functions = WebAssembly.Module.exports(module).filter(item => item.kind === 'function').map(item => item.name);
  const required = ['frames', 'fps', 'steps', 'h3_frames', 'seed', 'scanQueue', 'queueSource', 'videoSelection', 'blood_alloc'];
  if (WebAssembly.Module.imports(module).length || !required.every(key => functions.includes(key))
      || !WebAssembly.Module.exports(module).some(item => item.name === 'memory' && item.kind === 'memory')) {
    throw new Error('Incompatible Studio generation rules.');
  }
  const executable = join(native, 'bin', name);
  if (platform === 'linux' && !(lstatSync(executable).mode & 0o100)) {
    throw new Error('The Studio core is missing Linux executable permissions.');
  }
  const header = Buffer.alloc(4096);
  const fd = openSync(executable, 'r');
  try {
    if (readSync(fd, header) !== header.length) throw new Error('Truncated Studio core.');
  } finally {
    closeSync(fd);
  }
  const pe = header.readUInt32LE(0x3c);
  const x64 = platform === 'linux'
    ? header.subarray(0, 6).equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1])) && header.readUInt16LE(18) === 0x3e
    : header.toString('ascii', 0, 2) === 'MZ' && pe <= header.length - 6
      && header.readUInt32LE(pe) === 0x4550 && header.readUInt16LE(pe + 4) === 0x8664;
  if (!x64) throw new Error(`Expected a ${platform} x64 Studio core.`);
}
