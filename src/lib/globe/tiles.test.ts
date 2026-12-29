// @vitest-environment jsdom
// When the detailed map counts as missing, and when it is asked for again. With a real map:
// tests/browser/globe-fallback.browser.ts.
import type { Map as GlobeMap } from 'maplibre-gl';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { watchTiles } from './tiles';

const URL = 'https://tiles.test/planet';
const LOADED = { latestFeatureIndex: {} };
const EMPTY = { tileID: { canonical: { x: 1, y: 0, z: 1 } } };

/** Only what the watch uses of the map. */
class FakeMap {
	readonly #listeners = new Map<string, Set<(event: object) => void>>();
	readonly setUrl = vi.fn();
	readonly refreshTiles = vi.fn();
	/** Whether all tiles in view are loaded or have failed. */
	allDone = true;

	on(event: string, listener: (event: object) => void) {
		this.#listeners.set(event, (this.#listeners.get(event) ?? new Set()).add(listener));
	}
	off(event: string, listener: (event: object) => void) {
		this.#listeners.get(event)?.delete(listener);
	}
	fire(event: 'sourcedata' | 'error', data: object, sourceId = 'tiles') {
		for (const listener of [...(this.#listeners.get(event) ?? [])]) listener({ sourceId, ...data });
	}
	isSourceLoaded() {
		return this.allDone;
	}
	getSource(id: string) {
		return id === 'tiles' ? { setUrl: this.setUrl } : undefined;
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

test('a missing map is asked for every 60 seconds, and only an answer reaches the source', async () => {
	const { map } = watch();
	map.fire('error', {});
	await vi.advanceTimersByTimeAsync(59_999);
	expect(ask).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(1);
	expect(ask).toHaveBeenCalledExactlyOnceWith(URL, expect.objectContaining({ cache: 'no-store' }));
	ask.mockRejectedValueOnce(new TypeError('no network'));
	await vi.advanceTimersByTimeAsync(60_000);
	expect(ask).toHaveBeenCalledTimes(2);
	expect(map.setUrl).not.toHaveBeenCalled();

	ask.mockImplementation(async () => new Response('{}'));
	await vi.advanceTimersByTimeAsync(60_000);
	expect(map.setUrl).toHaveBeenCalledExactlyOnceWith(URL);
});

test('tiles that failed are asked for by name, because setUrl does not load them again', async () => {
	const { map } = watch();
	map.fire('error', { tile: EMPTY });
	ask.mockImplementation(async () => new Response('{}'));

	await vi.advanceTimersByTimeAsync(60_000);

	expect(map.refreshTiles).toHaveBeenCalledExactlyOnceWith('tiles', [{ x: 1, y: 0, z: 1 }]);
	expect(map.setUrl).not.toHaveBeenCalled();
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
	expect(map.setUrl).not.toHaveBeenCalled();
});
