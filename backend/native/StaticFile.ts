import { runBlood } from './BloodSession';

interface StaticReply {
  status: number;
  file: string;
  extension: string;
  cache: string;
  encoding: '' | 'gzip' | 'br';
}

// Keep file delivery on Bun's streaming path. All file selection and
// compression probes run on a dedicated lane outside the request loop.
export async function serveStaticFile(root: string, path: string, route: 'asset' | 'gallery' | 'index',
  types: Readonly<Record<string, string>>, accept = '') {
  const file = await runBlood<StaticReply>('static-file', { root, path, route, accept });
  const headers = new Headers();
  if (route === 'asset') headers.set('Vary', 'Accept-Encoding');
  if (file.status !== 200) {
    return new Response(file.status === 406 ? 'Not acceptable' : 'Not found', { status: file.status, headers });
  }
  headers.set('Content-Type', types['.' + file.extension] || 'application/octet-stream');
  headers.set('Cache-Control', file.cache);
  if (file.encoding) headers.set('Content-Encoding', file.encoding);
  return new Response(Bun.file(file.file), { headers });
}
