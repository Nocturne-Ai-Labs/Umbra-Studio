export type DocumentSessionRules = {
  documentOverwrite(cards: number, content: number, bytes: number, nextCards: number, nextContent: number, nextBytes: number): number;

  documentSessionOwner(stage: number, same: number, open: number, dirty: number, revision: number,
    expected: number, detached: number): number;
  documentSessionRecovery(stage: number, dirty: number, file: number, present: number, same: number,
    draft: number, saved: number): number;
  documentSessionOpen(stage: number, active: number, dirty: number, present: number, same: number,
    healed: number): number;
  documentSessionWrite(pointer: number, length: number, stage: number, save: number, force: number,
    dirty: number, present: number, same: number, active: number): number;
  documentSessionClock(pointer: number, length: number, stage: number): number;
};
