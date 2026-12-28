export interface MediaExportRules {
  mediaJobLease(header: number, body: number, identical: number): number;
  mediaJobSequence(requested: number, previous: number, regular: number, bytes: number): number;
  mediaExportFormat(pointer: number, units: number, watermark: number): number;
  mediaExportArgs(mode: number, pointer: number, capacity: number): number;
  mediaExportExit(mode: number, aborted: number, failed: number, success: number): number;
}
