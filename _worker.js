// Sakina site worker: serve the static page, and proxy the APK from the
// GitHub release asset so the download is one hop, resumable, and has no
// expiring signed URL in the chain.
const APK = 'https://github.com/sakinaquran/sakina-releases/releases/latest/download/sakina-latest.apk';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/sakina-latest.apk') {
      const range = request.headers.get('Range');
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