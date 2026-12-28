import { originalMossPrompt } from '../shared/umbra-ui/originalMossPrompt';
/**
 * Media adapters for the native metadata parser.
 * Extracts AI generation metadata from PNG and JPEG images
 * Supports: A1111, ComfyUI, Umbra Studio
 */

import { extname, resolve } from 'path';
import { probeVideoMetadata } from './VideoMetadataProbe';
import { metadataSidecarPath } from './metadataFileRevision';
import { videoCommentFields, videoMetadataExtension, videoProbeFields } from './native/MediaWorkers';
import { runBlood } from './native/BloodSession';

export interface ImageMetadata {
  positive_prompt?: string;
  original_positive_prompt?: string;
  negative_prompt?: string;
  model?: string;
  seed?: number;
  steps?: number;
  sampler?: string;
  scheduler?: string;
  cfg?: number;
  width?: number;
  height?: number;
  prompt?: any;
  workflow?: any;
  umbra_api_workflow?: any;
  umbra_power_prompter?: Record<string, unknown>;
  umbra_inpaint?: Record<string, unknown>;
  umbra_metadata?: Record<string, unknown>;
  source_file?: string;
  sourceFile?: string;
  format?: 'comfyui' | 'a1111' | 'cozyui' | 'unknown';
}

interface MetadataReadOptions {
  throwOnReadError?: boolean;
}

export class MetadataParser {
  static async parse(filePath: string, options: MetadataReadOptions = {}): Promise<ImageMetadata> {
    const extension = extname(filePath).toLowerCase();
    const video = videoMetadataExtension(extension);
    let result: ImageMetadata = {};
    try {
      // Resolve paths against the caller's working directory. The Blood
      // worker selects the sidecar or embedded record in one request.
      const path = resolve(filePath);
      const sidecar = metadataSidecarPath(path) ?? '';
      result = await this.nativeMetadata({ path: video ? '' : path, extension, sidecar, strict: options.throwOnReadError === true });
    } catch (error) {
      if (options.throwOnReadError) throw error;
    }
    if (!video) return result;

    // Probe the first video stream for source sizing and read generation metadata.
    try {
      const probe = await probeVideoMetadata(filePath);
      const raw = probe?.toString('utf8').trim();
      if (!raw) return result;
      const { chunks, comment, dimensions } = videoProbeFields(raw);
      const taggedMetadata = await this.processChunks(chunks);
      if (taggedMetadata.format === 'unknown') delete taggedMetadata.format;
      // The encoded stream owns dimensions, even for an older sidecar or comment.
      return { ...result, ...(comment ? await this.parseVideoComment(comment) : {}), ...taggedMetadata, ...dimensions };
    } catch (error) {
      if (options.throwOnReadError) throw error;
      return result;
    }
  }

  private static async parseVideoComment(comment: string): Promise<ImageMetadata> {
    const chunks: Record<string, string> = {};

    // Preferred path: structured JSON comment emitted by ffmpeg metadata.
    try {
      const parsed = JSON.parse(comment);
      if (parsed && typeof parsed === 'object') {
        for (const [key, value] of Object.entries(parsed as any)) {
          if (value === undefined || value === null) continue;
          chunks[key] = typeof value === 'string' ? value : JSON.stringify(value);
        }
        return this.processChunks(chunks);
      }
    } catch {
      // Fallback below.
    }

    // The bounded WASM scanner can recover literal captions even if
    // the parameter fragment is damaged or the metadata worker is down.
    const recovered: ImageMetadata = {};
    try {
      const fields = videoCommentFields(comment);
      if (fields.positive_prompt) recovered.positive_prompt = fields.positive_prompt;
      if (fields.negative_prompt) recovered.negative_prompt = fields.negative_prompt;
      if (fields.parameters) {
        return await runBlood<ImageMetadata>('metadata', { chunks: fields, recover: true }, { lane: 'metadata' });
      }
    } catch {
      // Preserve any captions already recovered.
    }
    if (recovered.positive_prompt || recovered.negative_prompt) recovered.format = 'a1111';
    return recovered;
  }

  private static async processChunks(chunks: Record<string, string>): Promise<ImageMetadata> {
    return Object.keys(chunks).length ? this.nativeMetadata({ chunks }) : {};
  }

  private static async nativeMetadata(input: object): Promise<ImageMetadata> {
    const meta = await runBlood<ImageMetadata>('metadata', input, { lane: 'metadata' });
    // Delay aliases until the reply reaches the host. A saved graph can be
    // several MiB, and the original object identity matters to callers.
    if (meta.workflow === undefined && meta.prompt !== undefined) meta.workflow = meta.prompt;
    if (!meta.workflow && meta.umbra_api_workflow !== undefined) meta.workflow = meta.umbra_api_workflow;
    const original = originalMossPrompt(meta);
    if (original !== undefined) meta.original_positive_prompt = original;
    return meta;
  }
}
