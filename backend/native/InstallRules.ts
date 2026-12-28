export type InstallRules = {
  installDirectory(ptr: number, length: number, toolkit: number): number;
  installRoot(tool: number, configured: number, kind: number, preferred: number): number;
  installLayout(toolkit: number, directory: number, entryMask: number, pythonMask: number): number;
  installReady(busy: number, official: number, managed: number, detected: number, interpreter: number, script: number): number;
  installSetting(ptr: number, length: number, attention: number): number;
  installIni(ptr: number, length: number, output: number, slots: number): number;
  installCache(sage: number, available: number, launch: number, age: number): number;
  installConfig(modern: number, legacy: number): number;
};
