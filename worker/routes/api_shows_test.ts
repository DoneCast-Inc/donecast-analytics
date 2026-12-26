import { computeShowSummaryKey, ShowSummary } from '../backend/show_summaries.ts';
import { assertEquals } from '../tests/deps.ts';
import { InMemoryBlobs } from '../tests/in_memory_blobs.ts';
import { computeAllMonths, computeShowStatsObj, MAX_ALL_MONTHS } from './api_shows.ts';

const showUuid = 'a525e200d35543caa80ec4c4c65e29f4';
const configuration = { get: () => Promise.resolve(undefined), getObj: () => Promise.resolve(undefined) };

function monthSummary(period: string, downloads: number): ShowSummary {
    const hour = `${period}-15T10`;
    return { showUuid, period, hourlyDownloads: { [hour]: downloads }, episodes: { ep1: { hourlyDownloads: { [hour]: downloads }, firstHour: '2026-06-23T04' } }, sources: {} };
}

async function seed(): Promise<InMemoryBlobs> {
    // The real Cinema IRL shape on 2026-12-25: tracking began 23 June, seven months of data.
    const statsBlobs = new InMemoryBlobs();
    const overall: ShowSummary = { showUuid, period: 'overall', hourlyDownloads: {}, episodes: { ep1: { hourlyDownloads: {}, firstHour: '2026-06-23T04' }, ep2: { hourlyDownloads: {}, firstHour: '2026-09-02T11' } }, sources: {} };
    await statsBlobs.put(computeShowSummaryKey({ showUuid, period: 'overall' }), JSON.stringify(overall));
    for (const [ period, downloads ] of Object.entries({ '2026-06': 50, '2026-07': 50, '2026-08': 32, '2026-09': 389, '2026-10': 241, '2026-11': 1087, '2026-12': 161 })) {
        await statsBlobs.put(computeShowSummaryKey({ showUuid, period }), JSON.stringify(monthSummary(period, downloads)));
    }
    return statsBlobs;
}

const sum = (v: Record<string, number>) => Object.values(v).reduce((a, b) => a + b, 0);
const stubs = () => new URLSearchParams({ listens: 'stub', audience: 'stub' });

Deno.test({
    name: 'computeAllMonths',
    fn: () => {
        const overall = { showUuid, period: 'overall', hourlyDownloads: {}, sources: {}, episodes: { a: { hourlyDownloads: {}, firstHour: '2026-09-02T11' }, b: { hourlyDownloads: {}, firstHour: '2026-06-23T04' } } };
        assertEquals(computeAllMonths(overall, '2026-12'), [ '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12' ]);
        assertEquals(computeAllMonths(overall, '2027-01')?.at(0), '2026-06'); // a new year drops nothing
        assertEquals(computeAllMonths(overall, '2026-06'), [ '2026-06' ]);
        assertEquals(computeAllMonths({ ...overall, episodes: {} }, '2026-12'), undefined);
        assertEquals(computeAllMonths(undefined, '2026-12'), undefined);
        const old = { ...overall, episodes: { a: { hourlyDownloads: {}, firstHour: '2000-01-01T00' } } };
        const capped = computeAllMonths(old, '2026-12')!;
        assertEquals(capped.length, MAX_ALL_MONTHS);
        assertEquals(capped.at(-1), '2026-12');
    }
});

Deno.test({
    name: 'computeShowStatsObj: allMonths reads every month since tracking began',
    fn: async () => {
        const statsBlobs = await seed();

        // the default window: latest month + two before (what "All-time" used to be built from)
        const dec = stubs(); dec.set('latestMonth', '2026-12');
        const windowed = await computeShowStatsObj({ showUuid, method: 'GET', searchParams: dec, statsBlobs, configuration });
        assertEquals(windowed.months, [ '2026-10', '2026-11', '2026-12' ]);
        assertEquals(sum(windowed.hourlyDownloads), 1489);

        const all = await computeShowStatsObj({ showUuid, method: 'GET', searchParams: dec, statsBlobs, configuration, allMonths: true });
        assertEquals(all.months, [ '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12' ]);
        assertEquals(sum(all.hourlyDownloads), 2010);
        assertEquals(sum(all.episodeHourlyDownloads.ep1), 2010);

        // 1 January: the old window loses October (1489 -> 1248); all-time must not move
        const jan = stubs(); jan.set('latestMonth', '2027-01');
        const windowedJan = await computeShowStatsObj({ showUuid, method: 'GET', searchParams: jan, statsBlobs, configuration });
        assertEquals(sum(windowedJan.hourlyDownloads), 1248);
        const allJan = await computeShowStatsObj({ showUuid, method: 'GET', searchParams: jan, statsBlobs, configuration, allMonths: true });
        assertEquals(sum(allJan.hourlyDownloads), 2010);
    }
});

Deno.test({
    name: 'computeShowStatsObj: allMonths with no overall summary keeps the default window',
    fn: async () => {
        const searchParams = stubs(); searchParams.set('latestMonth', '2026-12');
        const res = await computeShowStatsObj({ showUuid, method: 'GET', searchParams, statsBlobs: new InMemoryBlobs(), configuration, allMonths: true });
        assertEquals(res.months, [ '2026-10', '2026-11', '2026-12' ]);
        assertEquals(res.hourlyDownloads, {});
    }
});
