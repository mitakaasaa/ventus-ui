import { gunzipSync } from 'node:zlib';
import type { RequestEvent } from '@sveltejs/kit';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Network } from '../../../lib/network/types';
import {
	networkAnswer,
	startNetworkLoop,
	stopNetworkLoop
} from '../../../lib/server/network/store';
import { GET } from './+server';

const NETWORK: Network = {
	read_at: '2026-12-29T16:00:00.000Z',
	sources: { s: { provider: 'Служба погоды', notice: 'Data: S' } },
	stations: [
		{
			station: 'a',
			name: 'A',
			source: 's',
			lat: 1,
			lon: 2,
			elevation: 0,
			status: 'ok',
			last_observed_at: '2026-12-29T15:50:00Z',
			observed_at: '2026-12-29T15:50:00Z',
			temperature: 0
		}
	]
};
const ETAG = 'W/"2026-12-29T16:00:00.000Z"';

const fetch = vi.fn(async () => new Response());

/** Starts the loop with one pass that never ends or gives the network after one request. */
function start(ready: boolean) {
	startNetworkLoop({
		baseUrl: 'https://backend.test',
		fetch,
		readNetwork: async (options) => {
			await options.fetch?.('https://backend.test/v1/sources', {});
			if (!ready) await new Promise(() => {});
			return { network: NETWORK, skippedStations: 0, skippedMeasurements: 0, droppedFields: 0 };
		}
	});
}

async function get(headers: Record<string, string> = {}): Promise<Response> {
	const request = new Request('http://localhost/api/network', { headers });
	// Only what the endpoint uses.
	return GET({ request } as unknown as RequestEvent<Record<string, never>, '/api/network'>);
}

async function startReady() {
	start(true);
	await vi.waitFor(() => expect(networkAnswer()).toBeDefined());
}

beforeEach(() => void vi.spyOn(console, 'log').mockImplementation(() => {}));
afterEach(() => {
	stopNetworkLoop();
	vi.restoreAllMocks();
	fetch.mockClear();
});

test('before the first complete pass the answer is 503 and says when to come back', async () => {
	start(false);

	const response = await get();

	expect(response.status).toBe(503);
	expect(response.headers.get('retry-after')).toBe('5');
	expect(await response.json()).toEqual({
		error: {
			code: 'network_not_ready',
			message: 'The station data has not been read yet. Try again in a few seconds.'
		}
	});
});

test.each([
	['gzip, deflate, br', true],
	['GZIP;q=0.5', true],
	['*', true],
	['br', false],
	['gzip;q=0, *', false],
	['gzip; q=0.0', false],
	[undefined, false]
])('Accept-Encoding %j: compressed is %s', async (accepted, compressed) => {
	await startReady();

	const response = await get(accepted === undefined ? {} : { 'accept-encoding': accepted });
	const body = new Uint8Array(await response.arrayBuffer());

	expect(response.status).toBe(200);
	expect(Object.fromEntries(response.headers)).toEqual({
		'cache-control': 'no-cache',
		'content-length': String(body.length),
		'content-type': 'application/json',
		...(compressed && { 'content-encoding': 'gzip' }),
		etag: ETAG,
		vary: 'Accept-Encoding'
	});
	const text = new TextDecoder().decode(compressed ? gunzipSync(body) : body);
	expect(JSON.parse(text)).toEqual(NETWORK);
});

test.each([
	[ETAG, 304],
	['"2026-12-29T16:00:00.000Z"', 304],
	[`"other", ${ETAG}`, 304],
	['*', 304],
	['W/"2026-12-29T15:58:00.000Z"', 200]
])('If-None-Match %s gives %d', async (tag, status) => {
	await startReady();

	const response = await get({ 'if-none-match': tag });

	expect(response.status).toBe(status);
	expect(response.headers.get('etag')).toBe(ETAG);
	expect(response.headers.get('vary')).toBe('Accept-Encoding');
	expect(response.headers.get('cache-control')).toBe('no-cache');
	if (status === 304) expect(await response.text()).toBe('');
});

test('100 requests cause none to the backend', async () => {
	await startReady();
	expect(fetch).toHaveBeenCalledTimes(1);

	const responses = await Promise.all(Array.from({ length: 100 }, () => get()));

	expect(responses.every((response) => response.status === 200)).toBe(true);
	expect(fetch).toHaveBeenCalledTimes(1);
});
