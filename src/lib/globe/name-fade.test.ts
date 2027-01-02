// When names go and come, and how fast, on a stand-in for the map and the flywheel with a clock of its
// own. The real ones are in tests/browser/name-fade.browser.ts.
import type { Map as GlobeMap } from 'maplibre-gl';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { NameFade, type Turning } from './name-fade';

/** One frame, in milliseconds. */
const FRAME = 16;

class FakeMap {
	readonly opacities = new Map<string, unknown>();
	readonly setPaintProperty = vi.fn((layer: string, property: string, value: unknown) => {
		expect(property).toBe('text-opacity');
		this.opacities.set(layer, value);
	});
	readonly place = vi.fn(() => true);
	/** The names of each tile. Both layers have their own, or none. */
	readonly tiles = new Map<string, Record<string, object>>([['one', { places: {} }]]);
	readonly style = {
		_updatePlacement: this.place as (...given: unknown[]) => boolean,
		getLayer: (layer: string) => layer,
		tileManagers: {
			tiles: {
				getRenderableIds: () => [...this.tiles.keys()],
				getTileByID: (id: string) => ({ getBucket: (layer: string) => this.tiles.get(id)?.[layer] })
			}
		}
	};
	readonly #listeners = new Map<string, () => void>();
	#tasks = new Map<number, () => void>();
	#last = 0;

