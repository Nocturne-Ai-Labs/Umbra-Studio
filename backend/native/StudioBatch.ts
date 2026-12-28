import { bloodStatus, CoreError } from './CoreError';
import { generationRules } from './GenerationRules';

type Command = { action: string; key: string; value: string; api?: boolean } | { action: string; data: string };
type Outcome = { value: unknown } | { code: string; error: string };
type Pending = { command: Command } & PromiseWithResolvers<unknown>;
type Sender = (commands: Command[], bulk: boolean, deadline: number) => Promise<Outcome[]>;

// Only the action ID and UTF-16 lengths enter the envelope planner.
// The native database worker independently validates the submitted commands.
const actions = [
  '', 'set-config', 'config', 'adjustment', 'ignore-legacy', 'order', 'folders',
  'presets', 'image-tags-batch', 'search-names', 'search-images', 'tag-groups',
  'search', 'metadata-search', 'reorder', 'reorder-selection', 'remove',
] as const;
const operations = new Map<string, number>(actions.map((action, i) => [action, i]));

export function studioBatch(kind: 'editor' | 'gallery', write: boolean, send: Sender) {
  const editor = kind === 'editor';
  const invalid = editor ? 'Invalid Editor storage response.' : 'Invalid Gallery response.';
  const pending = new Set<Promise<void>>();
  let collecting: Pending[] | undefined;

  async function submit(items: Pending[], bulk: boolean, deadline: number): Promise<void> {
    if (items === collecting) collecting = undefined;
    let rows: Outcome[];
    try {
      rows = await send(items.map(item => item.command), bulk, deadline);
      if (!Array.isArray(rows) || rows.length !== items.length ||
          !rows.every(row => row && typeof row === 'object' && ('value' in row || 'error' in row))) {
        throw new CoreError(invalid);
      }
    } catch (error) {
      const split = error instanceof CoreError
        ? generationRules().studioPartition(+write, error.status, items.length) : 0;
      if (split) {
        // Only a read rejected for size can reach this branch. The original
        // transaction rolled back. Each half gets a fresh read snapshot.
        await submit(items.slice(0, split), true, deadline);
        await submit(items.slice(split), true, deadline);
      } else {
        for (const item of items) item.reject(error);
      }
      return;
    }
    for (const [i, row] of rows.entries()) {
      if ('error' in row) items[i].reject(new CoreError(row.error, bloodStatus(row.code)));
      else items[i].resolve(row.value);
    }
  }

  function request<T>(command: Command): Promise<T> {
    const units = 'key' in command ? command.key.length + command.value.length : command.data.length;
    const plan = generationRules().studioEnvelope(+editor, +write, operations.get(command.action) ?? 0,
      units, collecting?.length ?? 0);
    if (!collecting || plan & 1) {
      const group: Pending[] = [];
      collecting = group;
      const deadline = performance.now() + 5000;
      const task = Promise.resolve().then(() => submit(group, !!(plan & 4), deadline));
      pending.add(task);
      void task.then(() => pending.delete(task));
    }
    // Config, adjustment and legacy flags are immutable scalars. Never
    // share an array or object between callers, or retain a value past a turn.
    if (plan & 8 && 'key' in command && !command.api) {
      const same = collecting.find(({ command: old }) =>
        'key' in old && !old.api && old.action === command.action && old.key === command.key && old.value === command.value);
      if (same) return same.promise as Promise<T>;
    }
    const row = Promise.withResolvers<unknown>();
    collecting.push({ ...row, command });
    if (plan & 2) collecting = undefined;
    return row.promise as Promise<T>;
  }

  return { request, async drain() { while (pending.size) await Promise.all(pending); } };
}
