import { execFile, spawn } from 'node:child_process';
import { generationRules } from './native/GenerationRules';
import { readRequestTextWithLimit } from './BoundedRequestBody';
import type { RemoteCommit } from './native/ToolRuntime';
import type { VersionSource } from './native/ToolVersions';

// Catalog reads have their own process and output budgets. The general
// update runner may change the installation and never runs under these limits.
export function catalogGitReader(root: string) {
  return async (args: string[], cwd = root): Promise<{ ok: boolean; stdout: string }> => {
    const api = generationRules();
    const seconds = api.toolVersionStep(5, 0, 0, 0) / 1000;
    const env = {
      ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never',
      GIT_HTTP_LOW_SPEED_LIMIT: '1', GIT_HTTP_LOW_SPEED_TIME: String(seconds),
    };
    if (args[0] === 'fetch') {
      // Never kill a process mid ref transaction. Only its exit releases
      // the checkout's reservation, even if the caller stopped waiting.
      return new Promise(resolve => {
        const child = spawn('git', ['-C', cwd, ...args], { env, stdio: 'ignore', windowsHide: true });
        child.once('error', () => resolve({ ok: false, stdout: '' }));
        child.once('exit', code => resolve({ ok: code === 0, stdout: '' }));
      });
    }
    return new Promise(resolve => {
      const child = execFile('git', ['-C', cwd, ...args], {
        env, windowsHide: true, encoding: 'utf8', timeout: api.toolVersionStep(5, 1, 0, 0),
        maxBuffer: api.toolVersionStep(5, 2, 0, 0),
      }, (error, output) => resolve({ ok: !error, stdout: error ? '' : output.trim() }));
      child.stdin?.end();
    });
  };
}

const sources = {
  comfyui: 'comfyanonymous/ComfyUI',
  aitoolkit: 'ostris/ai-toolkit',
  h3: 'darksidewalker/ComfyUI-DaSiWa-Nodes',
};
export const comfyVersionSource = {
  remoteRepo: 'https://github.com/' + sources.comfyui + '.git',
  remoteBranch: 'master',
  displayName: 'ComfyUI',
};

// The host retains TLS, compression, deadlines and fixed origins. Never
// derive a remote endpoint from a requested checkout ref.
type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export function toolVersionTransport(request: Fetch, failed: (error: unknown) => void) {
  async function read(url: string, options: RequestInit, limit: number) {
    const response = await request(url, options);
    try {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const text = await readRequestTextWithLimit(response, limit);
      return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    } catch (error) {
      await response.body?.cancel().catch(() => undefined);
      throw error;
    }
  }

  async function wheels(cuda: string) {
    try {
      if (cuda !== 'cu130' && cuda !== 'cu126') throw new Error('Unknown CUDA index.');
      return await read(`https://download.pytorch.org/whl/${cuda}/torch/`, {
        headers: { 'User-Agent': 'UmbraLab/1.0' }, signal: AbortSignal.timeout(10_000),
      }, 8 * 1024 * 1024);
    } catch (error) {
      failed(error);
      return '';
    }
  }

  async function latest(tool: VersionSource) {
    try {
      const text = await read(`https://api.github.com/repos/${sources[tool]}/commits?per_page=1`, {
        headers: { 'User-Agent': 'UmbraLab/1.0' }, signal: AbortSignal.timeout(10_000),
      }, 1024 * 1024);
      const rows = JSON.parse(text);
      return typeof rows?.[0]?.sha === 'string' ? rows[0].sha.substring(0, 7) || null : null;
    } catch { return null; }
  }

  async function commits(repo: string, branch: string, limit: number): Promise<RemoteCommit[]> {
    if (repo !== comfyVersionSource.remoteRepo) return [];
    const count = Math.max(1, Math.min(limit, 100));
    const query = `sha=${encodeURIComponent(branch)}&per_page=${count}`;
    try {
      const text = await read(`https://api.github.com/repos/${sources.comfyui}/commits?${query}`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Umbra-Studio-Version-Catalog' },
        signal: AbortSignal.timeout(12_000),
      }, 8 * 1024 * 1024);
      const rows = JSON.parse(text);
      if (!Array.isArray(rows)) return [];
      return rows.map(entry => ({
        sha: String(entry?.sha || ''),
        date: String(entry?.commit?.committer?.date || entry?.commit?.author?.date || ''),
        message: String(entry?.commit?.message || ''),
      }));
    } catch { return []; }
  }
  return { wheels, latest, commits };
}
