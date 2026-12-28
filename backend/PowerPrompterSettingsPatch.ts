import { generationRules } from './native/GenerationRules';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Apply only submitted settings fields to the latest persisted document. */
export function mergePowerPrompterSettingsPatch(
  current: Record<string, unknown>,
  changes: unknown,
): Record<string, unknown> {
  if (!isRecord(changes)) throw new TypeError('Invalid Power Prompter settings patch');
  const shape = (key: string) => !Object.hasOwn(changes, key) ? 0
    : isRecord(changes[key]) ? 1 : changes[key] === null ? 2 : 3;
  const plan = generationRules().settingsPrompterPatch(shape('colors'), shape('autocomplete'),
    +isRecord(current.colors) + 2 * +isRecord(current.autocomplete));
  const keys = ['colors', 'autocomplete'];
  if (plan < 0) throw new TypeError(`Invalid Power Prompter ${keys[-plan - 1]} patch`);
  const next = { ...current, ...changes };
  for (const [i, key] of keys.entries()) {
    if (plan & (1 << i)) next[key] = { ...(plan & (4 << i) ? current[key] as object : {}), ...changes[key] as object };
  }
  return next;
}
