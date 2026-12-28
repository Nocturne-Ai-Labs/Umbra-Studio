// Synchronous ownership and delivery policy for WebSocket handlers.
// Caller objects, projected preview bytes and connection handles stay in JS.
export interface PrompterSocketRules {
  socketRequestPlan(ptr: number, len: number, kind: number, kindLength: number, address: number, addressLength: number, legacy: number, connected: number, all: number): number;
  socketClaim(pending: number, sameSource: number, sameTarget: number): number;
  socketDelivery(kind: number, id: number, pending: number, owner: number, direct: number, broadcast: number): number;
  socketSummary(ptr: number, len: number, success: number, paused: number, canceled: number, outputs: number, active: number): number;
  socketStop(stage: number, ptr: number, length: number, value: number, count: number): number;
  socketDispatch(route: number, previous: number, requested: number, compact: number, persist: number, nested: number, flat: number): number;
  socketDisconnect(ptr: number, len: number, count: number, member: number, timer: number, role: number): number;
  socketControl(route: number, affected: number, batches: number, paused: number, failed: number, unsubmitted: number): number;
  socketRemainder(source: number, cleared: number, canceled: number, aborted: number): number;
  socketRecipient(kind: number, owner: number, open: number, openOnly: number, broadcast: number, sensitive: number): number;
  socketRole(previous: number, current: number, same: number): number;
}
