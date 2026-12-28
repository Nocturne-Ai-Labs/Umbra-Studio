import { runBlood } from './native/BloodSession';

export const MAX_DATASET_CONCEPT_SETTINGS_REQUEST_BYTES = 1024 * 1024;

// The HTTP route resolves and authorizes the concept folder. Blood reads
// the fixed leaf, normalizes options and checks the previous revision.
export function readDatasetConceptSettings(directory: string, folder: string) {
  return runBlood<Record<string, unknown>>('concept', { directory, folder }, { lane: 'concept-read' });
}

export function writeDatasetConceptSettings(directory: string, folder: string, settings: Record<string, unknown>) {
  return runBlood<Record<string, unknown>>('concept', { directory, folder, settings, write: true }, { lane: 'concept-write' });
}
