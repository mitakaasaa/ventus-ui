import { afterEach, expect, test } from 'vitest';
import {
	savedNetwork,
	startFakeBackend,
	type Behaviour,
	type FakeBackend,
	type Network,
	type Row
} from './fake-backend.ts';

interface PageBody {
	data: Row[];
	next_after: string | null;
	has_more: boolean;
}

const SMALL: Network = {
	sources: [{ source: 'test' }],
	stations: [{ station: 'msc-1' }, { station: 'msc-10' }, { station: 'msc-9' }],
	current: [{ station: 'msc-9', temperature: 1.5 }]
};

let backend: FakeBackend | undefined;

afterEach(async () => {
	await backend?.stop();
	backend = undefined;
});

function start(network: Network, behaviour?: Behaviour): FakeBackend {
	backend = startFakeBackend(network, behaviour);
	return backend;
}

async function getPage(address: string): Promise<PageBody> {
	const response = await fetch(address);
	expect(response.status).toBe(200);
	return (await response.json()) as PageBody;
}

async function readAll(path: string): Promise<{ rows: Row[]; pages: number }> {
	const rows: Row[] = [];
	let after = '';
	for (let pages = 1; ; pages++) {
		const page = await getPage(`${backend?.url}${path}?limit=1000${after}`);
		rows.push(...page.data);
		if (!page.has_more) return { rows, pages };
		after = `&after=${encodeURIComponent(page.next_after ?? '')}`;
	}
}

test.each([
	['/v1/stations', 18_720, 19],
	['/v1/current', 16_633, 17]
])('%s of the saved network has %i different stations on %i pages', async (path, count, pages) => {
	const { requests } = start(await savedNetwork());

	const all = await readAll(path);

	expect(new Set(all.rows.map((row) => row.station)).size).toBe(count);
	expect(all.rows).toHaveLength(count);
	expect(all.pages).toBe(pages);
	expect(requests).toHaveLength(pages);
});

test('the saved sources are answered', async () => {
	const { url } = start(await savedNetwork());

	const { data } = (await (await fetch(`${url}/v1/sources`)).json()) as { data: object[] };

	expect(data).toContainEqual(expect.objectContaining({ source: 'msc-swob', status: 'ok' }));
});

test('the last page has a cursor too, and after it comes an empty page', async () => {
	const { url } = start(SMALL);

	expect(await getPage(`${url}/v1/stations?limit=2`)).toEqual({
		data: [{ station: 'msc-1' }, { station: 'msc-10' }],
		next_after: 'msc-10',
		has_more: true
	});
	expect(await getPage(`${url}/v1/stations?limit=2&after=msc-10`)).toEqual({
		data: [{ station: 'msc-9' }],
		next_after: 'msc-9',
		has_more: false
	});
	expect(await getPage(`${url}/v1/stations?limit=2&after=msc-9`)).toEqual({
		data: [],
		next_after: 'msc-9',
		has_more: false
	});
});

test('a page has 100 rows if no limit is given', async () => {
	const { url } = start(await savedNetwork());

	expect((await getPage(`${url}/v1/current`)).data).toHaveLength(100);
});

test.each(['limit=0', 'limit=1001', 'limit=x', 'status=ok'])('%s is refused', async (query) => {
	const { url } = start(SMALL);

	expect((await fetch(`${url}/v1/stations?${query}`)).status).toBe(400);
});

test('it fails, limits and recovers when told, and counts every request', async () => {
	const fake = start(SMALL, { kind: 'fail', status: 503 });
	const ask = () => fetch(`${fake.url}/v1/sources`);

	expect((await ask()).status).toBe(503);
	fake.behaviour = { kind: 'limit', retryAfterSecs: 7 };
	const limited = await ask();
	expect([limited.status, limited.headers.get('retry-after')]).toEqual([429, '7']);
	fake.behaviour = { kind: 'answer' };
	expect((await ask()).status).toBe(200);
	expect(fake.requests).toEqual(['/v1/sources', '/v1/sources', '/v1/sources']);
});

test('told to be silent it takes the request but does not answer', async () => {
	const fake = start(SMALL, { kind: 'silent' });
	const abort = new AbortController();
	let settled = false;
	const answer = fetch(`${fake.url}/v1/sources`, { signal: abort.signal }).finally(() => {
		settled = true;
	});
	answer.catch(() => {});

	await expect.poll(() => fake.requests.length).toBe(1);
	// A later request is answered first, so the silent one had its chance.
	fake.behaviour = { kind: 'answer' };
	await fetch(`${fake.url}/v1/sources`);

	expect(settled).toBe(false);
	abort.abort();
	await expect(answer).rejects.toThrow();
});
