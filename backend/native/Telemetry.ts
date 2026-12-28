import { generationRules } from './GenerationRules';

const columns = 20;
const fields = 5;
const capacity = 32 * columns + 2000 * fields;
let pointer: number | undefined;
let page: Float64Array | undefined;

export type TelemetryEvent = {
  type: string; clientId: string; at: number; durationMs: number; bytes: number;
  receivedAt: number; clientLabel: string; mode: string; path?: string;
};

type Client = { clientId: string; createdAt: number; lastSeenAt: number };

export function observedAt(now: number, raw: unknown) {
  return generationRules().telemetryTime(now, Number(raw));
}

function buffer() {
  const rules = generationRules();
  pointer ??= rules.blood_alloc(capacity * 8, 16);
  if (!page || page.buffer !== rules.memory.buffer) page = new Float64Array(rules.memory.buffer, pointer, capacity);
  return { rules, address: pointer, data: page };
}

// The module only sees numeric slots. Strings, paths and addresses remain in
// the host. No views into reusable WASM memory escape a snapshot.
export function summarizeTelemetry<T extends Client>(
  clients: T[], events: TelemetryEvent[], now: number, recentWindowMs: number, head = 0,
) {
  if (clients.length > 32 || events.length > 2000) throw new RangeError('Telemetry buffer exceeded.');
  const { rules, address, data } = buffer();
  const slots = new Map<string, number>();
  for (let i = 0; i < clients.length; i++) {
    slots.set(clients[i].clientId, i + 1);
    data[i * columns + 19] = clients[i].lastSeenAt;
  }
  const offset = columns * clients.length;
  for (let i = 0; i < events.length; i++) {
    const event = events[(head + i) % events.length];
    const k = offset + fields * i;
    data[k] = slots.get(event.clientId) ?? 0;
    data[k + 1] = event.type === 'ping' ? 1 : event.type === 'interaction' ? 2 :
      event.type === 'resource' ? 3 : event.type === 'longtask' ? 4 : 0;
    data[k + 2] = event.at;
    data[k + 3] = event.durationMs;
    data[k + 4] = event.bytes;
  }
  if (!rules.telemetryScan(address, offset + fields * events.length, clients.length, now, recentWindowMs)) {
    throw new Error('Invalid telemetry page.');
  }
  const recentEvents: TelemetryEvent[] = [];
  for (let i = events.length - 1; i >= 0 && recentEvents.length < 80; i--) {
    if (data[offset + fields * i]) recentEvents.push(events[(head + i) % events.length]);
  }
  const rows = clients.map((client, i) => {
    const c = columns * i;
    return {
      ...client,
      eventCount: data[c],
      pingCount: data[c + 1],
      rttAvgMs: Math.round(data[c + 3]),
      rttMaxMs: Math.round(data[c + 4]),
      interactionCount: data[c + 5],
      interactionAvgMs: Math.round(data[c + 7]),
      interactionMaxMs: Math.round(data[c + 8]),
      resourceCount: data[c + 9],
      resourceBytes: data[c + 18],
      resourceAvgMs: Math.round(data[c + 11]),
      resourceMaxMs: Math.round(data[c + 12]),
      longTaskCount: data[c + 13],
      longTaskTotalMs: Math.round(data[c + 15]),
      live: !!data[c + 19],
      recentWindowMs,
      ageMs: now - client.createdAt,
      idleMs: now - client.lastSeenAt,
      lastRttMs: Math.round(data[c + 17]),
    };
  });
  return { clients: rows, recentEvents };
}

// Only the event objects and the most recent description of each client
// stay in the host. The append plan is calculated on numeric observations.
export class TelemetryHistory<T extends Client> {
  private readonly clients = new Map<string, T>();
  private readonly ring: TelemetryEvent[] = [];
  private head = 0;
  private lastReport = 0;

  get(id: string) { return this.clients.get(id); }

  append(client: T, now: number, count: number, read: (index: number) => TelemetryEvent) {
    const { data, address, rules } = buffer();
    let end = 5;
    for (const [id, current] of this.clients) {
      data[end++] = id === client.clientId ? client.lastSeenAt : current.lastSeenAt;
    }
    if (!this.clients.has(client.clientId)) data[end++] = client.lastSeenAt;
    const result = rules.telemetryAppend(address, end, count, this.head, this.ring.length, now - this.lastReport);
    if (!result) throw new Error('Invalid telemetry append.');
    const [accepted, write, next, size, report] = data;
    // Finish parsing before committing so malformed samples never leave
    // behind a partially updated ring or an oversized snapshot.
    const events: TelemetryEvent[] = [];
    for (let i = 0; i < accepted; i++) events.push(read(i));
    this.clients.set(client.clientId, client);
    if (result > 1) this.clients.delete(Array.from(this.clients.keys())[result - 2]);
    for (let i = 0; i < accepted; i++) this.ring[(write + i) % size] = events[i];
    this.head = next;
    if (report) this.lastReport = now;
    return !!report;
  }

  snapshot(now: number, windowMs: number, only?: T) {
    const clients = only ? [only] : Array.from(this.clients.values()).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
    return summarizeTelemetry(clients, this.ring, now, windowMs, this.head);
  }
}
