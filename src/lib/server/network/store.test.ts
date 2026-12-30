import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { savedAnswers } from '../../../../tests/saved-network';
import type { Network } from '../../network/types';
import type { ReadNetworkOptions, ReadNetworkResult } from './read-network';
import {
	networkAnswer,
	startNetworkLoop,
	stopNetworkLoop,
	type NetworkAnswer,
	type NetworkLoopOptions
} from './store';

const BASE = 'https://backend.test';

/** A clock that moves only when a test says so. */
function testClock() {
	let time = 0;
	let waiting: { until: number; resolve: () => void }[] = [];
	return {
		now: () => time,
		wait: (ms: number, signal: AbortSignal) =>
			new Promise<void>((resolve) => {
				const waiter = { until: time + ms, resolve };
				waiting.push(waiter);
				signal.addEventListener('abort', () => {
					waiting = waiting.filter((other) => other !== waiter);
					resolve();
				});
			}),
		/** Moves on without ending a wait. */
		pass: (ms: number) => void (time += ms),
		/** Ends the wait until exactly this time, as soon as somebody waits for it. */
		async reach(until: number) {
			await vi.waitFor(() => expect(waiting.map((waiter) => waiter.until)).toContain(until));
			time = until;
			for (const waiter of waiting.filter((waiter) => waiter.until === until)) waiter.resolve();
			waiting = waiting.filter((waiter) => waiter.until !== until);
		}
	};
}

/** The result of the pass with this number. */
function result(pass: number): ReadNetworkResult {
	return {
		network: { read_at: `2026-12-29T16:00:0${pass}.000Z`, sources: {}, stations: [] },
		skippedStations: 0,
		skippedMeasurements: 0,
		droppedFields: 0
	};
}

/** Passes that end when the test says so. */
function controlledPasses() {
	const passes: (PromiseWithResolvers<ReadNetworkResult> & { options: ReadNetworkOptions })[] = [];
	return {
		passes,
		readNetwork: (options: ReadNetworkOptions) => {
			const pass = { ...Promise.withResolvers<ReadNetworkResult>(), options };
			passes.push(pass);
			return pass.promise;
		}
	};
}

function networkIn(answer: NetworkAnswer | undefined): Network | undefined {
	return answer && (JSON.parse(new TextDecoder().decode(answer.json)) as Network);
}

const readAt = () => networkIn(networkAnswer())?.read_at;

function start(options: Omit<NetworkLoopOptions, 'baseUrl'>) {
	startNetworkLoop({ baseUrl: BASE, ...options });
}

beforeEach(() => {
	vi.spyOn(console, 'log').mockImplementation(() => {});
	vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
	stopNetworkLoop();
	vi.restoreAllMocks();
});

test('the saved network is complete and at most 1 MB compressed', async () => {
	const answers = savedAnswers();
	const requested: string[] = [];
	start({
		...testClock(),
		fetch: async (url) => {
			requested.push(url);
			return new Response(answers.get(url.slice(BASE.length)));
		}
	});
	await vi.waitFor(() => expect(networkAnswer()).toBeDefined(), 10_000);

	const answer = networkAnswer();
	expect(answer?.gzip.length).toBeLessThanOrEqual(1_000_000);
	expect(gunzipSync(answer?.gzip ?? '').equals(answer?.json ?? Buffer.of())).toBe(true);
	expect(networkIn(answer)?.stations).toHaveLength(18_720);
	expect(requested.length).toBeLessThanOrEqual(50);
	expect(console.log).toHaveBeenCalledExactlyOnceWith(
		`network: read in 0.0 s, 37 requests, 18720 stations, 0 stations skipped, ` +
			`0 measurements skipped, 0 fields dropped, ${answer?.gzip.length} bytes compressed`
	);
});

test('a pass starts at once and then every 2 minutes, counted from start to start', async () => {
	const clock = testClock();
	const { passes, readNetwork } = controlledPasses();
	start({ ...clock, readNetwork });
	expect(passes).toHaveLength(1);
	expect(networkAnswer()).toBeUndefined();

	clock.pass(30_000);
	passes[0]?.resolve(result(1));
	await clock.reach(120_000);
	await vi.waitFor(() => expect(passes).toHaveLength(2));
	expect(readAt()).toBe(result(1).network.read_at);

	passes[1]?.resolve(result(2));
	await clock.reach(240_000);
	await vi.waitFor(() => expect(passes).toHaveLength(3));
	expect(readAt()).toBe(result(2).network.read_at);
});

