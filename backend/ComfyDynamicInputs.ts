import { generationRules } from './native/GenerationRules';
import { officialToken } from './native/OfficialCatalog';

type Descriptor = [unknown, Record<string, any>?];
type InputGroups = { required?: Record<string, Descriptor>; optional?: Record<string, Descriptor> };

// Dotted socket keys and descriptors must retain their original JS identity.
// Define data properties so a schema's literal "__proto__" is a normal input.
export function expandComfyRuntimeInputs(groups: InputGroups, values: Record<string, unknown>): InputGroups {
  const result = { required: {} as Record<string, Descriptor>, optional: {} as Record<string, Descriptor> };
  const api = generationRules();
  const put = (kind: keyof InputGroups, key: string, descriptor: Descriptor) => {
    if (key !== '__proto__') result[kind][key] = descriptor;
    else Object.defineProperty(result[kind], key, { value: descriptor, writable: true, enumerable: true, configurable: true });
  };
  const expand = (inputs: InputGroups, prefix = '', depth = 0) => {
    if (!api.officialDynamic(0, depth, 0, 0, 0, 0)) throw new Error('ComfyUI dynamic input schema is too deeply nested.');
    for (const kind of ['required', 'optional'] as const) {
      for (const [name, descriptor] of Object.entries(inputs[kind] || {})) {
        const key = prefix ? prefix + '.' + name : name;
        const mode = officialToken(descriptor[0], 'descriptor');
        if (mode === 1) {
          const template = descriptor[1]?.template;
          const required = Object.values(template?.input?.required || {}) as Descriptor[];
          const child = required[0] || Object.values(template?.input?.optional || {})[0] as Descriptor;
          const names = Array.isArray(template?.names) ? template.names : null;
          const count = names ? names.length : typeof template?.prefix === 'string' && typeof template.max === 'number' ? template.max : NaN;
          const min = typeof template?.min === 'number' ? template.min : NaN;
          const plan = api.officialDynamic(1, count, min, +!!child, +!!names, +!!required.length);
          if (!plan || names?.some((entry: unknown) => typeof entry !== 'string')) {
            throw new Error('ComfyUI dynamic input ' + key + ' has an unsupported template.');
          }
          for (let i = 0; i < count; i++) {
            if (names && !(i in names)) continue;
            const entry = names ? names[i] : template.prefix + i;
            put(i < plan - 1 ? 'required' : 'optional', key + '.' + entry, child);
          }
        } else if (mode === 2) {
          const options = descriptor[1]?.options;
          const available = Array.isArray(options);
          const keys = available ? options.map(option => option.key) : [];
          const supplied = available && Object.hasOwn(values, key);
          const selected = supplied ? options.find(option => option.key === values[key]) : undefined;
          const plan = api.officialDynamic(2, 0, 0, +available, +supplied, +!!selected);
          if (plan === 0) throw new Error('ComfyUI dynamic selector ' + key + ' has no options.');
          put(kind, key, ['COMBO', { options: keys }]);
          if (plan === 2) throw new Error('ComfyUI dynamic selector ' + key + ' has an unavailable option.');
          if (plan === 3) expand(selected.inputs || {}, key, depth + 1);
        } else {
          put(kind, key, descriptor);
        }
      }
    }
  };
  expand(groups);
  return result;
}
