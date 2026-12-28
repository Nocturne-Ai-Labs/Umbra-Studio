import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Directive, requirementLines, localInput, requirementBudget } from '../updater/ManagedInspection';

export type LocalRequirement = { text: string; constraint: boolean };
export type LocalRequirements = { fingerprint: string; declarations: LocalRequirement[] };
type Snapshot = LocalRequirements & { content: string };
type Request = { path: string; operation: 'resolve' | 'stat' | 'read' };
type Info = { size: number; isFile(): boolean };
type Walk<T> = Generator<Request, T, string | Info>;

// Setup needs a synchronous receipt while the inspector must not block on
// each included file. Both drivers consume this same ordered traversal.
// The exact input text and declarations belong to a single observation.
function* inspect(path: string, constraints: string[]): Walk<Snapshot> {
  const files: { path: string; constraint: boolean; content: string }[] = [];
  const declarations: LocalRequirement[] = [];
  const active = new Set<string>();
  let bytes = 0, lines = 0;
  function* visit(value: string, parent: string, constraint: boolean): Walk<void> {
    if (localInput(value)) {
      value = fileURLToPath(value);
      // A decoded file URL can itself name a remote share on Windows.
      localInput(value);
    }
    const path = (yield { operation: 'resolve', path: resolve(parent, value) }) as string;
    const key = JSON.stringify([path, constraint]);
    if (active.has(key)) requirementBudget(files.length, bytes, lines, true, true);
    const info = (yield { operation: 'stat', path }) as Info;
    requirementBudget(files.length, info.size, lines, info.isFile());
    const content = (yield { operation: 'read', path }) as string;
    bytes += Buffer.byteLength(content);
    requirementBudget(-1, bytes, lines);
    files.push({ path, constraint, content });
    active.add(key);
    for (const { kind, text } of requirementLines(content)) {
      if (++lines > 10000) requirementBudget(-1, bytes, lines);
      if (kind === Directive.Ignore) continue;
      if (kind === Directive.Package) {
        declarations.push({ text, constraint });
        continue;
      }
      if (kind < Directive.Include || kind > Directive.LongConstraint) {
        throw new Error(`Unsupported requirement directive: ${text.slice(0, 160)}. Review this input instead of repeating installation.`);
      }
      yield* visit(text, dirname(path), kind === Directive.Constraint || kind === Directive.LongConstraint);
    }
    active.delete(key);
  }
  yield* visit(path, dirname(resolve(path)), false);
  for (const constraint of constraints) yield* visit(constraint, process.cwd(), true);
  return { fingerprint: createHash('sha256').update(JSON.stringify(files)).digest('hex'), declarations, content: files[0].content };
}

export function inspectLocalRequirements(path: string, constraints: string[] = []): LocalRequirements {
  const walk = inspect(path, constraints);
  let step = walk.next();
  while (step.done === false) {
    const { operation, path } = step.value;
    step = walk.next(operation === 'resolve' ? realpathSync(path) : operation === 'stat' ? statSync(path) : readFileSync(path, 'utf8'));
  }
  const { fingerprint, declarations } = step.value;
  return { fingerprint, declarations };
}

export async function inspectLocalRequirementsAsync(path: string, constraints: string[] = []): Promise<Snapshot> {
  const walk = inspect(path, constraints);
  let step = walk.next();
  while (step.done === false) {
    const { operation, path } = step.value;
    step = walk.next(await (operation === 'resolve' ? realpath(path) : operation === 'stat' ? stat(path) : readFile(path, 'utf8')));
  }
  return step.value;
}