test('a pass that takes longer than 2 minutes is followed by the next, never overlapped', async () => {
	const clock = testClock();
	const { passes, readNetwork } = controlledPasses();
	start({ ...clock, readNetwork });

	clock.pass(150_000);
	await new Promise(setImmediate);
	expect(passes).toHaveLength(1);

	passes[0]?.resolve(result(1));
	await clock.reach(150_000);
	await vi.waitFor(() => expect(passes).toHaveLength(2));
});

test('a pass that fails half-way keeps the last network, is logged and repeated', async () => {
	const clock = testClock();
	const answers = savedAnswers();
	const last = [...answers.keys()].at(-1);
	let broken = false;
	let requests = 0;
	start({
		...clock,
		fetch: async (url) => {
			requests++;
			const path = url.slice(BASE.length);
			return broken && path === last
				? new Response(null, { status: 503 })
				: new Response(answers.get(path));
		}
	});
	await vi.waitFor(() => expect(networkAnswer()).toBeDefined(), 10_000);
	const complete = networkAnswer();

	broken = true;
	await clock.reach(120_000);
	await vi.waitFor(() => expect(console.error).toHaveBeenCalled(), 10_000);
	expect(console.error).toHaveBeenCalledExactlyOnceWith(
		`network: pass failed after 0.0 s, 37 requests: GET ${last}: status 503`
	);
	expect(networkAnswer()).toBe(complete);
	expect(requests).toBe(74);

	broken = false;
	await clock.reach(240_000);
	await vi.waitFor(() => expect(networkAnswer()).not.toBe(complete), 10_000);
});

test('a pass of 50 requests gives a network, one that needs 51 keeps the last one', async () => {
	const clock = testClock();
	let pages = 48;
	let page = 0;
	let requests = 0;
	start({
		...clock,
		// Sources, `pages` pages of stations and one page of current values.
		fetch: async (url) => {
			requests++;
			if (!url.includes('/v1/stations')) return new Response('{"data":[],"has_more":false}');
			page++;
			const body = { data: [], next_after: `s${page}`, has_more: page < pages };
			return new Response(JSON.stringify(body));
		}
	});
	await vi.waitFor(() => expect(networkAnswer()).toBeDefined());
	const complete = networkAnswer();
	expect(requests).toBe(50);

	pages = 49;
	page = 0;
	await clock.reach(120_000);
	await vi.waitFor(() => expect(console.error).toHaveBeenCalled());

	expect(console.error).toHaveBeenCalledExactlyOnceWith(
		'network: pass failed after 0.0 s, 50 requests: ' +
			'GET /v1/current?limit=1000: the pass would need more than 50 requests'
	);
	expect(requests).toBe(100);
	expect(networkAnswer()).toBe(complete);
});

test('stopping ends a pass under way, starts no other and logs no failure', async () => {
	const { passes, readNetwork } = controlledPasses();
	start({ ...testClock(), readNetwork });

	process.emit('sveltekit:shutdown' as 'exit', 0);

	expect(passes[0]?.options.signal?.aborted).toBe(true);
	passes[0]?.resolve(result(1));
	await new Promise((resolve) => setTimeout(resolve, 20));
	expect(passes).toHaveLength(1);
	expect(networkAnswer()).toBeUndefined();
	expect(console.log).not.toHaveBeenCalled();
	expect(console.error).not.toHaveBeenCalled();
});

test('a reload of the module keeps the one loop and its network', async () => {
	const { passes, readNetwork } = controlledPasses();
	start({ ...testClock(), readNetwork });
	passes[0]?.resolve(result(1));
	await vi.waitFor(() => expect(networkAnswer()).toBeDefined());

	vi.resetModules();
	const reloaded = await import('./store');
	expect(reloaded.startNetworkLoop).not.toBe(startNetworkLoop);
	reloaded.startNetworkLoop({ baseUrl: BASE, readNetwork });

	expect(passes).toHaveLength(1);
	expect(reloaded.networkAnswer()).toBe(networkAnswer());
});
