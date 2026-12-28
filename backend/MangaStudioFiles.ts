import { basename, join, resolve } from 'node:path';
import { readRequestJson, RequestBodyTooLargeError } from './BoundedRequestBody';
import { parseMangaProject } from '../frontend/src/features/manga/mangaModel';
import { parseMangaImageProvenance } from '../frontend/src/features/manga/mangaImageProvenance';
import { replacePngMetadata } from './PngTextMetadata';
import { CoreError } from './native/CoreError';
import { listMangaFonts, listMangaProjects, readMangaFont, readMangaProject, writeMangaProject, writeMangaTransfer } from './native/Manga';

const MAX_PROJECT = 100_000_000;
const PROJECT_SUFFIX = '.umbra-manga.json';
const FONT_TYPES: Record<string, string> = { '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2' };
class MangaFileError extends Error { constructor(message: string, readonly status = 400) { super(message); } }
function filename(value: string) {
  if (!value || value.length > 120 || basename(value) !== value || /[<>:"/\\|?*\x00-\x1f]/.test(value) || /[. ]$/.test(value) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value)) throw new MangaFileError('Invalid Manga file name.');
  return value;
}

export class MangaStudioFiles {
  private readonly userRoot: string;
  private readonly fontRoot: string;
  private readonly projectRoot: string;
  private gates = new Map<string, Promise<void>>();
  constructor(userRoot: string) { this.userRoot = resolve(userRoot); this.fontRoot = join(this.userRoot, 'Fonts'); this.projectRoot = join(this.userRoot, 'MangaStudio', 'Projects'); }

  private async locked<T>(name: string, action: () => Promise<T>): Promise<T> {
    // Windows filenames are case-insensitive; aliases must share one revision gate.
    const key = process.platform === 'win32' ? name.toLowerCase() : name;
    const next = (this.gates.get(key) || Promise.resolve()).catch(() => undefined).then(action);
    const done = next.then(() => undefined, () => undefined); this.gates.set(key, done);
    try { return await next; } finally { if (this.gates.get(key) === done) this.gates.delete(key); }
  }
  async fonts() {
    return listMangaFonts(this.fontRoot);
  }
  async projects() {
    const projects = [], issues: string[] = [];
    for (const name of await listMangaProjects(this.projectRoot)) {
      try {
        const result = await this.get(name);
        projects.push({ filename: name, id: result.project.id, name: result.project.name, pages: result.project.pages.length, etag: result.etag });
      } catch (error) { issues.push(`${name}: ${error instanceof Error ? error.message : 'Project unreadable.'}`); }
    }
    return { projects, issues, folder: 'User/MangaStudio/Projects' };
  }
  async get(name: string) {
    if (!name.endsWith(PROJECT_SUFFIX)) throw new MangaFileError('Use a .umbra-manga.json project file.');
    const { project, etag } = await readMangaProject(this.projectRoot, filename(name));
    return { project: parseMangaProject(project), filename: name, etag };
  }
  async save(name: string, raw: unknown, expected: string | null) {
    filename(name);
    if (!name.endsWith(PROJECT_SUFFIX)) throw new MangaFileError('Use a .umbra-manga.json project file.');
    return this.locked(name, async () => {
      const project = parseMangaProject(raw), data = JSON.stringify(project);
      if (Buffer.byteLength(data) > MAX_PROJECT) throw new MangaFileError('Manga projects support up to 100 MB.', 413);
      const { etag } = await writeMangaProject(this.projectRoot, name, expected, data);
      return { project, filename: name, etag };
    });
  }
  async handle(req: Request): Promise<Response | null> {
    const url = new URL(req.url), route = url.pathname;
    if (!route.startsWith('/api/manga/')) return null;
    try {
      if (route === '/api/manga/images/stage' && req.method === 'POST') {
        const body = await readRequestJson(req, 32_100_000);
        return Response.json(await this.stageImage(body.imageUrl, body.provenance));
      }
      if (route === '/api/manga/fonts' && req.method === 'GET') return Response.json(await this.fonts());
      if (route.startsWith('/api/manga/fonts/') && req.method === 'GET') {
        const hash = route.slice('/api/manga/fonts/'.length); if (!/^[a-f0-9]{64}$/.test(hash)) throw new MangaFileError('Invalid font identifier.');
        const { ext, bytes } = await readMangaFont(this.fontRoot, hash);
        return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': FONT_TYPES[ext], 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=3600' } });
      }
      if (route === '/api/manga/projects' && req.method === 'GET') return Response.json(await this.projects());
      if (route.startsWith('/api/manga/projects/')) {
        const name = decodeURIComponent(route.slice('/api/manga/projects/'.length));
        if (req.method === 'GET') return Response.json(await this.get(name));
        if (req.method === 'PUT') {
          const body = await readRequestJson(req, MAX_PROJECT + 2048);
          if (body.expected !== null && (typeof body.expected !== 'string' || !/^[a-f0-9]{64}$/.test(body.expected))) throw new MangaFileError('A valid saved-project revision is required.');
          return Response.json(await this.save(name, body.project, body.expected));
        }
      }
      return Response.json({ error: 'Unsupported Manga file operation.' }, { status: 405 });
    } catch (error) { return Response.json({ error: error instanceof Error ? error.message : 'Manga file operation failed.' }, { status: error instanceof MangaFileError || error instanceof CoreError ? error.status : error instanceof RequestBodyTooLargeError ? 413 : 400 }); }
  }

  async stageImage(imageUrl: unknown, rawProvenance?: unknown) {
    if (typeof imageUrl !== 'string' || imageUrl.length > 30_000_000) throw new MangaFileError('Use an embedded Manga image up to 20 MB.', 413);
    const match = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(imageUrl);
    if (!match) throw new MangaFileError('Only embedded PNG, JPEG, WebP and GIF images can be sent to editing tools.');
    let bytes: Buffer = Buffer.from(match[2], 'base64');
    if (bytes.length > 20_000_000 || bytes.toString('base64') !== match[2]) throw new MangaFileError('Invalid or oversized Manga image.');
    const { default: sharp } = await import('sharp');
    const info = await sharp(bytes, { limitInputPixels: 40_000_000 }).metadata();
    if (info.format !== match[1] || !info.width || !info.height || info.width * info.height > 40_000_000) throw new MangaFileError('Invalid Manga image data.');
    // Image editors consume still images; stage the GIF's first frame as PNG.
    const format = match[1] === 'gif' ? 'png' : match[1];
    if (match[1] === 'gif') {
      bytes = await sharp(bytes, { limitInputPixels: 40_000_000 }).png().toBuffer();
      if (bytes.length > 20_000_000) throw new MangaFileError('The GIF first frame exceeds the 20 MB editing limit.', 413);
    }
    if (rawProvenance !== undefined && format === 'png') {
      const metadata = JSON.parse(parseMangaImageProvenance(rawProvenance).metadataJson);
      const fields = new Map<string,string>();
      for (const key of ['workflow','prompt','umbra_api_workflow','umbra_power_prompter','umbra_inpaint','umbra_metadata','positive_prompt','negative_prompt','parameters']) {
        if (metadata[key] !== undefined && metadata[key] !== null) fields.set(key,typeof metadata[key] === 'string' ? metadata[key] : JSON.stringify(metadata[key]));
      }
      bytes = replacePngMetadata(bytes, fields);
    }
    const root = join(this.userRoot, 'MangaStudio', 'Transfers');
    const { name } = await writeMangaTransfer(root, format === 'jpeg' ? 'jpg' : format, bytes);
    const path = join(root,name).replace(/\\/g,'/');
    return {path,imageUrl:`/api/fs/image?${new URLSearchParams({path})}`};
  }
}
