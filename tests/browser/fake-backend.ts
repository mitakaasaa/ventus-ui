// Stands in for ventus-meteo: answers from the saved network, or from a small one that a test gives.
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const FIXTURES = fileURLToPath(new URL('../fixtures/network-2026-12-29/', import.meta.url));

export type Row = Readonly<Record<string, unknown>> & { readonly station: string };

export interface Network {
	readonly sources: readonly object[];
	/** Sorted by `station`, bytewise, as the backend sorts them. */
	readonly stations: readonly Row[];
	readonly current: readonly Row[];
}

export type Behaviour =
	| { readonly kind: 'answer' }
	| { readonly kind: 'fail'; readonly status: number }
	/** 429, as above 60 requests a minute. */
	| { readonly kind: 'limit'; readonly retryAfterSecs: number }
	/** Takes the request and never answers it. */
	| { readonly kind: 'silent' };

export interface FakeBackend {
	readonly url: string;
	/** Path and query of every request so far, in order, whatever the answer was. */
	readonly requests: readonly string[];
	/** Counts from the next request on. */
	behaviour: Behaviour;
	stop(): Promise<void>;
}

async function readSaved<T>(file: string): Promise<T[]> {
	const packed = await Bun.file(FIXTURES + file).bytes();
	const page = JSON.parse(new TextDecoder().decode(Bun.gunzipSync(packed))) as { data: T[] };
	return page.data;
}

async function readPages(kind: 'stations' | 'current'): Promise<Row[]> {
	const files = (await readdir(FIXTURES)).filter((name) => name.startsWith(`${kind}-`)).toSorted();
	return (await Promise.all(files.map((file) => readSaved<Row>(file)))).flat();
}

let saved: Promise<Network> | undefined;

/** The network of 2026-12-29. Read once: it is 11 MB of JSON. */
export function savedNetwork(): Promise<Network> {
	saved ??= Promise.all([
		readSaved<object>('sources.json.gz'),
		readPages('stations'),
		readPages('current')
	]).then(([sources, stations, current]) => ({ sources, stations, current }));
	return saved;
}

function refuse(status: number, error: string, headers?: Record<string, string>): Response {
	return Response.json({ error }, { status, headers });
}

function pageOf(rows: readonly Row[], query: URLSearchParams, extra: object): Response {
	// Better an error than an answer that silently ignores what was asked for.
	const unknown = [...query.keys()].find((name) => name !== 'after' && name !== 'limit');
	if (unknown) return refuse(400, `the fake backend does not know the parameter \`${unknown}\``);
	const limit = Number(query.get('limit') ?? '100');
	if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
		return refuse(400, '`limit` must be in 1..=1000');
	}
	const after = query.get('after');
	const found = after === null ? 0 : rows.findIndex((row) => row.station > after);
	const start = found === -1 ? rows.length : found;
	const data = rows.slice(start, start + limit);
	return Response.json({
		data,
		...extra,
		// Also filled on the last page: only `has_more` says that there is no other.
		next_after: data.at(-1)?.station ?? after,
		has_more: start + limit < rows.length
	});
}

/** Starts on a free port of 127.0.0.1. */
export function startFakeBackend(
	network: Network,
	behaviour: Behaviour = { kind: 'answer' }
): FakeBackend {
	const requests: string[] = [];

	function answer(url: URL): Response {
		switch (url.pathname) {
			case '/v1/sources':
				return Response.json({ data: network.sources });
			case '/v1/stations':
				return pageOf(network.stations, url.searchParams, {});
			case '/v1/current':
				return pageOf(network.current, url.searchParams, { missing: [] });
			default:
				return refuse(404, 'not found');
		}
	}

	const server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		// Otherwise Bun would end the silence itself after 10 seconds.
		idleTimeout: 0,
		fetch(request) {
			const url = new URL(request.url);
			requests.push(url.pathname + url.search);
			const now = backend.behaviour;
			switch (now.kind) {
				case 'answer':
					return answer(url);
				case 'fail':
					return refuse(now.status, 'told to fail by the test');
				case 'limit':
					return refuse(429, 'too many requests', { 'retry-after': String(now.retryAfterSecs) });
				case 'silent':
					return new Promise<Response>(() => {});
				default:
					return now satisfies never;
			}
		}
	});

	const backend: FakeBackend = {
		url: server.url.origin,
		requests,
		behaviour,
		stop: () => server.stop(true)
	};
	return backend;
}
