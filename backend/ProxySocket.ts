import type { ServerWebSocket } from 'bun';
import { generationRules } from './native/GenerationRules';

export type ProxySocketState = {
  endpoint: string;
  queuedMessages?: Array<string | Buffer>;
  queuedMessageBytes?: number;
  upstream?: WebSocket;
};
type Client = Pick<ServerWebSocket<ProxySocketState>, 'data' | 'send' | 'close' | 'readyState'>;
type RecordTraffic = (endpoint: string, direction: 'in' | 'out', bytes: number) => void;

export function forwardProxyMessage(ws: Client, payload: string | Buffer, record: RecordTraffic) {
  const { data } = ws;
  const bytes = typeof payload === 'string' ? Buffer.byteLength(payload) : payload.byteLength;
  record(data.endpoint, 'in', bytes);
  if (data.upstream?.readyState === WebSocket.OPEN) {
    data.upstream.send(payload);
    return;
  }
  const queued = (data.queuedMessages ??= []);
  const prior = data.queuedMessageBytes ?? 0;
  if (!generationRules().proxyQueue(queued.length, prior, bytes)) {
    try { ws.close(1009, 'Proxy upstream is not ready'); } catch {}
    return;
  }
  queued.push(payload);
  data.queuedMessageBytes = prior + bytes;
}

// Endpoint-specific reachability checks, credentials and protocol negotiation
// finish before attaching the relay. The Comfy probe can already have queued frames.
export function attachProxySocket(ws: Client, upstream: WebSocket, record: RecordTraffic) {
  const state = ws.data;
  state.upstream = upstream;
  upstream.binaryType = 'arraybuffer';
  upstream.onopen = () => {
    const queued = state.queuedMessages;
    state.queuedMessages = undefined;
    state.queuedMessageBytes = 0;
    if (ws.readyState !== 1) return upstream.close();
    if (queued) for (const message of queued) upstream.send(message);
  };
  function relay(payload: string | Buffer) {
    if (ws.readyState !== 1) return;
    ws.send(payload);
    record(state.endpoint, 'out', typeof payload === 'string' ? Buffer.byteLength(payload) : payload.byteLength);
  }
  upstream.onmessage = event => {
    try {
      const data = event.data;
      if (typeof data === 'string') relay(data);
      else if (data instanceof ArrayBuffer) relay(Buffer.from(data));
      else if (data instanceof Blob) void data.arrayBuffer().then(bytes => relay(Buffer.from(bytes))).catch(() => undefined);
    } catch (error) {
      console.warn('[Proxy] Failed to relay websocket message:', error);
    }
  };
  upstream.onclose = () => { try { ws.close(); } catch {} };
}
