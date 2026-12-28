import type { UmbraUiPipelineResourceKind } from '../../shared/umbra-ui/pipelineTypes';

export type WorkflowPort = {
  node: number; input: string; kind: UmbraUiPipelineResourceKind; label: string;
  spec?: number | null; options: number[]; id: string; group: number;
};

const text = (s: unknown) => String(s || '').trim();
const option = (s: unknown) => text(s).replace(/\\/g, '/');

// Keep exact JS coercions and Unicode option text in the host. Handle zero
// represents an empty choice. Blood selects the first 500 distinct handles
// of a winning declaration without receiving model paths or graph values.
export function projectWorkflowResources(entries: [string, unknown][]) {
  return entries.map(([id, entry]) => {
    const node = entry as { class_type?: unknown; inputs?: Record<string, unknown>; _meta?: Record<string, unknown> } | null;
    const meta = node?._meta;
    const raw: Record<string, unknown>[] = [
      ...(Array.isArray(meta?.umbra_resources) ? meta.umbra_resources : []),
      ...(meta?.umbra_resource && typeof meta.umbra_resource === 'object' ? [meta.umbra_resource] : []),
    ];
    const choices: string[][] = [];
    let errors: Map<number, unknown> | undefined;
    const specs = raw.map((item, index) => {
      const input = text(item?.inputName || item?.input).toWellFormed();
      const kind = text(item?.kind || item?.type).toLowerCase();
      let options: number[] | undefined;
      if (Array.isArray(item?.options) && item.options.length) {
        // Match the worker JSON decoder for lone surrogates but restore
        // the exact first JS spelling in each declaration, even on ties.
        const names = choices[index] = [''];
        const handles = new Map<string, number>();
        options = Array.from(item.options, value => {
          const name = option(value);
          if (!name) return 0;
          const key = name.toWellFormed();
          const existing = handles.get(key);
          if (existing !== undefined) return existing;
          handles.set(key, names.length);
          return names.push(name) - 1;
        });
      }
      // Invalid or duplicate declarations used to be skipped before
      // coercing these fields. Report a coercion error only if selected.
      try {
        const key = text(item?.id).toWellFormed();
        const rank = Number(item?.order);
        return { input, kind, options, id: key || undefined, labeled: item?.label ? true : undefined,
          rank: Number.isFinite(rank) ? rank : undefined };
      } catch (error) {
        (errors ??= new Map()).set(index, error);
        return { input, kind, options };
      }
    });
    const className = text(node?.class_type);
    const inputs = node?.inputs;
    // An absent class can't infer a loader. Never enumerate the numeric
    // properties of malformed string inputs as if they were port names.
    const ports = className && inputs && (typeof inputs === 'object' || typeof inputs === 'function')
      ? Object.getOwnPropertyNames(inputs) : [];
    return { id, node, raw, choices, errors, spec: { id, className, ports, specs } };
  });
}

let numeric: Intl.Collator | undefined;

// Each group starts at its first index in the stable native ranking.
// Only equal-ranked nodes can need host ICU. Skip even that sort for
// same-node declarations and groups already in numeric locale order.
export function resolveWorkflowResources(nodes: ReturnType<typeof projectWorkflowResources>, ports: WorkflowPort[]) {
  const compare = (a: WorkflowPort, b: WorkflowPort) => a.node === b.node ? 0 :
    (numeric ??= new Intl.Collator(undefined, { numeric: true })).compare(nodes[a.node].id, nodes[b.node].id);
  for (let i = 1; i < ports.length; i++) {
    const start = ports[i].group;
    if (start === i || compare(ports[i - 1], ports[i]) <= 0) continue;
    let end = i + 1;
    while (end < ports.length && ports[end].group === start) end++;
    const tied = ports.slice(start, end).sort(compare);
    for (let j = 0; j < tied.length; j++) ports[start + j] = tied[j];
    i = end - 1;
  }
  return ports.map(({ node: index, input: inferred, kind, label, spec, options, id }, order) => {
    const { id: nodeId, node, raw, choices, errors, spec: row } = nodes[index];
    if (spec != null && errors?.has(spec)) throw errors.get(spec);
    const data = spec == null ? {} : raw[spec];
    const input = spec == null ? inferred : row.specs[spec].input;
    const value = node?.inputs?.[input];
    return {
      id, label: text(data.label || label).slice(0, 120),
      kind, nodeId, inputName: input, required: data.required !== false,
      defaultValue: typeof value === 'string' ? option(value) : '',
      options: spec == null ? [] : options.map(handle => choices[spec][handle]), order,
    };
  });
}
