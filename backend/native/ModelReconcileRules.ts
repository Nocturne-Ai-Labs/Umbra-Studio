export interface ModelReconcileRules {
  reconcileRecovery(cursor: number, aliases: number, enabled: number, current: number, found: number): number;
  reconcilePreview(phase: number, flags: number, ext: number, length: number): number;
  reconcileRevision(phase: number, identity: number, size: number, birth: number, modified: number): number;
  reconcileCommit(phase: number, flags: number): number;
}
