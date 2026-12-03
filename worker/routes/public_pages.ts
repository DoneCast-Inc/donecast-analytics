// DoneCast runs this server for two jobs only: counting downloads (the /e/
// redirect, handled before computeResponse, and the /media/ proxy) and
// answering DoneCast's own stats questions on /api/1/ with our token.
//
// OP3's public website (home, API docs, API keys, setup, costs, status, show
// pages, info.json, ...) is switched off. The docs and keys pages printed a
// working token into the page, and every page told strangers what runs here
// and where its code lives. Any GET/HEAD that is not the API is a plain 404;
// robots.txt asks crawlers to stay out.
//
// Call this AFTER the RSS and /media/ proxies and BEFORE any page route.
export function computeBlockedPublicPageResponse(method: string, pathname: string): Response | undefined {
    if (method !== 'GET' && method !== 'HEAD') return undefined;
    if (pathname.startsWith('/api/1/')) return undefined;
    if (pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}
