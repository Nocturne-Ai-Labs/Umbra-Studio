import { generationRules } from './GenerationRules';
import { runBlood } from './BloodSession';
import { resolveVideoChoices, videoChoiceMatches, videoLoraChoices } from './VideoChoices';
import type { Ltx23OmniForgeGraph, Ltx23OmniForgeNode } from '../Ltx23OmniForgeWorkflow';
import { readComfyInputChoices } from '../../shared/umbra-ui/comfyInputChoices';

type Schema = [unknown, unknown?];
type Fields = Record<string, Schema>;
type Definition = { input?: { required?: Fields; optional?: Fields } };
type Field = {
  name: string;
  accepted: boolean;
  issue?: string;
  options?: boolean;
  listed?: boolean;
  value?: string;
  matches?: number;
  number?: boolean;
  requireInteger?: boolean;
  integer?: boolean;
  outside?: boolean;
};

const message = (error: unknown) => error instanceof Error ? error.message : String(error);

async function canonicalizeStack(node: Ltx23OmniForgeNode, choices: unknown[]) {
  const stack = JSON.parse(String(node.inputs.stack_data || '[]')) as Array<{ on: boolean; lora: string }>;
  const selected: typeof stack = [];
  const keys: string[] = [];
  // If a malformed row follows an unavailable model, the earlier failure
  // wins. Only commit this node's serialized stack when all rows succeeded.
  let problem: unknown;
  try {
    for (const entry of stack) {
      if (!entry.on || entry.lora === 'None') continue;
      keys.push(entry.lora.replace(/\\/g, '/'));
      selected.push(entry);
    }
  } catch (error) { problem = error; }
  if (selected.length) {
    const plan = await resolveVideoChoices(selected.map(entry => entry.lora), choices, true, keys);
    if (plan.issue) throw new Error(plan.issue);
    plan.indices.forEach((index, i) => { selected[i].lora = String(choices[index]); });
  }
  if (problem) throw problem;
  node.inputs.stack_data = JSON.stringify(stack);
}

// Comfy v3 descriptors have JS identity and dotted child inputs. Project
// only the selected branch and preserve declared/actual field order.
function projectSchema(node: Ltx23OmniForgeNode, definition: Definition | undefined, aliases: Map<unknown[], Field[]>) {
  const kind = node.class_type;
  if (!definition) return { kind, missing: true };
  try {
    const required = { ...definition.input?.required };
    const optional = { ...definition.input?.optional };
    for (const [name, schema] of Object.entries({ ...required, ...optional })) {
      if (schema[0] !== 'COMFY_DYNAMICCOMBO_V3') continue;
      const options = (schema[1] as { options?: Array<{ key: string; inputs?: Definition['input'] }> })?.options || [];
      const selected = options.find(option => option.key === node.inputs[name]);
      if (!selected) return { kind, dynamic: true, selector: name };
      for (const [key, input] of Object.entries(selected.inputs?.required || {})) required[name + '.' + key] = input;
      for (const [key, input] of Object.entries(selected.inputs?.optional || {})) optional[name + '.' + key] = input;
    }
    const fields = Object.entries(node.inputs).map(([name, value]): Field => {
      const schema = required[name] || optional[name];
      const field: Field = { name, accepted: !!schema };
      if (!schema) return field;
      try {
        const choices = readComfyInputChoices(schema);
        if (choices && !Array.isArray(value)) {
          field.options = true;
          field.listed = choices.includes(value);
          if (!field.listed) {
            field.value = String(value);
            if (typeof value === 'string') {
              let rows = aliases.get(choices);
              if (!rows) { rows = []; aliases.set(choices, rows); }
              rows.push(field);
            }
          }
        }
        if (typeof value === 'number') {
          const limits = schema[1] as { min?: number; max?: number } | undefined;
          field.number = true;
          field.requireInteger = schema[0] === 'INT';
          field.integer = Number.isInteger(value);
          field.outside = !generationRules().officialInputRange(value,
            typeof limits?.min === 'number' ? limits.min : NaN, typeof limits?.max === 'number' ? limits.max : NaN);
        }
      } catch (error) { field.issue = message(error); }
      return field;
    });
    const names = Object.keys(required);
    return { kind, fields, required: names, inherited: names.filter(key => !Object.hasOwn(node.inputs, key) && key in node.inputs) };
  } catch (error) { return { kind, issue: message(error) }; }
}

export async function assertLtx23OmniForgeRuntime(graph: Ltx23OmniForgeGraph, objectInfo: Record<string, unknown>): Promise<void> {
  const nodes = Object.values(graph);
  const choices = videoLoraChoices(objectInfo) || [];
  for (const node of nodes) {
    if (node.class_type === 'DaSiWa_LTX2LoraLoader') await canonicalizeStack(node, choices);
  }
  const aliases = new Map<unknown[], Field[]>();
  const schemas = nodes.map(node => projectSchema(node, objectInfo[node.class_type] as Definition | undefined, aliases));
  const replacements = new Map<Field, string>();
  for (const [catalog, rows] of aliases) {
    const { matches } = videoChoiceMatches(catalog, rows.map(field => field.value!));
    rows.forEach((field, index) => {
      const candidate = matches[index];
      field.matches = candidate.folded;
      if (candidate.folded === 1) replacements.set(field, catalog[candidate.foldedIndex] as string);
    });
  }
  const plan = await runBlood<{ issue: string; edits: { node: number; field: number }[] }>('video-workflow', { action: 'runtime', schemas });
  for (const edit of plan.edits) {
    const field = schemas[edit.node].fields![edit.field];
    nodes[edit.node].inputs[field.name] = replacements.get(field)!;
  }
  if (plan.issue) throw new Error(plan.issue);
}
