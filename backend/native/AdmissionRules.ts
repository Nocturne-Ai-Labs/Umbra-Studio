export type AdmissionRules = {
  queueHead(pointer: number, length: number, before: number): number;
  savedAdmission(stage: number, flags: number, prepared: number, accepted: number): number;
};
