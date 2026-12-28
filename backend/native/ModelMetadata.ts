import { extname } from 'node:path';
import { runBlood } from './BloodSession';

// The caller has already resolved the model under an allowed root.
export async function readModelMetadata(path: string, safetensorsOnly = false) {
  const ext = extname(path).toLowerCase();
  if (ext !== '.safetensors' && (safetensorsOnly || ext !== '.gguf')) return null;
  const result = await runBlood<{ metadata: Record<string, unknown> | null } | null>(
    'model-header', { path }, { lane: 'model-header', timeoutMs: 60_000 },
  );
  return result?.metadata ?? null;
}
