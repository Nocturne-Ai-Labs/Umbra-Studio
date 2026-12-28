import { isDeepStrictEqual } from 'node:util';
import { generationRules } from './native/GenerationRules';

export function preferenceSections(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 0;
  const fields = value as Record<string, unknown>;
  function shape(key: string) {
    if (!Object.hasOwn(fields, key)) return 0;
    const raw = fields[key];
    if (raw === null) return 2;
    return typeof raw === 'object' && !Array.isArray(raw) ? 1 : 3;
  }
  return generationRules().settingsSections(+(!('schemaVersion' in fields) || fields.schemaVersion === 1),
    shape('appSettings'), shape('powerPrompterSettings'), shape('themeSettings'));
}

// The client receives an environment-selected Comfy endpoint. Echoing that
// read-only value must retain the host's stored setting, not change it.
export function preserveRemoteComfyUrl(
  patch: Record<string, unknown>, current: Record<string, unknown>,
  hostRequest: boolean, environmentUrl?: string,
): Record<string, unknown> {
  const echo = generationRules().settingsEcho(+hostRequest, +!!environmentUrl,
    +(patch['comfyui.url'] === environmentUrl), +Object.hasOwn(current, 'comfyui.url'));
  if (!echo) return patch;
  const next = { ...patch };
  if (echo === 1) next['comfyui.url'] = current['comfyui.url'];
  else delete next['comfyui.url'];
  return next;
}

export const HOST_ONLY_SERVICE_SETTING_DEFAULTS: Record<string, unknown> = {
  'comfyui.url': 'http://127.0.0.1:8188',
  'comfyui.path': '',
  'comfyui.securityLevel': 'normal',
  'aitoolkit.url': 'http://127.0.0.1:8675',
  'aitoolkit.path': '',
  'appUpdate.mode': 'source',
  'appUpdate.releaseChannel': 'stable',
  'appUpdate.feedUrl': '',
};

export const HOST_ONLY_FILESYSTEM_SETTING_DEFAULTS: Record<string, unknown> = {
  'library.externalRoots': [],
  'library.enableExternalRoots': true,
  'comfyui.externalOutputPath': '',
  'library.trashStoragePath': '',
};

export function validateHostOnlySettingChanges(
  patch: Record<string, unknown>,
  current: Record<string, unknown>,
  hostRequest: boolean,
): string | null {
  // Full-settings saves deserialize fresh arrays even when grants are unchanged.
  const changed = (defaults: Record<string, unknown>) => !hostRequest && Object.keys(defaults).some(key =>
    Object.hasOwn(patch, key) && !isDeepStrictEqual(patch[key], Object.hasOwn(current, key) ? current[key] : defaults[key]));
  const reason = generationRules().settingsAccess(+hostRequest, +changed(HOST_ONLY_SERVICE_SETTING_DEFAULTS),
    +changed(HOST_ONLY_FILESYSTEM_SETTING_DEFAULTS));
  if (reason === 1) return 'Local service and updater settings can only be changed from the host PC.';
  if (reason === 2) return 'Host filesystem access settings can only be changed from the host PC.';
  return null;
}

/** Old browser snapshots must not revoke directory grants during unrelated saves. */
export function validateFilesystemGrantRemoval(
  patch: Record<string, unknown>, current: Record<string, unknown>, explicitFilesystemEdit: boolean,
): string | null {
  const has = (key: string) => Object.hasOwn(patch, key);
  if (!has('library.externalRoots') && !has('library.enableExternalRoots') && !has('comfyui.externalOutputPath')) return null;
  const pathKey = (value: unknown) => {
    const path = String(value ?? '').trim().replace(/\\/g, '/').replace(/\/+$/, '');
    return process.platform === 'win32' ? path.toLowerCase() : path;
  };
  const roots = (value: unknown) => Array.isArray(value) ? value.map(pathKey).filter(Boolean) : [];
  const previous = roots(current['library.externalRoots']);
  const next = has('library.externalRoots') ? new Set(roots(patch['library.externalRoots'])) : null;
  const output = has('comfyui.externalOutputPath') ? pathKey(current['comfyui.externalOutputPath']) : '';
  if (generationRules().settingsGrants(+explicitFilesystemEdit, previous.length, +!!next,
    +(next !== null && previous.some(root => !next.has(root))), +(current['library.enableExternalRoots'] !== false),
    +(patch['library.enableExternalRoots'] === false), +has('comfyui.externalOutputPath'), +!!output,
    +(!!output && pathKey(patch['comfyui.externalOutputPath']) !== output))) {
    return 'An outdated settings save tried to remove saved folder access. Your folders were preserved. Refresh this Studio tab; use Settings > Storage to intentionally change folder access.';
  }
  return null;
}
