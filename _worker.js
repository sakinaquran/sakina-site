// Sakina site worker: serve the static page, proxy the APK from the GitHub
// release asset so the download is one hop, resumable and free of expiring
// signed URLs, and keep two anonymous counters in KV - APK downloads and
// app installs. The counters are readable only with the secret in
// env.COUNT_TOKEN; without it the endpoints answer 404.
const APK = 'https://github.com/sakinaquran/sakina-releases/releases/latest/download/sakina-latest.apk';
const DOWNLOAD_KEY = 'apk_downloads';
const INSTALL_KEY = 'apk_installs';

// One increment per download start: a request with no Range header, or one
// that asks for the first byte. A resumed download asks for a later range and
// is not counted again.
function isDownloadStart(request, range) {
  if (request.method !== 'GET') return false;
  if (!range) return true;
  return /^\s*bytes\s*=\s*0\s*-/.test(range);
}

async function bump(env, key) {
  const current = parseInt((await env.DOWNLOADS.get(key)) || '0', 10);
  const next = (Number.isFinite(current) ? current : 0) + 1;
  await env.DOWNLOADS.put(key, String(next));
  return next;
}

function authorised(request, env) {
  const token = env.COUNT_TOKEN;
  if (!token) return false;
  const given =
    request.headers.get('x-count-key') ||
    new URL(request.url).searchParams.get('key') ||
    '';
  if (given.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < token.length; i++) {
    diff |= given.charCodeAt(i) ^ token.charCodeAt(i);
  }
  return diff === 0;
}

function notFound() {
  return new Response('Not found', {
    status: 404,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

function json(body) {
  return new Response(JSON.stringify(body), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // The app's one anonymous count per install. The request carries nothing
    // about the device or the person, and nothing about it is stored: no IP,
    // no user agent, no time. Only the number moves.
    if (url.pathname === '/sakina-installs') {
      if (request.method !== 'POST') return notFound();
      if (ctx) ctx.waitUntil(bump(env, INSTALL_KEY).catch(() => {}));
      return new Response(null, { status: 204 });
    }

    if (
      url.pathname === '/sakina-installs.json' ||
      url.pathname === '/sakina-downloads.json'
    ) {
      if (!authorised(request, env)) return notFound();
      const installs = url.pathname === '/sakina-installs.json';
      const key = installs ? INSTALL_KEY : DOWNLOAD_KEY;
      const count =
        parseInt((await env.DOWNLOADS.get(key)) || '0', 10) || 0;
      return json(installs ? { installs: count } : { downloads: count });
    }

    if (url.pathname === '/sakina-latest.apk') {
      const range = request.headers.get('Range');
      if (isDownloadStart(request, range) && ctx) {
        ctx.waitUntil(bump(env, DOWNLOAD_KEY).catch(() => {}));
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
      return new Response(upstream.body, {
        status: upstream.status,
        headers: h,
      });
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
