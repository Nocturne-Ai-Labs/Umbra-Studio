import type { UmbraUiInpaintJob as Job } from '../UmbraUiInpaintService';
import { generationRules } from './GenerationRules';
import { foldServiceJob, servicePhase } from './JobState';

const modes = ['staged', 'cancel', 'finish'] as const;
export function settleInpaint(job: Job, mode: typeof modes[number], failed = false, submitted = 0) {
  const next = foldServiceJob(job, 'inpaint');
  const actions = generationRules().inpaintSettle(modes.indexOf(mode), servicePhase(job.status),
    servicePhase(next.status), next.live, next.staging, +failed, submitted);
  if (actions & 1) job.status = next.status;
  if (actions & 4) job.cancelRequested = false;
  return { close: !!(actions & 2), monitor: !!(actions & 8), report: !!(actions & 16) };
}

const catalogActions = ['invalid', 'hit', 'join', 'load', 'publish'] as const;
export function inpaintCatalog(fetched: number | undefined, loading: boolean, now: number, count = -1) {
  return catalogActions[generationRules().inpaintCatalog(+(fetched !== undefined), now - (fetched ?? 0), +loading, count)];
}
