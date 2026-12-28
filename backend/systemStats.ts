import * as os from 'node:os';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { generationRules } from './native/GenerationRules';
import { runBlood } from './native/BloodSession';

const execFileAsync = promisify(execFile);

export interface RuntimeGpuStat {
  id: number;
  name: string;
  utilization: number;
  memory: { used: number; total: number; percent: number };
  temperature: number;
  power?: {
    draw: number | null;
    limit: number | null;
  };
  available: boolean;
}

export interface RuntimeRamStat {
  used: number;
  total: number;
  percent: number;
}

export interface RuntimeCpuStat {
  usage: number;
  cores: number;
  model: string;
  perCore: number[];
}

export interface StorageDriveStat {
  id: number;
  name: string;
  used: number;
  total: number;
  percent: number;
  path: string;
  type?: string;
}

export interface SystemStatsResult {
  gpus: RuntimeGpuStat[];
  ram: RuntimeRamStat;
  cpu: RuntimeCpuStat;
  drives: StorageDriveStat[];
  timestamp: string;
  sampleAgeMs?: number;
  stale?: boolean;
  refreshing?: boolean;
}

type SystemStatsHost = {
  platform: NodeJS.Platform;
  now(): number;
  cpus(): Pick<os.CpuInfo, 'model' | 'times'>[];
  totalmem(): number;
  freemem(): number;
  meminfo(): Promise<string>;
  query(command: string, args: string[], timeout: number): Promise<string>;
};

// Keep the operating-system adapters on the host. All commands use fixed
// argument lists and no shell. Fixture hosts need no access to any device.
const localHost: SystemStatsHost = {
  platform: process.platform,
  now: Date.now,
  cpus: os.cpus,
  totalmem: os.totalmem,
  freemem: os.freemem,
  meminfo: () => readFile('/proc/meminfo', 'utf8'),
  async query(command, args, timeout) {
    const { stdout } = await execFileAsync(command, args, {
      encoding: 'utf8', windowsHide: true, timeout, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024,
    });
    return stdout;
  },
};

// Only expose the fields the host needs for I/O and display. Echo the full
// native state on subsequent turns, including after idle worker retirement.
type CpuState = { stats: RuntimeCpuStat };
type GpuState = {
  next: '' | 'probe-nvidia' | 'probe-amd' | 'probe-intel' | 'amd-ids' | 'amd' | 'nvidia';
  ids: number[];
  rows: RuntimeGpuStat[];
  notice: string;
  warning: string;
};
type StorageState = { next: '' | 'linux' | 'windows' | 'mac' | 'root'; rows: Omit<StorageDriveStat, 'id'>[] };

