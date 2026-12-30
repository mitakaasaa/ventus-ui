import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { METRICS } from '../../network/types';
import { savedAnswers } from '../../../../tests/saved-network';
import { readNetwork, type ReadNetworkOptions } from './read-network';

const BASE = 'https://backend.test';
const NOW = Date.parse('2026-12-29T16:00:00Z');

const SMALL: Record<string, unknown> = {
	'/v1/sources': { data: [] },
	'/v1/stations?limit=1000': {
		data: [
			{ station: 'a', name: 'A', source: 's', lat: 1, lon: 2, status: 'ok' },
			{ station: 'b', name: 'B', source: 's', lat: 3, lon: 4, status: 'silent' }
		],
		next_after: 'b',
		has_more: false
	},
	'/v1/current?limit=1000': {
		data: [{ station: 'b', observed_at: '2026-12-29T15:00:00Z', temperature: 0, dew_point: null }],
		next_after: 'b',
		has_more: false
	}
};

type Answer = (path: string, init: RequestInit) => Response | Promise<Response> | undefined;

function json(body: unknown): Response {
	return new Response(JSON.stringify(body));
}

function tooMany(retryAfter?: string): Response {
	const headers = retryAfter === undefined ? undefined : { 'Retry-After': retryAfter };
	return new Response('{"error":"rate_limited"}', { status: 429, headers });
}

/** A backend with the small network. `answer` replaces an answer unless it returns undefined. */
function backend(answer: Answer = () => undefined) {
	const paths: string[] = [];
	const waits: number[] = [];
	const options = {
		baseUrl: BASE,
		now: () => NOW,
		wait: async (ms: number) => {
			waits.push(ms);
		},
		fetch: async (url: string, init: RequestInit) => {
			const path = url.slice(BASE.length);
			paths.push(path);
			const special = await answer(path, init);
			if (special) return special;
			return path in SMALL ? json(SMALL[path]) : new Response(null, { status: 404 });
		}
	} satisfies ReadNetworkOptions;
	return { options, paths, waits };
}

/** An answer that never comes. */
function never(): Promise<Response> {
	return new Promise(() => {});
}

describe('the saved network', () => {
	const answers = savedAnswers();
	type Entry = Record<string, unknown>;
	const entriesOf = (name: string) =>
		[...answers]
			.filter(([path]) => path.startsWith(`/v1/${name}`))
			.flatMap(([, text]) => (JSON.parse(text) as { data: Entry[] }).data);
	const saved = () => backend((path) => new Response(answers.get(path)));

	test('is read with 37 requests, one after another', async () => {
		const { options, paths } = saved();
		let open = 0;
		let mostOpen = 0;

		await readNetwork({
			...options,
			fetch: async (url, init) => {
				mostOpen = Math.max(mostOpen, ++open);
				await Promise.resolve();
				const response = await options.fetch(url, init);
				open--;
				return response;
			}
		});

		expect(paths).toHaveLength(37);
		expect(paths).toEqual([...answers.keys()]);
		expect(mostOpen).toBe(1);
	});

	test('comes back complete and unchanged', async () => {
		const { network, ...tally } = await readNetwork(saved().options);
		const currentOf = new Map(entriesOf('current').map((entry) => [entry.station, entry]));
		const present = (entry: Entry | undefined, keys: readonly string[]) =>
			Object.fromEntries(keys.map((key) => [key, entry?.[key]]).filter(([, v]) => v != null));

		const expected = entriesOf('stations').map((entry) => ({
			...present(entry, ['station', 'name', 'source', 'lat', 'lon', 'elevation', 'status']),
			...present(entry, ['last_observed_at']),
			...present(currentOf.get(entry.station), ['observed_at', ...METRICS])
		}));

		expect(network.stations).toHaveLength(18_720);
		expect(network.stations).toStrictEqual(expected);
		expect(network.stations.filter((station) => 'temperature' in station)).toHaveLength(13_893);
		expect(network.stations.filter((station) => 'observed_at' in station)).toHaveLength(16_633);
		expect(network.read_at).toBe('2026-12-29T16:00:00.000Z');
		expect(tally).toEqual({ skippedStations: 0, skippedMeasurements: 0, droppedFields: 0 });
	});

	test('has the attribution of all 21 sources', async () => {
		const { network } = await readNetwork(saved().options);

		expect(Object.keys(network.sources)).toHaveLength(21);
		expect(network.sources).toEqual(
			Object.fromEntries(entriesOf('sources').map((entry) => [entry.source, entry.attribution]))
		);
	});

	test('fails when the last page is missing', async () => {
		const last = [...answers.keys()].at(-1);
		const { options } = backend((path) =>
			path === last ? new Response(null, { status: 503 }) : new Response(answers.get(path))
		);

		await expect(readNetwork(options)).rejects.toThrow(`GET ${last}: status 503`);
	});
});

