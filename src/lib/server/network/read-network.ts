import type { Network, Station } from '../../network/types';
import {
	parseData,
	parseMeasurements,
	parseNextCursor,
	parseSources,
	parseStation,
	type Tally
} from './validate';

const PAGE_SIZE = 1000;
/** The backend allows 60 requests a minute for the whole address. */
const MAX_REQUESTS = 40;
const REQUEST_TIMEOUT_MS = 20_000;
const DEFAULT_RETRY_MS = 60_000;
/** `setTimeout` fires at once when it is given more. */
const MAX_TIMER_MS = 2 ** 31 - 1;

const HTTP_DATE = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

export type ReadNetworkOptions = {
	/** Address of ventus-meteo, for example `https://ventus-meteo.duckdns.org`. */
	baseUrl: string;
	/** Ends the pass at once. It then fails with the reason of the signal. */
	signal?: AbortSignal;
	fetch?: (url: string, init: RequestInit) => Promise<Response>;
	/** The current time in milliseconds since 1970. */
	now?: () => number;
	/** Waits before a request is repeated. */
	wait?: (ms: number, signal: AbortSignal) => Promise<void>;
};

export type ReadNetworkResult = Tally & { network: Network };

/**
 * Reads sources, stations and current measurements from ventus-meteo in one pass.
 * Returns the complete network or fails with an error that names the request: never a part of it.
 */
export async function readNetwork({
	baseUrl,
	signal = new AbortController().signal,
	fetch = globalThis.fetch,
	now = Date.now,
	wait = waitFor
}: ReadNetworkOptions): Promise<ReadNetworkResult> {
	const base = baseUrl.replace(/\/+$/, '');
	let requests = 0;

	/** Requests a path, again after each 429, and hands the body to `parse`. */
	async function read<T>(path: string, parse: (body: unknown) => T): Promise<T> {
		for (;;) {
			signal.throwIfAborted();
			if (requests >= MAX_REQUESTS) {
				throw new Error(`GET ${path}: the pass would need more than ${MAX_REQUESTS} requests`);
			}
			requests++;
			let retryAfter: string | null;
			try {
				const answer = await withTimeout(signal, (requestSignal) =>
					request(fetch, base + path, requestSignal)
				);
				if ('text' in answer) return parse(parseJson(answer.text));
				retryAfter = answer.retryAfter;
			} catch (cause) {
				signal.throwIfAborted();
				const reason = cause instanceof Error ? cause.message : String(cause);
				throw new Error(`GET ${path}: ${reason}`, { cause });
			}
			// Without a request left there is nothing to wait for.
			if (requests < MAX_REQUESTS) {
				await untilAborted(signal, wait(retryDelay(retryAfter, now()), signal));
			}
		}
	}

	async function readPages(path: string, onEntry: (entry: unknown) => void): Promise<void> {
		const seen = new Set<string>();
		let after: string | undefined;
		do {
			const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
			if (after !== undefined) query.set('after', after);
			after = await read(`${path}?${query}`, (body) => {
				const entries = parseData(body);
				const next = parseNextCursor(body);
				if (next !== undefined && seen.has(next)) {
					throw new Error('the cursor for the next page does not move on');
				}
				entries.forEach(onEntry);
				return next;
			});
			if (after !== undefined) seen.add(after);
		} while (after !== undefined);
	}

	const tally: Tally = { skippedStations: 0, skippedMeasurements: 0, droppedFields: 0 };
	const sources = await read('/v1/sources', (body) => parseSources(parseData(body), tally));

	const stations = new Map<string, Station>();
	await readPages('/v1/stations', (entry) => {
		const station = parseStation(entry, tally);
		if (!station) return;
		if (stations.has(station.station)) tally.skippedStations++;
		else stations.set(station.station, station);
	});

	await readPages('/v1/current', (entry) => {
		const current = parseMeasurements(entry, tally);
		if (!current) return;
		const station = stations.get(current.station);
		if (station) Object.assign(station, current.measurements);
		else tally.skippedMeasurements++;
	});

	return {
		network: {
			read_at: new Date(now()).toISOString(),
			sources,
			stations: [...stations.values()]
		},
		...tally
	};
}

/** The text of a 200, or the `Retry-After` of a 429. Any other status is an error. */
async function request(
	fetch: NonNullable<ReadNetworkOptions['fetch']>,
	url: string,
	signal: AbortSignal
): Promise<{ text: string } | { retryAfter: string | null }> {
	// A redirect that is followed would be a request that nobody counts.
	const response = await fetch(url, { signal, redirect: 'manual' });
	if (response.status === 429) return { retryAfter: response.headers.get('retry-after') };
	if (response.status !== 200) throw new Error(`status ${response.status}`);
	return { text: await response.text() };
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch (cause) {
		throw new Error('the answer is not valid JSON', { cause });
	}
}

/** How long a `Retry-After` header asks to wait, in milliseconds. */
function retryDelay(header: string | null, now: number): number {
	const value = header?.trim() ?? '';
	if (/^\d+$/.test(value)) return Number(value) * 1000;
	const date = HTTP_DATE.test(value) ? Date.parse(value) : NaN;
	return Number.isNaN(date) ? DEFAULT_RETRY_MS : Math.max(0, date - now);
}

/** Runs one request, its body included, and stops it after the time limit or with `signal`. */
async function withTimeout<T>(
	signal: AbortSignal,
	run: (signal: AbortSignal) => Promise<T>
): Promise<T> {
	const request = new AbortController();
	const timer = setTimeout(
		() => request.abort(new Error(`no answer within ${REQUEST_TIMEOUT_MS / 1000} seconds`)),
		REQUEST_TIMEOUT_MS
	);
	const either = AbortSignal.any([signal, request.signal]);
	try {
		return await untilAborted(either, run(either));
	} finally {
		clearTimeout(timer);
		// Frees the connection of an answer whose body was not read.
		request.abort();
	}
}

/** The result of `work`, or the reason of `signal` as soon as it aborts, whatever `work` does. */
async function untilAborted<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
	const { promise: aborted, reject } = Promise.withResolvers<never>();
	const onAbort = () => reject(signal.reason);
	signal.addEventListener('abort', onAbort);
	// The event is over if the signal aborted while `work` was being started.
	if (signal.aborted) onAbort();
	try {
		return await Promise.race([work, aborted]);
	} finally {
		signal.removeEventListener('abort', onAbort);
	}
}

function waitFor(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve) => {
		const timer = setTimeout(done, Math.min(ms, MAX_TIMER_MS));
		signal.addEventListener('abort', done);
		function done() {
			clearTimeout(timer);
			signal.removeEventListener('abort', done);
			resolve();
		}
	});
}
