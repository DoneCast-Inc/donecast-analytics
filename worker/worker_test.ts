import { assertEquals } from './tests/deps.ts';
import worker from './worker.ts';
import { WorkerEnv } from './worker_env.ts';
import { ModuleWorkerContext } from './deps.ts';

// looks trivial, but this ensures any worker dep issue surfaces as a test failure

Deno.test({
    name: 'worker',
    fn: () => {
        assertEquals(typeof worker.fetch, 'function');
        assertEquals(typeof worker.queue, 'function');
    }
});

function makeEnv(originSharedSecret?: string): WorkerEnv {
    return {
        instance: 'test',
        origin: 'https://analytics.donecast.com',
        backendNamespace: {} as WorkerEnv['backendNamespace'],
        backendSqlNamespace: {} as WorkerEnv['backendSqlNamespace'],
        originSharedSecret,
    };
}

const dummyContext: ModuleWorkerContext = {
    waitUntil: () => {},
    passThroughOnException: () => {},
};

Deno.test({
    name: 'rss-proxy sends X-DoneCast-Origin-Auth with manual redirect and ignores caller header',
    fn: async () => {
        const calls: Array<{ url: string; init?: RequestInit }> = [];
        const origFetch = globalThis.fetch;
        globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
            calls.push({ url: String(input), init });
            return Promise.resolve(new Response('<rss/>', { status: 200, headers: { 'content-type': 'application/rss+xml' } }));
        }) as typeof fetch;
        try {
            const req = new Request('https://rss.donecast.com/cinema-irl/feed.xml', {
                headers: {
                    'User-Agent': 'iTMS',
                    'X-DoneCast-Origin-Auth': 'spoofed-caller-secret',
                },
            });
            const res = await worker.fetch(req, makeEnv('real-origin-secret'), dummyContext);
            assertEquals(res.status, 200);
            assertEquals(calls.length, 1);
            assertEquals(calls[0].url, 'https://api.donecast.com/rss/cinema-irl/feed.xml');
            assertEquals(calls[0].init?.redirect, 'manual');
            const sentHeaders = calls[0].init?.headers as Record<string, string>;
            assertEquals(sentHeaders['X-DoneCast-Origin-Auth'], 'real-origin-secret');
        } finally {
            globalThis.fetch = origFetch;
        }
    }
});

Deno.test({
    name: 'media-proxy sends X-DoneCast-Origin-Auth with manual redirect',
    fn: async () => {
        const calls: Array<{ url: string; init?: RequestInit }> = [];
        const origFetch = globalThis.fetch;
        globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
            calls.push({ url: String(input), init });
            return Promise.resolve(new Response(JSON.stringify({ url: 'https://r2.example/ep.mp3' }), {
                status: 200,
                headers: { 'content-type': 'application/json' },
            }));
        }) as typeof fetch;
        try {
            const req = new Request('https://rss.donecast.com/media/u1/p1/e1/episode.mp3');
            const res = await worker.fetch(req, makeEnv('real-origin-secret'), dummyContext);
            assertEquals(res.status, 302);
            assertEquals(res.headers.get('location'), 'https://r2.example/ep.mp3');
            assertEquals(calls.length, 1);
            assertEquals(calls[0].url, 'https://api.donecast.com/rss/media-url/u1/p1/e1/episode.mp3');
            assertEquals(calls[0].init?.redirect, 'manual');
            const sentHeaders = calls[0].init?.headers as Record<string, string>;
            assertEquals(sentHeaders['X-DoneCast-Origin-Auth'], 'real-origin-secret');
        } finally {
            globalThis.fetch = origFetch;
        }
    }
});

Deno.test({
    name: 'rss-proxy and media-proxy fail closed 503 when originSharedSecret is unbound',
    fn: async () => {
        let called = 0;
        const origFetch = globalThis.fetch;
        globalThis.fetch = (() => {
            called++;
            return Promise.resolve(new Response('unexpected', { status: 200 }));
        }) as typeof fetch;
        try {
            const r1 = await worker.fetch(new Request('https://rss.donecast.com/cinema-irl/feed.xml'), makeEnv(undefined), dummyContext);
            assertEquals(r1.status, 503);
            const r2 = await worker.fetch(new Request('https://rss.donecast.com/media/u1/p1/e1/episode.mp3'), makeEnv('   '), dummyContext);
            assertEquals(r2.status, 503);
            assertEquals(called, 0);
        } finally {
            globalThis.fetch = origFetch;
        }
    }
});
