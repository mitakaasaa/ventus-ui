// @vitest-environment jsdom
// When the detailed map counts as missing, and when it is asked for again. With a real map:
// tests/browser/globe-fallback.browser.ts.
import type { Map as GlobeMap } from 'maplibre-gl';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { isWholeTile, watchTiles } from './tiles';

const URL = 'https://tiles.test/planet';
const SOURCE = { type: 'vector', url: URL };
const LOADED = { latestFeatureIndex: {} };
const EMPTY = {};
const TILE_JSON = { tiles: ['https://tiles.test/{z}/{x}/{y}.pbf'], minzoom: 0 };
/** A layer of two bytes. */
const TILE = new Uint8Array([0x1a, 2, 0x78, 2]);
/** The tiles in view. */
const IN_VIEW = ['https://tiles.test/1/0/0.pbf', 'https://tiles.test/1/1/0.pbf'];

/** Only what the watch uses of the map. */
class FakeMap {
	readonly #listeners = new Map<string, Set<(event: object) => void>>();
	/** Called when the source is made anew, which loads its tiles again. */
	readonly addSource = vi.fn();
	readonly removeSource = vi.fn();
	/** Whether all tiles in view are loaded or have failed. */
	allDone = true;

	on(event: string, listener: (event: object) => void) {
		this.#listeners.set(event, (this.#listeners.get(event) ?? new Set()).add(listener));
	}
	off(event: string, listener: (event: object) => void) {
		this.#listeners.get(event)?.delete(listener);
	}
	fire(
		event: 'sourcedata' | 'sourcedataloading' | 'sourcedataabort' | 'error',
		data: object,
		sourceId = 'tiles'
	) {
		for (const listener of [...(this.#listeners.get(event) ?? [])]) listener({ sourceId, ...data });
	}
	isSourceLoaded() {
		return this.allDone;
	}
	getStyle() {
		return { layers: [], sources: { tiles: SOURCE } };
	}
	getPixelRatio() {
		return 1;
	}
	coveringTiles() {
		return [0, 1].map((x) => ({
			canonical: { url: ([address]: string[]) => address?.replace('{z}/{x}/{y}', `1/${x}/0`) }
		}));
	}
}

const ask = vi.fn<typeof fetch>();
let hidden = false;
let stop: () => void;

function watch() {
	const map = new FakeMap();
	const onchange = vi.fn();
	stop = watchTiles(map as unknown as GlobeMap, URL, onchange);
	return { map, onchange };
}

/** From now on the server has the TileJSON, and `tile` answers for each tile. */
function answerTileJson(tile: (address: string) => Response | Promise<Response>) {
	ask.mockImplementation(async (address) =>
		address === URL ? Response.json(TILE_JSON) : tile(String(address))
	);
}

function setHidden(value: boolean) {
	hidden = value;
	document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal('fetch', ask);
	ask.mockImplementation(async () => new Response('', { status: 500 }));
	hidden = false;
	vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
});
afterEach(() => {
	stop();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	ask.mockReset();
});

test('the map is missing after 10 seconds without an answer, not before', () => {
	const { onchange } = watch();

	vi.advanceTimersByTime(9_999);
	expect(onchange).not.toHaveBeenCalled();
	vi.advanceTimersByTime(1);
	expect(onchange).toHaveBeenCalledExactlyOnceWith(true);
});

test('time in a hidden tab does not count, because the map loads nothing in it', () => {
	const { onchange } = watch();
	vi.advanceTimersByTime(4_000);
	setHidden(true);
	vi.advanceTimersByTime(100_000);
	setHidden(false);

	vi.advanceTimersByTime(5_999);
	expect(onchange).not.toHaveBeenCalled();
	vi.advanceTimersByTime(1);
	expect(onchange).toHaveBeenCalledExactlyOnceWith(true);
});

test('the map is missing at once if its TileJSON fails', () => {
	const { map, onchange } = watch();
	map.fire('error', {});
	expect(onchange).toHaveBeenCalledExactlyOnceWith(true);
});

test.each([
	['fails', 'error', EMPTY],
	['does not exist', 'sourcedata', EMPTY]
] as const)(
	'a first tile that %s counts only when no other is on its way',
	(_what, event, tile) => {
		const { map, onchange } = watch();
		map.allDone = false;
		map.fire(event, { tile });
		expect(onchange).not.toHaveBeenCalled();

		map.allDone = true;
		map.fire(event, { tile });
		expect(onchange).toHaveBeenCalledExactlyOnceWith(true);
	}
);

test('errors and data of other sources change nothing', () => {
	const { map, onchange } = watch();
	map.fire('error', {}, 'stations');
	map.fire('sourcedata', { tile: LOADED }, 'stations');
	expect(onchange).not.toHaveBeenCalled();
	vi.advanceTimersByTime(10_000);
	expect(onchange).toHaveBeenCalledExactlyOnceWith(true);
});

test('after the first tile neither time nor a failed tile makes the map missing', () => {
	const { map, onchange } = watch();
	map.fire('sourcedata', { tile: LOADED });
	map.fire('error', { tile: EMPTY });
	vi.advanceTimersByTime(200_000);

	expect(onchange).not.toHaveBeenCalled();
	expect(ask).not.toHaveBeenCalled();
});

test('a missing map is asked for every 60 seconds, and only tiles in reach change the map', async () => {
	const { map } = watch();
	map.fire('error', {});
	await vi.advanceTimersByTimeAsync(59_999);
	expect(ask).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(1);
	expect(ask).toHaveBeenCalledExactlyOnceWith(URL, expect.objectContaining({ cache: 'reload' }));
	ask.mockRejectedValueOnce(new TypeError('no network'));
	await vi.advanceTimersByTimeAsync(60_000);
	expect(ask).toHaveBeenCalledTimes(2);
	expect(map.addSource).not.toHaveBeenCalled();

	answerTileJson(() => new Response(TILE));
	await vi.advanceTimersByTimeAsync(60_000);
	expect(map.addSource).toHaveBeenCalledExactlyOnceWith('tiles', SOURCE);
});

test.each<[string, () => Response | Promise<Response>]>([
	['fail', () => new Response('', { status: 500 })],
	['do not exist', () => new Response('', { status: 404 })],
	['are empty', () => new Response('')],
	['break off', () => new Response(TILE.subarray(0, 3))],
	['cannot be reached', () => Promise.reject(new TypeError('no network'))]
])('an attempt whose tiles %s leaves the map alone', async (_what, tile) => {
	const { map } = watch();
	map.fire('error', {});
	answerTileJson(tile);

	await vi.advanceTimersByTimeAsync(120_000);

	expect(ask.mock.calls.map(([address]) => address)).toEqual([URL, ...IN_VIEW, URL, ...IN_VIEW]);
	expect(map.addSource).not.toHaveBeenCalled();
});

test.each([
	['is no JSON', 'nonsense'],
	['names no tiles', '{"tiles":[]}']
])('an attempt whose TileJSON %s leaves the map alone and is repeated', async (_what, text) => {
	const { map } = watch();
	map.fire('error', {});
	ask.mockImplementation(async () => new Response(text));
	await vi.advanceTimersByTimeAsync(120_000);
	expect(ask).toHaveBeenCalledTimes(2);
	expect(map.addSource).not.toHaveBeenCalled();
});

test('one tile within reach is enough', async () => {
	const { map } = watch();
	map.fire('error', {});
	answerTileJson((address) => new Response(TILE, { status: address === IN_VIEW[1] ? 200 : 500 }));
	await vi.advanceTimersByTimeAsync(60_000);
	expect(map.addSource).toHaveBeenCalledOnce();
});

test('a tile that arrives while others have failed loads all anew once, before the outlines go', () => {
	const { map, onchange } = watch();
	map.fire('error', { tile: EMPTY });
	map.fire('sourcedata', { tile: LOADED });
	expect(map.addSource).toHaveBeenCalledOnce();
	expect(onchange.mock.calls).toEqual([[true]]);

	// One of them fails every time.
	map.allDone = false;
	map.fire('error', { tile: EMPTY });
	map.fire('sourcedata', { tile: LOADED });
	expect(map.addSource).toHaveBeenCalledOnce();
	expect(onchange.mock.calls).toEqual([[true], [false]]);
});

test('if the tiles fail again after they were loaded anew, the next arrival loads them once more', () => {
	const { map, onchange } = watch();
	map.fire('error', { tile: EMPTY });
	map.fire('sourcedata', { tile: LOADED });
	map.fire('error', { tile: EMPTY });
	map.fire('sourcedata', { tile: LOADED });
	expect(map.addSource).toHaveBeenCalledTimes(2);
	expect(onchange.mock.calls).toEqual([[true]]);
});

describe('when tiles arrive while others are still without an answer', () => {
	const slow = {};
	const other = {};

	function arriveLate() {
		const watched = watch();
		watched.map.allDone = false;
		watched.map.fire('sourcedataloading', { tile: slow });
		watched.map.fire('sourcedataloading', { tile: other });
		vi.advanceTimersByTime(10_000);
		watched.map.fire('sourcedata', { tile: LOADED });
		expect(watched.onchange.mock.calls).toEqual([[true], [false]]);
		return watched;
	}

	test('those get 10 more seconds, then all are loaded anew', () => {
		const { map, onchange } = arriveLate();
		map.fire('sourcedata', { tile: Object.assign(slow, LOADED) });
		// Fails at last, which leaves its place empty.
		map.fire('error', { tile: other });
		vi.advanceTimersByTime(9_999);
		expect(map.addSource).not.toHaveBeenCalled();

		vi.advanceTimersByTime(1);
		expect(map.addSource).toHaveBeenCalledOnce();
		expect(onchange.mock.calls).toEqual([[true], [false], [true]]);

		map.fire('sourcedata', { tile: LOADED });
		expect(onchange.mock.lastCall).toEqual([false]);
	});

	test('nothing is loaded anew if they arrive or are no longer needed', () => {
		const { map, onchange } = arriveLate();
		map.fire('sourcedataloading', { tile: {} });
		map.fire('sourcedata', { tile: Object.assign(slow, LOADED) });
		map.fire('sourcedataabort', { tile: other });
		vi.advanceTimersByTime(200_000);
		expect(map.addSource).not.toHaveBeenCalled();
		expect(onchange).toHaveBeenCalledTimes(2);
	});
});

test('a hidden tab does not ask', async () => {
	const { map } = watch();
	map.fire('error', {});
	setHidden(true);
	await vi.advanceTimersByTimeAsync(600_000);
	expect(ask).not.toHaveBeenCalled();

	setHidden(false);
	await vi.advanceTimersByTimeAsync(60_000);
	expect(ask).toHaveBeenCalledOnce();
});

test('tiles that come after all are reported once and end the attempts', async () => {
	const { map, onchange } = watch();
	map.fire('error', {});
	map.fire('sourcedata', { tile: LOADED });
	map.fire('sourcedata', { tile: LOADED });

	expect(onchange.mock.calls).toEqual([[true], [false]]);
	await vi.advanceTimersByTimeAsync(200_000);
	expect(ask).not.toHaveBeenCalled();
});

test('leaving during an attempt aborts it and starts no other', async () => {
	const { map } = watch();
	map.fire('error', {});
	let signal: AbortSignal | null | undefined;
	ask.mockImplementation((_url, init) => {
		signal = init?.signal;
		return new Promise((_resolve, reject) => {
			signal?.addEventListener('abort', () => reject(signal?.reason));
		});
	});
	await vi.advanceTimersByTimeAsync(60_000);
	expect(signal?.aborted).toBe(false);

	stop();

	expect(signal?.aborted).toBe(true);
	await vi.advanceTimersByTimeAsync(200_000);
	expect(ask).toHaveBeenCalledOnce();
	expect(map.addSource).not.toHaveBeenCalled();
});

describe('isWholeTile', () => {
	// The length 300 takes two bytes: 0xac 0x02.
	const long = new Uint8Array([0x1a, 0xac, 0x02, ...new Uint8Array(300)]);

	test.each([
		['one layer', TILE],
		['a layer with a long length', long],
		['two layers', new Uint8Array([...long, ...TILE])]
	])('accepts %s', (_what, bytes) => {
		expect(isWholeTile(bytes)).toBe(true);
	});

	test.each([
		['nothing', new Uint8Array()],
		['a layer without its last byte', long.subarray(0, -1)],
		['a second layer without its content', new Uint8Array([...long, 0x1a, 5])],
		['a layer without its length', new Uint8Array([...TILE, 0x1a])],
		['a length without its end', long.subarray(0, 2)],
		['a number where a layer should be', new Uint8Array([...TILE, 0x18, 5])],
		['a page of text', new TextEncoder().encode('<!doctype html><title>Sign in</title>')]
	])('refuses %s', (_what, bytes) => {
		expect(isWholeTile(bytes)).toBe(false);
	});
});
