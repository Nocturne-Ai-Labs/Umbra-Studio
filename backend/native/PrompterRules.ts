export interface PrompterRules {
  documentLayout(pointer: number, length: number, sets: number, count: number, rows: number, active: number, limit: number): number;
  prompterSettings(values: number, count: number, tokens: number, size: number, editor: number, traversal: number): number;
  prompterLimit(n: number): number;
  prompterShuffle(n: number): number;
  prompterSet(n: number, limit: number, list: number): number;
  stackStrength(n: number, fallback: number): number;
  prompterRoute(kind: number, client: number, bridge: number, remote: number, requested: number, batch: number): number;
  uploadOwner(event: number, active: number, same: number, transfer: number, request: number): number;
  uploadPending(pointer: number, length: number, bytes: number, active: number, kind: number,
    idLength: number, tokenLength: number): number;
  uploadReceive(pointer: number, length: number, event: number, ordinal: number, text: number,
    units: number, pending: number, kind: number, id: number): number;
  uploadOutcome(event: number, prior: number, same: number, count: number): number;
  uploadWindow(input: number, units: number, marks: number, capacity: number, carry: number): number;
}
