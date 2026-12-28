import * as fs from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { RequestBodyTooLargeError } from './BoundedRequestBody';
import { withDatasetConceptLocks } from './DatasetConceptLock';
import { saveDatasetImportedImage } from './DatasetImageStore';
import type { createLocalDatasetImport } from './DatasetLocalImport';
import { DatasetUploadTooLargeError, parseDatasetUploadFormData } from './DatasetUpload';
import {
  CommitCheck, IntakeCheck, currentConcept, intakeCommit, intakeIssue, intakeResult, intakeSources, intakeStatus,
} from './native/DatasetIntake';
import { runtimeSegment } from './native/RuntimePaths';

type Host = {
  json(data: unknown, status?: number): Response;
  readJsonObject(req: Request, allowEmpty: boolean, limit: number): Promise<Record<string, unknown> | null>;
  resolveDatasetConceptPathSafe(dataset: string, concept: string): Promise<string | null>;
  resolveDatasetImportSourcePath(path: string): string | null;
  resolveAllowedGalleryPath(path: string, roots: string[]): Promise<string | null>;
  detectDatasetImportImage(bytes: Buffer): Promise<{ extension: string }>;
  validationError(error: unknown): boolean;
  copyLocalImageIntoDatasetConcept: ReturnType<typeof createLocalDatasetImport>;
};

type Outcome = { sourcePath: string; success: boolean; filename?: string; copiedSidecars?: string[]; error?: string };

export function createDatasetIntake(host: Host) {
  const issue = (problem: { error: string; status: number }) => host.json({ error: problem.error }, problem.status);
  async function target(dataset: string, concept: string, file?: File) {
    const path = await host.resolveDatasetConceptPathSafe(dataset, concept);
    const stat = path ? await fs.lstat(path, { bigint: true }).catch(() => null) : null;
    const invalid = intakeIssue(IntakeCheck.Folder, +!!path | (+!!stat?.isDirectory() << 1) | (+!!file << 2), 0, file?.size);
    if (invalid) return issue(invalid);
    return { path: path!, stat: stat! };
  }

  async function upload(req: Request) {
    try {
      const form = await parseDatasetUploadFormData(req, 257 * 1024 * 1024);
      const dataset = runtimeSegment(form.get('dataset'));
      const concept = runtimeSegment(form.get('concept'));
      const file = form.get('image') as File;
      const invalid = intakeIssue(IntakeCheck.Upload, +!!dataset | (+!!concept << 1) | (+(file instanceof File) << 2));
      if (invalid) return issue(invalid);
      const folder = await target(dataset, concept, file);
      if (folder instanceof Response) return folder;
      req.signal.throwIfAborted();
      const bytes = Buffer.from(await file.arrayBuffer());
      req.signal.throwIfAborted();
      const { extension } = await host.detectDatasetImportImage(bytes);
      const original = runtimeSegment(basename(file.name || 'image')) || 'image';
      const base = runtimeSegment(basename(original, extname(original))) || 'image';
      return await withDatasetConceptLocks([folder.path], async () => {
        const valid = await currentConcept(folder.path, folder.stat);
        const stale = intakeIssue(IntakeCheck.Folder, 1 | (+valid << 1));
        if (stale) return issue(stale);
        req.signal.throwIfAborted();
        const filename = await saveDatasetImportedImage(folder.path, base, extension, bytes, undefined, {
          directory: folder.stat, signal: req.signal,
        });
        return host.json({ success: true, filename });
      });
    } catch (error: any) {
      const status = intakeStatus(req.signal.aborted, error instanceof DatasetUploadTooLargeError, host.validationError(error));
      return status === 499 ? new Response(null, { status }) : host.json({ error: error.message }, status);
    }
  }

  async function batch(req: Request, allowedRoots: () => string[] | undefined) {
    try {
      const body = await host.readJsonObject(req, false, 1024 * 1024);
      const sources = intakeSources(body?.sourcePaths);
      const present = +!!body | (+!!(body?.dataset && body.concept) << 1);
      const missing = intakeIssue(IntakeCheck.Batch, present | 4, sources.length);
      if (missing) return issue(missing);
      const dataset = runtimeSegment(body?.dataset);
      const concept = runtimeSegment(body?.concept);
      const invalid = intakeIssue(IntakeCheck.Batch, present | (+!!(dataset && concept) << 2), sources.length);
      if (invalid) return issue(invalid);
      const folder = await target(dataset, concept);
      if (folder instanceof Response) return folder;
      const roots = allowedRoots();
      const results: Outcome[] = [];
      let summary = intakeResult(0, false);
      req.signal.throwIfAborted();
      await withDatasetConceptLocks([folder.path], async () => {
        intakeCommit(CommitCheck.Folder, +await currentConcept(folder.path, folder.stat));
        for (const { sourcePath, valid } of sources) {
          req.signal.throwIfAborted();
          try {
            const path = valid ? host.resolveDatasetImportSourcePath(sourcePath) : null;
            const authorized = path && roots ? await host.resolveAllowedGalleryPath(path, roots) : path;
            const denied = intakeIssue(IntakeCheck.Source, +!!path | (+!!authorized << 1));
            if (denied) throw new Error(denied.error);
            const { filename, copiedSidecars } = await host.copyLocalImageIntoDatasetConcept(
              authorized!, folder.path, roots, folder.stat, req.signal,
            );
            results.push({ sourcePath, success: true, filename, copiedSidecars });
          } catch (error: any) {
            if (req.signal.aborted) throw error;
            results.push({ sourcePath, success: false, error: error?.message || 'Import failed' });
          }
          summary = intakeResult(summary.imported, results[results.length - 1].success);
        }
      });
      const { status, imported } = summary;
      return host.json({
        success: status === 200, dataset, concept, total: results.length,
        imported, failed: results.length - imported, results,
      }, status);
    } catch (error: any) {
      const status = intakeStatus(req.signal.aborted, error instanceof RequestBodyTooLargeError, false);
      return status === 499 ? new Response(null, { status }) : host.json({ error: error.message }, status);
    }
  }
  return { batch, upload };
}
