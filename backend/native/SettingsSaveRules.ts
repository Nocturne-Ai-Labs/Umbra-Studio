export interface SettingsSaveRules {
  settingsBootstrap(seed: number, exists: number, separate: number, bundled: number): number;
  settingsDocument(root: number, app: number, paths: number, servers: number, training: number): number;
  settingsPrompterPatch(colors: number, autocomplete: number, previous: number): number;
  settingsSections(schema: number, app: number, prompter: number, theme: number): number;
  settingsAccess(host: number, service: number, files: number): number;
  settingsGrants(explicit: number, roots: number, present: number, removes: number, enabled: number,
    disables: number, output: number, previous: number, different: number): number;
  settingsEcho(host: number, override: number, returned: number, stored: number): number;
}