test('null is absent, a measured 0 stays, a station without measurements is kept', async () => {
	const { network } = await readNetwork(backend().options);

	expect(network.stations).toStrictEqual([
		{ station: 'a', name: 'A', source: 's', lat: 1, lon: 2, status: 'ok' },
		{
			station: 'b',
			name: 'B',
			source: 's',
			lat: 3,
			lon: 4,
			status: 'silent',
			observed_at: '2026-12-29T15:00:00Z',
			temperature: 0
		}
	]);
});

test('broken entries are counted and do not stop the others', async () => {
	const good = { station: 'a', name: 'A', source: 's', lat: 1, lon: 2, status: 'ok' };
	const { options } = backend((path) => {
		if (path.startsWith('/v1/stations')) {
			const data = [null, good, { ...good, station: 'b', lat: 91 }, good];
			return json({ data, has_more: false });
		}
		if (path.startsWith('/v1/current')) {
			const data = [{ station: 'a', temperature: 'warm', visibility: 9 }, { station: 'b' }];
			return json({ data, has_more: false });
		}
	});

	const { network, ...tally } = await readNetwork(options);

	expect(network.stations).toStrictEqual([{ ...good, visibility: 9 }]);
	expect(tally).toEqual({ skippedStations: 3, skippedMeasurements: 1, droppedFields: 1 });
});

test('a cursor is passed on encoded, and a slash at the end of the address does no harm', async () => {
	const { options, paths } = backend((path) => {
		if (path === '/v1/stations?limit=1000') {
			return json({ data: [], next_after: 'a&b c', has_more: true });
		}
		if (path.startsWith('/v1/stations')) return json({ data: [], has_more: false });
	});

	await readNetwork({ ...options, baseUrl: `${BASE}/` });

	expect(paths[0]).toBe('/v1/sources');
	expect(paths[2]).toBe('/v1/stations?limit=1000&after=a%26b+c');
});

describe('429', () => {
	test.each([
		['7', 7_000],
		['0', 0],
		['Tue, 29 Dec 2026 16:00:30 GMT', 30_000],
		['Tue, 29 Dec 2026 15:00:00 GMT', 0],
		[undefined, 60_000],
		['soon', 60_000],
		['-5', 60_000],
		['1.5', 60_000]
	])('with Retry-After %j waits %d ms and repeats the same request', async (header, ms) => {
		let refused = false;
		const { options, paths, waits } = backend((path) => {
			if (!path.startsWith('/v1/stations') || refused) return undefined;
			refused = true;
			return tooMany(header);
		});

		const { network } = await readNetwork(options);

		expect(waits).toEqual([ms]);
		expect(paths).toEqual([
			'/v1/sources',
			'/v1/stations?limit=1000',
			'/v1/stations?limit=1000',
			'/v1/current?limit=1000'
		]);
		expect(network.stations).toHaveLength(2);
	});

	test('again and again ends the pass after 40 requests', async () => {
		const { options, paths, waits } = backend(() => tooMany('1'));

		await expect(readNetwork(options)).rejects.toThrow(
			'GET /v1/sources: the pass would need more than 40 requests'
		);
		expect(paths).toHaveLength(40);
		expect(waits).toHaveLength(39);
	});
});

/** Stations on `pages` pages, so that the whole pass takes two requests more. */
function pagesOfStations(pages: number): Answer {
	let page = 0;
	return (path) => {
		if (!path.startsWith('/v1/stations')) return undefined;
		page++;
		return json({ data: [], next_after: `s${page}`, has_more: page < pages });
	};
}

test('a pass of exactly 40 requests succeeds, one that needs 41 fails', async () => {
	const fits = backend(pagesOfStations(38));
	await readNetwork(fits.options);
	expect(fits.paths).toHaveLength(40);

	const tooLong = backend(pagesOfStations(39));
	await expect(readNetwork(tooLong.options)).rejects.toThrow('more than 40 requests');
	expect(tooLong.paths).toHaveLength(40);
});

test('a cursor that does not move on ends the pass', async () => {
	const { options, paths } = backend((path) =>
		path.startsWith('/v1/current') ? json({ data: [], next_after: 'b', has_more: true }) : undefined
	);

	await expect(readNetwork(options)).rejects.toThrow(
		'GET /v1/current?limit=1000&after=b: the cursor for the next page does not move on'
	);
	expect(paths).toHaveLength(4);
});

