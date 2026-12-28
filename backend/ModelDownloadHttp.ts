import { modelIntakePath } from './native/ModelIntake';
import { generationRules } from './native/GenerationRules';

export function isCivitaiModelDownloadUrl(value: string): boolean {
  let url: URL;
  try { url = new URL(value); }
  catch { return false; }
  return modelIntakePath(url);
}

const scheme = (url: URL) => url.protocol === 'https:' ? 2 : url.protocol === 'http:' ? 1 : 0;
const trusted = (url: URL) => url.origin === 'https://civitai.com';

export async function fetchModelDownload(urlValue: string, token = '', signal?: AbortSignal): Promise<Response> {
  const rules = generationRules();
  let url = new URL(urlValue);
  const authenticatedOrigin = +trusted(url);
  for (let redirects = 0; ; redirects++) {
    const send = rules.downloadHttp(0, scheme(url), authenticatedOrigin, +trusted(url), +!!(url.username || url.password), redirects, 0, 0);
    if (send === -2) throw new Error('Too many download redirects');
    if (send < 0) throw new Error('Unsupported download URL');
    signal?.throwIfAborted();
    const headers = new Headers({ 'User-Agent': 'UmbraStudio', 'Accept-Encoding': 'identity' });
    if (send === 2 && token.trim()) headers.set('Authorization', `Bearer ${token.trim()}`);
    const response = await fetch(url, { headers, signal, redirect: 'manual' });
    const location = response.headers.get('location');
    const action = rules.downloadHttp(1, 0, 0, 0, 0, 0, response.status, +!!location);
    if (!action) return response;
    await response.body?.cancel();
    if (action < 0) throw new Error('Download redirect is missing its destination');
    const next = new URL(location!, url);
    if (rules.downloadHttp(2, scheme(next), scheme(url), 0, 0, 0, 0, 0) < 0) throw new Error('Insecure download redirect');
    url = next;
  }
}
