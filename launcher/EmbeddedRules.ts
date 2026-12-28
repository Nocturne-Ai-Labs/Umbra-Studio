import { optionalEmbeddedRules } from './UpdateRulesMacro' with { type: 'macro' };

// One immutable module per bundle. Consumers have independent memory,
// allocators and mutable globals. A detached worker never resolves a path
// from the request, installation under repair or current working directory.
const encoded = optionalEmbeddedRules();
let compiled: WebAssembly.Module | undefined;

export function newRulesInstance<T>(verified: boolean): T {
  if (!verified || !encoded) throw new Error('Studio rules are unavailable. Build or repair the runtime before retrying.');
  compiled ??= new WebAssembly.Module(Buffer.from(encoded, 'base64'));
  return new WebAssembly.Instance(compiled).exports as unknown as T;
}
