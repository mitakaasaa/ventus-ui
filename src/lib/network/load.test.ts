import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { NetworkLoader } from './load.svelte';
import type { Network } from './types';

const network: Network = {
	read_at: '2026-12-29T12:00:00.000Z',
	sources: {},
	stations: [{ station: 'dmi-1', name: 'A', source: 'dmi', lat: 55, lon: 12, status: 'ok' }]
};

const notReady = (headers?: HeadersInit) => new Response('{}', { status: 503, headers });

/** Stands in for our server. Without an answer it stays silent, but notices when it is given up. */
const server = vi.fn<(url: string, init: { signal: AbortSignal }) => Promise<Response>>();
let loader: NetworkLoader;

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal('fetch', server);
	server.mockImplementation(
		(_, { signal }) =>
			new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
	);
	loader = new NetworkLoader();
});
afterEach(() => {
	loader.stop();
	server.mockReset();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

/** Lets everything happen that needs no waiting. */
const settle = () => vi.advanceTimersByTimeAsync(0);

test('is loading until the network of our server is there', async () => {
	server.mockResolvedValueOnce(Response.json(network));

	loader.start();
	expect(loader.state).toEqual({ kind: 'loading' });
	await settle();

	expect(loader.state).toEqual({ kind: 'ready', network });
	expect(server.mock.calls.map(([url]) => url)).toEqual(['/api/network']);
});

test('after 503 it waits as long as Retry-After says, as often as needed', async () => {
	server
		.mockResolvedValueOnce(notReady({ 'Retry-After': '7' }))
		.mockResolvedValueOnce(notReady({ 'Retry-After': '2' }))
		.mockResolvedValueOnce(Response.json(network));

	loader.start();
	await settle();
	expect(loader.state).toEqual({ kind: 'waiting' });
	await vi.advanceTimersByTimeAsync(6_999);
	expect(server).toHaveBeenCalledTimes(1);
	await vi.advanceTimersByTimeAsync(1);
	expect(server).toHaveBeenCalledTimes(2);
	expect(loader.state).toEqual({ kind: 'waiting' });
	await vi.advanceTimersByTimeAsync(2_000);

	expect(loader.state).toEqual({ kind: 'ready', network });
});

test.each([undefined, '', 'soon', '-1', '1.5', 'Tue, 29 Dec 2026 12:00:00 GMT'])(
	'after 503 with Retry-After %j it waits 5 seconds',
	async (value) => {
		server.mockResolvedValueOnce(notReady(value === undefined ? {} : { 'Retry-After': value }));

		loader.start();
		await vi.advanceTimersByTimeAsync(4_999);
		expect(server).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(server).toHaveBeenCalledTimes(2);
	}
);

test.each([
	['no connection', () => Promise.reject(new TypeError('NetworkError'))],
	['status 500', () => Promise.resolve(Response.json(network, { status: 500 }))],
	['a page instead of data', () => Promise.resolve(new Response('<!doctype html>'))],
	['null', () => Promise.resolve(Response.json(null))],
	['no stations', () => Promise.resolve(Response.json({ ...network, stations: undefined }))],
	['no time', () => Promise.resolve(Response.json({ ...network, read_at: 'yesterday' }))]
])('%s is an error, and starting again loads the network', async (_, answer) => {
	const log = vi.spyOn(console, 'error').mockImplementation(() => {});
	server.mockImplementationOnce(answer).mockResolvedValueOnce(Response.json(network));

	loader.start();
	await settle();
	expect(loader.state).toEqual({ kind: 'failed' });
	expect(log).toHaveBeenCalledOnce();
	await vi.advanceTimersByTimeAsync(60_000);
	expect(server).toHaveBeenCalledTimes(1);

	loader.start();
	expect(loader.state).toEqual({ kind: 'loading' });
	await settle();
	expect(loader.state).toEqual({ kind: 'ready', network });
});

test('a server that does not answer within 30 seconds is an error', async () => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	const timeout = new AbortController();
	const limit = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal);

	loader.start();
	await settle();
	expect(loader.state).toEqual({ kind: 'loading' });
	timeout.abort(new DOMException('too late', 'TimeoutError'));
	await settle();

	expect(limit).toHaveBeenCalledExactlyOnceWith(30_000);
	expect(loader.state).toEqual({ kind: 'failed' });
});

test('stopping gives up the request and is not an error', async () => {
	const log = vi.spyOn(console, 'error').mockImplementation(() => {});
	loader.start();
	await settle();

	loader.stop();
	await settle();

	expect(server.mock.calls[0]?.[1].signal.aborted).toBe(true);
	expect(loader.state).toEqual({ kind: 'loading' });
	expect(log).not.toHaveBeenCalled();
});

test('stopping while it waits after 503 ends the waiting', async () => {
	server.mockResolvedValueOnce(notReady({ 'Retry-After': '5' }));
	loader.start();
	await settle();

	loader.stop();
	await vi.advanceTimersByTimeAsync(60_000);

	expect(server).toHaveBeenCalledTimes(1);
	expect(vi.getTimerCount()).toBe(0);
});

test('an answer to a loading that was given up changes nothing', async () => {
	const late = Promise.withResolvers<Response>();
	server.mockReturnValueOnce(late.promise);
	loader.start();
	await settle();
	server.mockResolvedValueOnce(notReady());

	loader.start();
	await settle();
	expect(loader.state).toEqual({ kind: 'waiting' });
	late.resolve(Response.json(network));
	await settle();

	expect(loader.state).toEqual({ kind: 'waiting' });
});
