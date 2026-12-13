// Sakina site worker: serve the static page, proxy the APK from the GitHub
// release asset so the download is one hop, resumable and free of expiring
// signed URLs, and count download starts in a KV namespace.
const APK = 'https://github.com/sakinaquran/sakina-releases/releases/latest/download/sakina-latest.apk';
const COUNT_KEY = 'apk_downloads';

// One increment per download start: a request with no Range header, or one
// that asks for the first byte. A resumed download asks for a later range and
// is not counted again.
function isDownloadStart(request, range) {
  if (request.method !== 'GET') return false;
  if (!range) return true;
  return /^\s*bytes\s*=\s*0\s*-/.test(range);
}

async function bump(env) {
  const current = parseInt((await env.DOWNLOADS.get(COUNT_KEY)) || '0', 10);
  const next = (Number.isFinite(current) ? current : 0) + 1;
  await env.DOWNLOADS.put(COUNT_KEY, String(next));
  return next;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/sakina-downloads.json') {
      const count = parseInt((await env.DOWNLOADS.get(COUNT_KEY)) || '0', 10) || 0;
      return new Response(JSON.stringify({ downloads: count }), {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (url.pathname === '/sakina-latest.apk') {
      const range = request.headers.get('Range');
      if (isDownloadStart(request, range) && ctx) {
        ctx.waitUntil(bump(env).catch(() => {}));
      }
      const upstream = await fetch(APK, {
        headers: range ? { Range: range } : {},
        redirect: 'follow',
        cf: { cacheEverything: true, cacheTtl: 3600 },
      });
      const h = new Headers(upstream.headers);
      h.set('Content-Disposition', 'attachment; filename=sakina-latest.apk');
      h.set('Accept-Ranges', 'bytes');
      h.delete('Content-Encoding');
      h.delete('Set-Cookie');
      return new Response(upstream.body, { status: upstream.status, headers: h });
    }

    const res = await env.ASSETS.fetch(request);
    const type = res.headers.get('content-type') || '';
    if (!type.includes('text/html')) return res;

    const body = (await res.text()).split(APK).join('/sakina-latest.apk');
    const headers = new Headers(res.headers);
    headers.delete('content-length');
    headers.delete('etag');
    return new Response(body, { status: res.status, headers });
  },
};
