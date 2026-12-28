import { generationRules } from './native/GenerationRules';

export function normalizePowerPrompterDispatchDelay(value: unknown): number {
  return generationRules().submissionDelay(0, Number(value), 0, 0, 0, 0);
}

/** An explicit live change wins over admissions that were already validating. */
export class PowerPrompterDispatchDelayControl {
  revision = 0;
  value = 0;

  update(value: unknown): number {
    const delay = generationRules().submissionDelay(1, Number(value), 0, 0, 0, 0);
    if (delay < 0) {
      throw new Error('Power Prompter dispatch delay must be between 0 and 600000 milliseconds.');
    }
    this.value = delay;
    this.revision += 1;
    return this.value;
  }

  resolve(value: unknown, admissionRevision = this.revision): number {
    const requested = generationRules().submissionDelay(2, admissionRevision, this.revision, +(value != null), 0, 0);
    return requested ? normalizePowerPrompterDispatchDelay(value) : this.value;
  }
}

/** Queue projection is lazy. Most requests never need a scan of every queued prompt. */
export function resolvePowerPrompterAdmissionDispatchDelay(
  control: PowerPrompterDispatchDelayControl,
  options: {
    requestedDelayMs: unknown;
    admissionRevision?: number;
    effectiveLiveDelayMs: number | (() => number);
    restoredSavedQueue?: boolean;
    inheritQueueDispatchDelay?: boolean;
    powerPrompter?: boolean;
  },
): number {
  const source = generationRules().submissionDelay(3, 0, 0, +(options.powerPrompter !== false),
    +(options.inheritQueueDispatchDelay === true), +(options.restoredSavedQueue === true));
  if (!source) return 0;
  if (source === 1) return control.resolve(options.requestedDelayMs, options.admissionRevision);
  const live = options.effectiveLiveDelayMs;
  return normalizePowerPrompterDispatchDelay(typeof live === 'function' ? live() : live);
}

/**
 * Delay the first and subsequent prompts. Wall time accrues during pauses
 * and priority work. Check cancellation at each asynchronous boundary.
 */
export async function waitForPowerPrompterDispatchDelay(options: {
  getDelayMs: () => number;
  shouldStop: () => boolean;
  waitUntilRunnable: () => Promise<void>;
  runPriorityWork: () => Promise<void>;
  now?: () => number;
  sleep?: (ms: number) => Promise<unknown>;
}): Promise<void> {
  const now = options.now || Date.now;
  const sleep = options.sleep || ((ms: number) => Bun.sleep(ms));
  const { submissionWait } = generationRules();
  const startedAt = now();
  let stage = 0;
  for (;;) {
    const action = submissionWait(stage, +!!options.shouldStop(), startedAt, 0, 0);
    if (!action) return;
    if (action === -1) await options.waitUntilRunnable();
    else if (action === -2) await options.runPriorityWork();
    else if (action === -3) {
      const delay = submissionWait(4, 0, startedAt, Number(options.getDelayMs()), now());
      if (delay < 0) throw new Error('Invalid Power Prompter dispatch clock.');
      if (!delay) return;
      await sleep(delay);
      stage = 0;
      continue;
    } else throw new Error('Invalid Power Prompter dispatch step.');
    stage++;
  }
}
