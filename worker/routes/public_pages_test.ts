import { assertEquals } from '../tests/deps.ts';
import { computeBlockedPublicPageResponse } from './public_pages.ts';

Deno.test({
    name: 'public pages are 404, the API and non-GET requests pass through',
    fn: async () => {
        for (const path of ['/', '/api/docs', '/api/docs/swagger.json', '/api/keys', '/api', '/setup', '/costs', '/info.json', '/status', '/releases', '/terms', '/privacy', '/demo', '/download-calculation', '/show/0123456789abcdef0123456789abcdef', '/sitemap.xml', '/favicon.svg']) {
            for (const method of ['GET', 'HEAD']) {
                const res = computeBlockedPublicPageResponse(method, path);
                assertEquals(res?.status, 404, `${method} ${path}`);
                const body = await res?.text();
                assertEquals(body?.includes('token'), false, path);
            }
        }
        // the API keeps answering (it needs our token)
        assertEquals(computeBlockedPublicPageResponse('GET', '/api/1/hits'), undefined);
        assertEquals(computeBlockedPublicPageResponse('GET', '/api/1/shows/0123456789abcdef0123456789abcdef'), undefined);
        assertEquals(computeBlockedPublicPageResponse('POST', '/api/1/admin/data'), undefined);
        assertEquals(computeBlockedPublicPageResponse('OPTIONS', '/api/1/hits'), undefined);
        // robots asks everyone to stay out
        const robots = computeBlockedPublicPageResponse('GET', '/robots.txt');
        assertEquals(robots?.status, 200);
        assertEquals(await robots?.text(), 'User-agent: *\nDisallow: /\n');
    }
});
