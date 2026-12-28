export type DatasetZipRules = {
  datasetZipName(pointer: number, length: number, directory: number): number;
  datasetZipLayout(pointer: number, length: number, mode: number, width: number, size: number): number;
  datasetZipBudget(pointer: number, length: number, event: number, bytes: number, observed: number, expected: number): number;
  datasetZipRecord(pointer: number, length: number, kind: number, mode: number, width: number, crc: number,
    packed: number, size: number, offset: number, year: number, month: number, day: number, hours: number, minutes: number, seconds: number): number;
};