export function createSystemStatsService(host: SystemStatsHost = localHost) {
  let cpu: CpuState | undefined;
  let gpu: GpuState | undefined;
  let storage: StorageState | undefined;
  let cachedSystemStats: SystemStatsResult | null = null;
  let cpuStatsInFlight: Promise<RuntimeCpuStat> | null = null;
  let gpuDetectInFlight: Promise<void> | null = null;
  let gpuStatsInFlight: Promise<RuntimeGpuStat[]> | null = null;
  let storageStatsInFlight: Promise<StorageDriveStat[]> | null = null;
  let systemStatsInFlight: Promise<SystemStatsResult> | null = null;
  let systemStatsSamplerTimer: ReturnType<typeof setInterval> | null = null;

  function createDefaultSystemStats(): SystemStatsResult {
    const total = host.totalmem();
    const free = host.freemem();
    const cpus = host.cpus();
    const rules = generationRules();
    return {
      gpus: [], drives: [], timestamp: new Date(host.now()).toISOString(),
      ram: {
        used: rules.statsMemory(0, total, free),
        total: rules.statsMemory(1, total, free),
        percent: rules.statsMemory(2, total, free),
      },
      cpu: {
        usage: cpu?.stats.usage ?? 0,
        cores: cpus.length,
        model: cpus[0]?.model || 'Unknown',
        perCore: cpu?.stats.perCore || Array(cpus.length).fill(0),
      },
    };
  }

  async function queryGpu({ next, ids }: GpuState) {
    switch (next) {
      case 'probe-nvidia': return { text: await host.query('nvidia-smi', ['--version'], 2000) };
      case 'probe-amd': return { text: await host.query('rocm-smi', ['--version'], 2000) };
      case 'probe-intel': return { text: await host.query('xpu-smi', ['--version'], 2000) };
      case 'nvidia': return { text: await host.query('nvidia-smi', [
        '--query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,power.limit',
        '--format=csv,noheader,nounits',
      ], 5000) };
      case 'amd-ids': return { text: await host.query('rocm-smi', ['--showid'], 2000) };
      case 'amd': {
        const devices: Array<{ id: number; text: string }> = [];
        for (const id of ids) {
          try {
            const text = await host.query('rocm-smi', [
              '--showuse', '--showmeminfo', 'vram', '--showtemp', '--device', String(id),
            ], 2000);
            devices.push({ id, text });
          } catch {
            // One offline device must not hide the other cards.
          }
        }
        return { devices };
      }
      default: throw new Error('Unknown GPU probe');
    }
  }

  async function pollGpu(action: 'detect' | 'gpu', sampler: boolean) {
    let state = gpu;
    let report: object = {};
    let details = '';
    for (;;) {
      state = await runBlood<GpuState>('system-stats', { action, sampler, gpu: state, now: host.now(), ...report });
      if (state.notice) console.log('[System] ' + state.notice);
      if (state.warning) console.warn('[System] ' + state.warning + details);
      if (!state.next) {
        gpu = state;
        return state.rows;
      }
      try { report = await queryGpu(state); }
      catch (error) {
        details = ' ' + (error instanceof Error ? error.message : String(error));
        report = { failed: true };
      }
    }
  }

  function detectGPU(): Promise<void> {
    return gpuDetectInFlight ??= Promise.resolve(gpuStatsInFlight)
      .then(async () => { await pollGpu('detect', false); })
      .finally(() => { gpuDetectInFlight = null; });
  }

  function getGPUStats(sampler = false) {
    return gpuStatsInFlight ??= Promise.resolve(gpuDetectInFlight)
      .then(() => pollGpu('gpu', sampler))
      .finally(() => { gpuStatsInFlight = null; });
  }

  async function getRAMStats(): Promise<RuntimeRamStat> {
    const total = host.totalmem();
    const free = host.freemem();
    const text = host.platform === 'linux' ? await host.meminfo().catch(() => '') : '';
    return runBlood('system-stats', { action: 'ram', total, free, text });
  }

  async function sampleCPU() {
    const cores = host.cpus();
    cpu = await runBlood<CpuState>('system-stats', {
      action: 'cpu', cpu, now: host.now(), model: cores[0]?.model || 'Unknown', ticks: cores.map(core => core.times),
    });
    return cpu.stats;
  }

  function getCPUStats() {
    return cpuStatsInFlight ??= sampleCPU().finally(() => { cpuStatsInFlight = null; });
  }

  async function queryStorage(next: StorageState['next']) {
    switch (next) {
      case 'linux': return { text: await host.query('df', ['-kPT'], 3000) };
      case 'mac': {
        const mounts = await host.query('mount', [], 2000).catch(() => '');
        return { mounts, text: await host.query('df', ['-kP'], 3000) };
      }
      case 'windows': return { text: await host.query('powershell', [
        '-NoProfile', '-Command',
        '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,VolumeName,DriveType,Size,FreeSpace | ConvertTo-Json -Compress',
      ], 4000) };
      case 'root': return { text: await host.query('df', ['-k', '/'], 2000) };
      default: throw new Error('Unknown storage probe');
    }
  }

  async function sampleStorage(sampler: boolean): Promise<StorageDriveStat[]> {
    let state = storage;
    let report: object = {};
    for (;;) {
      state = await runBlood<StorageState>('system-stats', {
        action: 'storage', platform: host.platform, now: host.now(), sampler, storage: state, ...report,
      });
      if (!state.next) break;
      try { report = await queryStorage(state.next); }
      catch (error) {
        if (state.next !== 'root') console.error('[System] Storage stats error:', error);
        report = { failed: true };
      }
    }
    storage = state;
    // Match the UI's ICU locale ordering before assigning display indexes.
    state.rows.sort((a, b) => {
      if (a.path === '/') return -1;
      if (b.path === '/') return 1;
      return a.path.localeCompare(b.path, undefined, { sensitivity: 'base' });
    });
    return state.rows.map((row, id) => ({ id, ...row }));
  }

  function getStorageStats(sampler = false) {
    return storageStatsInFlight ??= sampleStorage(sampler).finally(() => { storageStatsInFlight = null; });
  }

  async function collectSystemStats(): Promise<SystemStatsResult> {
    const [gpus, ram, cpu, drives] = await Promise.all([
      getGPUStats(true),
      getRAMStats(),
      getCPUStats(),
      getStorageStats(true),
    ]);
    return { gpus, ram, cpu, drives, timestamp: new Date(host.now()).toISOString() };
  }

  function getCachedSystemStats(): SystemStatsResult {
    if (!cachedSystemStats) {
      cachedSystemStats = createDefaultSystemStats();
    }
    const rules = generationRules();
    const sampleAgeMs = rules.statsAge(host.now(), Date.parse(cachedSystemStats.timestamp));
    return { ...cachedSystemStats, sampleAgeMs, stale: !!rules.statsStale(sampleAgeMs), refreshing: !!systemStatsInFlight };
  }

  function refreshSystemStats(): Promise<SystemStatsResult> {
    if (systemStatsInFlight) return systemStatsInFlight;
    systemStatsInFlight = collectSystemStats()
      .then((stats) => {
        cachedSystemStats = stats;
        return stats;
      })
      .finally(() => {
        systemStatsInFlight = null;
      });
    // Background refreshes are fire-and-forget. Explicit callers still see
    // the original rejection and can keep their most recent valid sample.
    void systemStatsInFlight.catch(error => console.error('[System] Stats sampler error:', error));
    return systemStatsInFlight;
  }

  async function getSystemStats(): Promise<SystemStatsResult> {
    const cachedAt = cachedSystemStats ? Date.parse(cachedSystemStats.timestamp) : NaN;
    if (generationRules().statsRefresh(host.now(), cachedAt)) {
      void refreshSystemStats();
    }
    return getCachedSystemStats();
  }

  function startSystemStatsSampler(intervalMs = NaN) {
    if (systemStatsSamplerTimer) return;
    cachedSystemStats = cachedSystemStats || createDefaultSystemStats();
    void refreshSystemStats();
    systemStatsSamplerTimer = setInterval(() => {
      void refreshSystemStats();
    }, generationRules().statsInterval(intervalMs));
    (systemStatsSamplerTimer as any).unref?.();
  }

  function stopSystemStatsSampler() {
    if (!systemStatsSamplerTimer) return;
    clearInterval(systemStatsSamplerTimer);
    systemStatsSamplerTimer = null;
  }

  return {
    detectGPU,
    getGPUStats: () => getGPUStats(),
    getRAMStats,
    getCPUStats,
    getStorageStats: () => getStorageStats(),
    getSystemStats,
    getCachedSystemStats,
    refreshSystemStats,
    startSystemStatsSampler,
    stopSystemStatsSampler,
  };
}
