export interface PrompterControlRules {
  controlImage(pointer: number, count: number): number;
  controlVideo(pointer: number, count: number, family: number): number;
  controlGeneration(pointer: number, count: number): number;
  controlDetail(pointer: number, count: number, position: number, present: number, values: number, defaults: number, legacy: number): number;
  controlStack(pointer: number, count: number, sets: number, disabled: number): number;
  controlLimit(kind: number): number;
  controlCard(pointer: number, count: number, duplicates: number, style: number, groups: number): number;
  controlLegacy(pointer: number, count: number, header: number): number;
  controlNulls(pointer: number, count: number): number;
  controlSlug(pointer: number, capacity: number, count: number, prior: number): number;
}