	on(event: string, listener: () => void) {
		this.#listeners.set(event, listener);
		return { unsubscribe: () => this.#listeners.delete(event) };
	}
	_requestRenderFrame(task: () => void): number {
		this.#tasks.set(++this.#last, task);
		return this.#last;
	}
	_cancelRenderFrame(id: number): void {
		this.#tasks.delete(id);
	}

	/** Whether somebody waits for a frame, or listens to the map. */
	get isWatched(): boolean {
		return this.#tasks.size > 0 || this.#listeners.size > 0;
	}
	get wantsFrame(): boolean {
		return this.#tasks.size > 0;
	}
	draw(moves: boolean): void {
		const tasks = this.#tasks;
		this.#tasks = new Map();
		for (const task of tasks.values()) task();
		if (moves) this.#listeners.get('move')?.();
		this.style._updatePlacement('camera');
		this.#listeners.get('render')?.();
	}
}

beforeEach(() => {
	vi.useFakeTimers({ now: 0 });
	vi.stubGlobal('document', { timeline: { currentTime: null } });
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const REST: Turning = { held: false, turned: false, driven: false, restsIn: 0 };
const PRESSED: Turning = { ...REST, held: true };
const DRAGGED: Turning = { ...REST, held: true, turned: true };
const GLIDING: Turning = { ...REST, restsIn: 2_000 };
const DRIVEN: Turning = { ...REST, driven: true };

function start(reducedMotion = false) {
	const map = new FakeMap();
	const turning = { ...REST };
	const fade = new NameFade(map as unknown as GlobeMap, turning, {
		reducedMotion: () => reducedMotion
	});
	const now = () => {
		const [places = 1, continents = 1] = [
			map.opacities.get('places'),
			map.opacities.get('continents')
		];
		expect(places).toBe(continents);
		return Number(places);
	};
	/** Draws for a time, if the globe moves or a frame was asked for. The opacity in each frame. */
	const frames = (ms: number, moves = false) => {
		const all: number[] = [];
		for (let left = ms; left > 0; left -= FRAME) {
			vi.advanceTimersByTime(FRAME);
			if (!moves && !map.wantsFrame) continue;
			map.draw(moves);
			all.push(now());
		}
		return all;
	};
	const become = (state: Turning) => void Object.assign(turning, state);
	return { map, turning, fade, now, frames, become };
}

/** How many frames until the goal is reached. */
const length = (all: readonly number[], goal: number) => all.indexOf(goal) + 1;
/** The largest difference from one frame to the next. */
const largestStep = (all: readonly number[]) =>
	Math.max(...all.slice(1).map((one, i) => Math.abs(one - (all[i] ?? NaN))));

test.each([
	['dragged', DRAGGED],
	['gliding for more than a second', GLIDING],
	['driven by a key', DRIVEN]
])('a globe that is %s loses its names evenly within 300 ms', (_name, state) => {
	const { frames, become } = start();
	become(state);

	const all = [1, ...frames(600, true)];

	expect((length(all, 0) - 1) * FRAME).toBe(304);
	expect(largestStep(all)).toBeCloseTo(FRAME / 300);
	expect(all).toEqual(all.toSorted((a, b) => b - a));
});

test.each([
	['at rest', REST],
	['pressed', PRESSED],
	['gliding for exactly a second', { ...REST, restsIn: 1_000 }],
	['turned by a short press', { ...REST, restsIn: 900 }]
])('a globe that is %s keeps its names, and no frame is asked for', (_name, state) => {
	const { map, frames, become } = start();
	become(state);

	expect(new Set(frames(600, true))).toEqual(new Set([1]));
	expect(map.setPaintProperty).not.toHaveBeenCalled();
	expect(map.wantsFrame).toBe(false);
});

test('names stay away until the glide is over within a second, and come back equally long', () => {
	const { turning, frames, now, become } = start();
	become({ ...GLIDING, restsIn: 1_001 });
	frames(600, true);
	expect(now()).toBe(0);

	turning.restsIn = 1_000;
	const all = [0, ...frames(600, true)];

	expect((length(all, 1) - 1) * FRAME).toBe(304);
	expect(largestStep(all)).toBeCloseTo(FRAME / 300);
});

test('while a hand rests nothing is drawn, and the names come back when it lets go', () => {
	const { map, fade, frames, now, become } = start();
	become(DRAGGED);
	frames(600, true);
	expect(frames(5_000)).toEqual([]);
	expect(now()).toBe(0);

	become(REST);
	fade.letGo();

	expect(frames(5_000).length * FRAME).toBe(304);
	expect(now()).toBe(1);
	expect(map.wantsFrame).toBe(false);
});

test('a globe that is caught without moving it has no names until it is let go', () => {
	const { fade, frames, now, become } = start();
	become(GLIDING);
	frames(100, true);
	const caughtAt = now();
	expect(caughtAt).toBeGreaterThan(0.5);

	become(PRESSED);
	expect(length(frames(600), 0)).toBeGreaterThan(5);
	expect(frames(2_000)).toEqual([]);

	become(REST);
	fade.letGo();
	frames(600);
	expect(now()).toBe(1);
});

test('a press while names come back lets them come', () => {
	const { frames, now, become } = start();
	become(GLIDING);
	frames(600, true);
	become(REST);
	frames(100, true);

	become(PRESSED);
	frames(600);

	expect(now()).toBe(1);
});

test('a fade that turns back goes on from where it is', () => {
	const { fade, frames, become } = start();
	become(DRAGGED);
	const out = frames(160, true);
	become(REST);
	fade.letGo();
	const back = frames(80);
	become(DRAGGED);
	const again = frames(80, true);

	expect(out.at(-1)).toBeCloseTo(1 - 160 / 300);
	const all = [...out, ...back, ...again];
	expect(largestStep(all)).toBeCloseTo(FRAME / 300);
	expect(Math.max(...back)).toBe(back.at(-1));
	expect(again.at(-1)).toBeLessThan(back.at(-1) ?? 0);
});

test('letting go of a resting globe draws nothing', () => {
	const { fade, frames } = start();
	fade.letGo();
	expect(frames(600)).toEqual([]);
});

test('with reduced motion names go and come in one frame', () => {
	const { fade, frames, become } = start(true);
	become(DRAGGED);
	expect(frames(64, true)).toEqual([0, 0, 0, 0]);
	become(REST);
	fade.letGo();
	expect(frames(64)).toEqual([1]);
});

test('the map places names only while they are seen', () => {
	const { map, fade, frames, become } = start();
	become(DRAGGED);
	const all = frames(600, true);
	const seen = all.filter((opacity) => opacity > 0).length;
	expect(seen).toBeGreaterThan(10);
	// Once more for the names that it does not know yet.
	expect(map.place).toHaveBeenCalledTimes(seen + 1);
	expect(all.length).toBeGreaterThan(seen + 10);
	// No other frame is wanted for names that are away.
	expect(map.style._updatePlacement()).toBe(false);

	map.place.mockClear();
	become(REST);
	fade.letGo();
	const back = frames(600);
	expect(map.place).toHaveBeenCalledTimes(back.length);
	expect(map.place).toHaveBeenLastCalledWith('camera');
	expect(map.style._updatePlacement()).toBe(true);
});

test('names of a tile that arrives while they are away are placed once', () => {
	const { map, frames, become } = start();
	become(DRAGGED);
	frames(600, true);
	map.place.mockClear();

	const arriving: Record<string, object>[] = [
		{ places: {} },
		{ places: {}, continents: {} },
		{ continents: {} }
	];
	for (const names of arriving) {
		map.tiles.set('two', names);
		frames(160, true);
		expect(map.place).toHaveBeenCalledOnce();
		map.place.mockClear();
	}
	// Nor does one without names, or one that comes back, need it.
	map.tiles.set('three', {});
	map.tiles.delete('two');
	frames(160, true);
	expect(map.place).not.toHaveBeenCalled();
});

test('stopping in the middle of a fade leaves nothing running', () => {
	const { map, fade, frames, become } = start();
	become(DRAGGED);
	frames(100, true);
	expect(map.wantsFrame).toBe(true);

	fade.stop();
	become(REST);
	fade.letGo();

	expect(map.isWatched).toBe(false);
});
