import { optionalEmbeddedRules } from '../launcher/UpdateRulesMacro';

// Reuse the standalone updater's trusted build-time path. A new source
// checkout can import setup-tools before its first native build. Damaged,
// redirected or incompatible modules must never trigger the bootstrap path.
export function hasManagedRules() {
  const encoded = optionalEmbeddedRules();
  if (!encoded) return false;
  const module = new WebAssembly.Module(Buffer.from(encoded, 'base64'));
  const names = new Set(WebAssembly.Module.exports(module).map(item => item.name));
  if (!['managedNodeState', 'managedPythonStatus', 'managedModuleStatus', 'managedRepairPlan',
    'managedBridge', 'managedPipeline', 'managedTriton'].every(name => names.has(name))) {
    throw new Error('Missing managed dependency rules. Rebuild the Blood runtime before packaging.');
  }
  return true;
}
