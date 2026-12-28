import { chooseRelease, compareReleaseVersions, preparation, releaseVersion } from '../backend/native/ReleasePolicy';
import { updateAdmission } from '../launcher/UpdatePolicy';
import type { UmbraReleaseBuild, UmbraUpdateState } from '../shared/appUpdate';

export function panelActivity(update: boolean, relaunch: boolean, admitting: boolean) {
  const flags = preparation.updateControllerState(0, +update | (+relaunch << 1) | (+admitting << 2), 0);
  return { busy: !!(flags & 1), refresh: !!(flags & 2) };
}

export function installedSnapshot(installed: string, current: string, startup: string) {
  const facts = +(releaseVersion(installed) === 2) | (+(installed === current) << 1)
    | (+(installed === startup) << 2);
  const result = preparation.updateControllerState(1, facts, 0);
  return { verified: !!(result & 1), replace: !!(result & 2), reopen: !!(result & 4) };
}

type Lease = { (): void; owns(): boolean };

type InstallHost = {
  json(data: unknown, status?: number): Response;
  releases(includePrerelease: boolean): Promise<UmbraReleaseBuild[]>;
  installed(): string;
  changed(): boolean;
  occupied(): boolean;
  claim(tool: 'comfyui' | 'aitoolkit'): Lease;
  publish(release: UmbraReleaseBuild): Promise<UmbraUpdateState>;
  fail(error: string): Promise<unknown>;
  start(release: UmbraReleaseBuild, state: UmbraUpdateState, verify: () => void): Promise<void>;
  active(task: Promise<void> | null): void;
  report(error: unknown): void;
};

const enum Step {
  Lookup = 1, Inspect, Maintenance, Admit, ClaimComfy, ClaimToolkit, Publish, Verify,
  Refuse, Start, Accepted, Unwind, FreeToolkit, FreeComfy,
}

const stale = 'The installed app or its maintenance ownership changed. Close and reopen Setup before retrying.';

// Hold both root-local maintenance leases until the background operation
// settles. A failed second claim must release only the first lease. Never
// authorize the worker from the version observed before asynchronous I/O.
export async function prepareControllerInstall(request: Request, expected: string, host: InstallHost) {
  let comfy: Lease | undefined, toolkit: Lease | undefined;
  let transferred = false;
  const release = () => {
    const held = +!!toolkit | (+!!comfy << 1);
    let step = preparation.updateInstallStep(Step.Unwind, held);
    try {
      if (step === Step.FreeToolkit) {
        step = preparation.updateInstallStep(step, held);
        toolkit!();
      }
    } finally {
      if (step === Step.FreeComfy) comfy!();
    }
  };
  let selected!: UmbraReleaseBuild, state!: UmbraUpdateState;
  let verified = false, newer = false, occupied = false, changed = false;
  let denied: ReturnType<typeof updateAdmission> = null;
  const current = () => {
    const now = host.installed();
    const facts = +(releaseVersion(now) === 2) | (+(now === expected) << 1)
      | (+!host.changed() << 2) | (+!!comfy?.owns() << 3) | (+!!toolkit?.owns() << 4);
    return !!(preparation.updateControllerState(2, facts, compareReleaseVersions(selected.version, now)) & 2);
  };
  const verify = () => { if (!current()) throw new Error(stale); };
  const reject = (error: string, status: number) => host.json({ success: false, error }, status);
  let step = 0, flags = 0;
  try {
    for (;;) {
      step = preparation.updateInstallStep(step, flags);
      switch (step) {
        case Step.Lookup: {
          const body = await request.json().catch(() => ({})) as Record<string, unknown>;
          const tag = String(body.tag || '');
          const preview = body.includePrerelease === true;
          const chosen = chooseRelease(await host.releases(preview), tag, preview);
          if (chosen) { selected = chosen; flags |= 1; }
          break;
        }
        case Step.Inspect: {
          const now = host.installed();
          const snapshot = installedSnapshot(now, expected, expected);
          verified = snapshot.verified;
          changed = snapshot.reopen;
          newer = !!(preparation.updateControllerState(2, +verified, compareReleaseVersions(selected.version, now)) & 1);
          if (newer) flags |= 2;
          break;
        }
        case Step.Maintenance:
          occupied = host.occupied();
          break;
        case Step.Admit:
          denied = updateAdmission('install', {
            valid: verified, newer, setup: occupied, reopen: newer && !occupied && (changed || host.changed()),
          });
          if (!denied) flags |= 4;
          break;
        case Step.ClaimComfy:
          comfy = host.claim('comfyui');
          break;
        case Step.ClaimToolkit:
          toolkit = host.claim('aitoolkit');
          break;
        case Step.Publish:
          state = await host.publish(selected);
          break;
        case Step.Verify:
          if (current()) flags |= 8;
          break;
        case Step.Refuse:
          await host.fail(stale);
          break;
        case Step.Start: {
          const operation = host.start(selected, state, verify)
            .catch(error => host.report(error))
            .finally(() => {
              try { release(); }
              finally { host.active(null); }
            });
          transferred = true;
          host.active(operation);
          break;
        }
        case Step.Accepted: return host.json({ success: true, accepted: true, targetVersion: selected.version }, 202);
        case -1: return reject('The selected release is unavailable for this platform.', 404);
        case -2: return reject(denied!.error, denied!.status);
        case -3: return reject(stale, 409);
        default: throw new Error('Invalid updater preparation action.');
      }
    }
  } finally {
    if (!transferred) release();
  }
}
