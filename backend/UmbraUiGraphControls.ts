import { withGraphDependencies } from './native/GraphDependencies';
import { graphClipDepth, graphOperation, planGraphLinks } from './native/GraphControls';

type PromptGraphNode = {
  class_type?: unknown;
  inputs?: Record<string, unknown>;
};

export type UmbraUiClipSkipGraphResult = {
  clipSkip: number;
  bypassedNodeIds: string[];
  configuredNodeIds: string[];
};

type Graph = Record<string, PromptGraphNode>;
type Stage = { id: string; operation: 'clip' | 'upscale' };

function reference(value: unknown): value is [string, unknown, ...unknown[]] {
  return Array.isArray(value) && value.length >= 2 && typeof value[0] === 'string' && Number.isFinite(Number(value[1]));
}

// Blood owns the reverse index and consumer order. Clone host inputs
// only for selected readers and publish writes after validating all ports.
function bypass(graph: Graph, stages: Stage[]) {
  if (!stages.length) return [];
  return withGraphDependencies(Object.keys(graph), stages, readers => {
    const removed: string[] = [];
    for (const { id, operation } of stages) {
      const source = graph[id].inputs?.[operation === 'clip' ? 'clip' : 'image'];
      const input = reference(source) ? source : [];
      const consumers = readers.consumers(id);
      const slots: number[] = [];
      const changes: Array<{ node: PromptGraphNode; inputs: Record<string, unknown> }> = [];
      const writes: Array<{ target: Record<string, unknown>; key: string; reader: string }> = [];

      function track(value: unknown, reader: string) {
        if (!readers.pending() || !value || typeof value !== 'object') return;
        if (Array.isArray(value) && typeof value[0] === 'string') readers.observe(value[0], reader);
        for (const child of Object.values(value)) track(child, reader);
      }

      function scan(target: Record<string, unknown>, key: string, reader: string): void {
        const value = target[key];
        if (!value || typeof value !== 'object') return;
        if (reference(value) && value[0] === id) {
          slots.push(Number(value[1]));
          writes.push({ target, key, reader });
          return;
        }
        if (Array.isArray(value) && typeof value[0] === 'string') readers.observe(value[0], reader);
        const copy = (Array.isArray(value) ? value.slice() : Object.fromEntries(Object.entries(value))) as Record<string, unknown>;
        target[key] = copy;
        for (const field of Object.keys(copy)) scan(copy, field, reader);
      }

      // Reject a disconnected source or an invalid self-link before
      // traversing any consumers, even in malformed imported workflows.
      const self = input[0] === id;
      if (!input.length || self) planGraphLinks(id, operation, !!input.length, self, []);
      for (const reader of consumers) {
        if (!Object.hasOwn(graph, reader)) continue;
        const consumer = graph[reader];
        const inputs = operation === 'clip' ? consumer?.inputs : consumer.inputs;
        if (!inputs || typeof inputs !== 'object') continue;
        const change = { node: consumer, inputs };
        scan(change, 'inputs', reader);
        changes.push(change);
      }
      const needsSize = planGraphLinks(id, operation, true, self, slots);
      let sizeId = `${id}_disabled_size`;
      if (needsSize) while (graph[sizeId]) sizeId += '_';
      for (let i = 0; i < writes.length; i++) {
        const { target, key, reader } = writes[i];
        // The native plan distinguishes a normalized CLIP pair, the
        // original image tuple, width, height and the status literal.
        switch (slots[i]) {
          case 0: target[key] = [input[0], Number(input[1])]; break;
          case 1: target[key] = [...input]; break;
          case 2: target[key] = [sizeId, 0]; break;
          case 3: target[key] = [sizeId, 1]; break;
          case 4: target[key] = 'disabled'; break;
        }
        track(target[key], reader);
        // Replacing an array's first element with the status string can
        // turn that array into a reference to a node named "disabled".
        if (key === '0' && Array.isArray(target) && typeof target[0] === 'string') readers.observe(target[0], reader);
      }
      for (const { node, inputs } of changes) node.inputs = inputs;
      if (needsSize) {
        graph[sizeId] = { class_type: 'GetImageSize', inputs: { image: [...input] } };
        readers.created(sizeId);
        track(input, sizeId);
      }
      delete graph[id];
      removed.push(id);
    }
    return removed;
  });
}

export function applyUmbraUiClipSkipToGraph(
  graph: Graph,
  requestedClipSkip: unknown,
): UmbraUiClipSkipGraphResult {
  const clipSkip = graphClipDepth(requestedClipSkip);
  const configuredNodeIds: string[] = [];
  const stages: Stage[] = [];
  for (const [id, node] of Object.entries(graph)) {
    const operation = graphOperation('clip', node?.class_type, clipSkip);
    if (operation === 'configure') {
      node.inputs = node.inputs && typeof node.inputs === 'object' ? node.inputs : {};
      node.inputs.stop_at_clip_layer = -clipSkip;
      configuredNodeIds.push(id);
    } else if (operation === 'clip') stages.push({ id, operation });
  }
  return { clipSkip, bypassedNodeIds: bypass(graph, stages), configuredNodeIds };
}

export function bypassDisabledUmbraUiOutputUpscale(graph: Graph): string[] {
  const stages: Stage[] = [];
  for (const [id, node] of Object.entries(graph)) {
    const operation = graphOperation('upscale', node?.class_type, 0, node?.inputs?.enabled === false);
    if (operation === 'upscale') stages.push({ id, operation });
  }
  return bypass(graph, stages);
}