test.each<[string, Answer, string]>([
	['an error status', () => new Response(null, { status: 500 }), 'status 500'],
	['another good status', () => new Response('{"data":[]}', { status: 203 }), 'status 203'],
	['a redirect', () => new Response(null, { status: 302 }), 'status 302'],
	['invalid JSON', () => new Response('<html>'), 'not valid JSON'],
	['a page without data', () => json({ has_more: false }), 'no data array'],
	['a page without has_more', () => json({ data: [] }), 'whether there are more pages'],
	['a network error', () => Promise.reject(new Error('connection refused')), 'connection refused']
])('%s ends the pass with an error that names the request', async (_, answer, reason) => {
	const { options, paths } = backend((path, init) =>
		path.startsWith('/v1/current') ? answer(path, init) : undefined
	);

	const error = await readNetwork(options).catch((error: unknown) => error);

	expect(error).toBeInstanceOf(Error);
	expect((error as Error).message).toContain('GET /v1/current?limit=1000: ');
	expect((error as Error).message).toContain(reason);
	expect(paths).toHaveLength(3);
});

test('redirects are not followed, because nobody would count them', async () => {
	const redirects: unknown[] = [];
	const { options } = backend((_, init) => void redirects.push(init.redirect));

	await readNetwork(options);

	expect(redirects).toEqual(['manual', 'manual', 'manual']);
});

describe('with a clock under control', () => {
	beforeEach(() => void vi.useFakeTimers());
	afterEach(() => void vi.useRealTimers());

	/** Records how a pass ended without waiting for it. */
	function watch(pass: Promise<unknown>) {
		const state: { error?: unknown; done: boolean } = { done: false };
		pass.then(
			() => (state.done = true),
			(error: unknown) => Object.assign(state, { error, done: true })
		);
		return state;
	}

	const stalledBody = () => new Response(new ReadableStream());

	test.each([
		['no answer', never],
		['a body that does not end', stalledBody]
	])('%s for 20 seconds ends the pass', async (_, answer) => {
		let requestSignal: AbortSignal | null | undefined;
		const { options } = backend((_, init) => {
			requestSignal = init.signal;
			return answer();
		});
		const pass = watch(readNetwork(options));

		await vi.advanceTimersByTimeAsync(19_999);
		expect(pass.done).toBe(false);
		await vi.advanceTimersByTimeAsync(1);

		expect(pass.error).toEqual(new Error('GET /v1/sources: no answer within 20 seconds'));
		expect(requestSignal?.aborted).toBe(true);
		expect(vi.getTimerCount()).toBe(0);
	});

	test.each([
		['a request', never],
		['a body', stalledBody],
		['a wait', () => tooMany('3600')]
	])('aborting during %s ends the pass at once', async (_, answer) => {
		const { options, paths } = backend(answer);
		const abort = new AbortController();
		const pass = watch(readNetwork({ ...options, wait: undefined, signal: abort.signal }));
		await vi.advanceTimersByTimeAsync(5_000);
		expect(pass.done).toBe(false);

		const reason = new Error('the server stops');
		abort.abort(reason);
		await vi.advanceTimersByTimeAsync(0);

		expect(pass.error).toBe(reason);
		expect(paths).toHaveLength(1);
		expect(vi.getTimerCount()).toBe(0);
	});

	test('the built-in wait lasts as long as Retry-After says', async () => {
		const { options, paths } = backend(() => (paths.length === 1 ? tooMany('3') : undefined));
		const pass = watch(readNetwork({ ...options, wait: undefined }));

		await vi.advanceTimersByTimeAsync(2_999);
		expect(paths).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);

		expect(paths).toHaveLength(4);
		expect(pass).toEqual({ done: true });
	});

	test('a Retry-After longer than a timer can hold does not repeat the request at once', async () => {
		const { options, paths } = backend(() => tooMany('9999999999'));
		const abort = new AbortController();
		watch(readNetwork({ ...options, wait: undefined, signal: abort.signal }));

		await vi.advanceTimersByTimeAsync(3_600_000);

		expect(paths).toHaveLength(1);
		abort.abort();
	});
});

test('a pass that is aborted before it starts sends nothing', async () => {
	const { options, paths } = backend();

	await expect(readNetwork({ ...options, signal: AbortSignal.abort() })).rejects.toThrow();
	expect(paths).toEqual([]);
});
