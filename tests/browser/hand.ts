// Moves the globe by a hand whose times are exact, and records what the globe does.
import type { Page } from 'puppeteer-core';
import { globeRadius } from '../../src/lib/globe/view.ts';

export type Pointer = 'mouse' | 'finger';
type Point = readonly [x: number, y: number];

/** One picture of the globe. Times in milliseconds, of the clock by which the browser shows frames. */
export interface Frame {
	readonly at: number;
	readonly lng: number;
	readonly lat: number;
	readonly zoom: number;
	readonly bearing: number;
}

export interface Recording {
	readonly frames: readonly Frame[];
	/** Movements of the map that have begun, and that have ended. */
	readonly started: number;
	readonly ended: number;
}

/** Records every frame from now on, until the next call. */
export async function record(page: Page): Promise<() => Promise<Recording>> {
	await page.evaluate(() => {
		const map = window.__ventusMap;
		if (!map) throw new Error('no map');
		const recording = { frames: [] as object[], started: 0, ended: 0 };
		const isFirst = !Reflect.has(window, 'recording');
		Object.assign(window, { recording });
		if (!isFirst) return;
		const current = () => Reflect.get(window, 'recording') as typeof recording;
		map.on('movestart', () => current().started++);
		map.on('moveend', () => current().ended++);
		map.on('render', () => {
			const { lng, lat } = map.getCenter();
			const at = Number(document.timeline.currentTime);
			current().frames.push({ at, lng, lat, zoom: map.getZoom(), bearing: map.getBearing() });
		});
	});
	return () => page.evaluate(() => Reflect.get(window, 'recording') as Recording);
}

/**
 * From now on the clock of the page goes by the frames: each comes 16 ms after the one before,
 * however long the computer took to draw it. Speeds then depend only on what the globe does. On
 * the real clock a frame bears the time at which the browser began with it, and shows a hand of some
 * moments later or earlier. If the computer is busy, that is as much as the frames are apart.
 *
 * Holds for frames, timers and `performance.now()`, until the page is loaded again.
 */
export function steadyClock(page: Page): Promise<void> {
	return page.evaluate(() => {
		const real = {
			frame: window.requestAnimationFrame.bind(window),
			cancelFrame: window.cancelAnimationFrame.bind(window),
			cancelTimer: window.clearTimeout.bind(window)
		};
		// Whole milliseconds, so that no rounding decides whether a time has come.
		let now = Math.ceil(performance.now());
		let last = 0;
		let frames = new Map<number, FrameRequestCallback>();
		const timers = new Map<number, { readonly at: number; readonly act: () => void }>();
		// Below 0, unlike those that the browser gave before.
		const add = <Item>(all: Map<number, Item>, item: Item) => {
			all.set(--last, item);
			return last;
		};

		performance.now = () => now;
		Object.defineProperty(document.timeline, 'currentTime', { get: () => now });
		window.requestAnimationFrame = (callback) => add(frames, callback);
		window.cancelAnimationFrame = (id) => {
			if (!frames.delete(id)) real.cancelFrame(id);
		};
		const setTimer = (act: (...given: unknown[]) => void, ms = 0, ...given: unknown[]) =>
			add(timers, { at: now + ms, act: () => act(...given) });
		window.setTimeout = setTimer as typeof window.setTimeout;
		window.clearTimeout = ((id?: number) => {
			if (!timers.delete(Number(id))) real.cancelTimer(id);
		}) as typeof window.clearTimeout;

		const goOn = () => {
			real.frame(goOn);
			now += 16;
			const due = [...timers].filter(([, { at }]) => at <= now);
			for (const [id, { act }] of due.toSorted(([, a], [, b]) => a.at - b.at)) {
				// Not if another one has cancelled it.
				if (timers.delete(id)) act();
			}
			const all = frames;
			frames = new Map();
			for (const callback of all.values()) callback(now);
		};
		real.frame(goOn);
	});
}

/** Waits on the clock of the page. */
export function pass(page: Page, ms: number): Promise<void> {
	return page.evaluate((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)), ms);
}

export interface Gesture {
	/** Where the hand presses, in pixels from the left and the top of the window. */
	readonly from: Point;
	/** In pixels per second. */
	readonly speed: Point;
	/** How long the hand moves, in milliseconds. */
	readonly moving: number;
	/** How long it rests before it lets go, in milliseconds. */
	readonly resting?: number;
	/**
	 * Whether the page hears of letting go only after the whole movement was drawn. Then the place where
	 * the globe is let go is always the same. Otherwise the last part may still be to be drawn.
	 */
	readonly allDrawn?: boolean;
	/** How it lets go of the globe. `never` keeps it in the hand. */
	readonly ending?: 'let go' | 'unnoticed' | 'never';
}

/**
 * Presses, moves evenly with one event for each frame, rests and lets go. The events are made in the
 * page and say at what time the hand was where, as those of a real hand do: how long the ones of the
 * driver take on their way is not known. Returns when the page heard that the hand let go, where it
 * was, and how many frames were recorded by then. Only this number says which frame came first after
 * it: a frame bears the time at which the browser began with it, which can be before.
 */
export function gesture(page: Page, pointer: Pointer, gesture: Gesture) {
	return page.evaluate(
		async (pointer, { from, speed, moving, resting = 0, allDrawn, ending = 'let go' }) => {
			const canvas = window.__ventusMap?.getCanvas();
			if (!canvas) throw new Error('no map');
			const sendAt = (timeStamp: number, event: Event) => {
				Object.defineProperty(event, 'timeStamp', { value: timeStamp });
				canvas.dispatchEvent(event);
			};
			const send = (
				at: number,
				kind: 'down' | 'move' | 'up',
				[clientX, clientY]: Point,
				buttons = 1
			) => {
				const common = { bubbles: true, cancelable: true };
				if (pointer === 'mouse') {
					const init = { ...common, buttons, clientX, clientY };
					sendAt(at, new MouseEvent(`mouse${kind}`, init));
					return;
				}
				const name = { down: 'touchstart', move: 'touchmove', up: 'touchend' }[kind];
				const touch = new Touch({ identifier: 1, target: canvas, clientX, clientY });
				const touches = kind === 'up' ? [] : [touch];
				const init = { ...common, touches, targetTouches: touches, changedTouches: [touch] };
				sendAt(at, new TouchEvent(name, init));
			};
			const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
			const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
			const place = (ms: number): Point => [
				from[0] + (speed[0] * ms) / 1000,
				from[1] + (speed[1] * ms) / 1000
			];

			await frame();
			const start = performance.now();
			send(start, 'down', from);
			let ms = 0;
			while (ms < moving) {
				await frame();
				ms = Math.min(performance.now() - start, moving);
				send(start + ms, 'move', place(ms));
			}
			if (allDrawn) await frame();
			const [to, at] = [place(ms), start + ms + Math.max(resting, 4)];
			await wait(at - performance.now());
			const { frames = [] } = (Reflect.get(window, 'recording') ?? {}) as { frames?: object[] };
			const drawn = frames.length;
			if (ending === 'let go') send(at, 'up', to, 0);
			// As after letting go outside the window: the next that the page hears has no button pressed.
			if (ending === 'unnoticed') send(at, 'move', [to[0] + 5, to[1]], 0);
			return { at: performance.now(), to, drawn };
		},
		pointer,
		gesture
	);
}

export type Arrow = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';
/** What a finger does to a key, and how many milliseconds after the beginning. */
export type Stroke = readonly [ms: number, does: 'press' | 'repeat' | 'release', key: Arrow];

/** Presses and releases keys at exact times. Returns when it did that, by the clock of the page. */
export function strike(page: Page, strokes: readonly Stroke[]): Promise<number[]> {
	return page.evaluate(async (strokes) => {
		const start = performance.now();
		const times: number[] = [];
		for (const [ms, does, key] of strokes) {
			const left = start + ms - performance.now();
			if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
			const init = { key, code: key, bubbles: true, cancelable: true, repeat: does === 'repeat' };
			const event = new KeyboardEvent(does === 'release' ? 'keyup' : 'keydown', init);
			Object.defineProperty(event, 'timeStamp', { value: performance.now() });
			window.__ventusMap?.getCanvas().dispatchEvent(event);
			times.push(performance.now());
		}
		return times;
	}, strokes);
}

/** A key that is held, with the repetitions of the system. */
export function hold(key: Arrow, ms: number): Stroke[] {
	const repeats: Stroke[] = [];
	for (let at = 400; at < ms; at += 32) repeats.push([at, 'repeat', key]);
	return [[0, 'press', key], ...repeats, [ms, 'release', key]];
}

/** Two fingers beside each other move apart from `spread[0]` to `spread[1]` pixels around a place, and by `way`. */
export function pinch(
	page: Page,
	middle: Point,
	spread: Point,
	moving: number,
	way: Point = [0, 0]
): Promise<void> {
	return page.evaluate(
		async ([x, y], [narrow, wide], moving, way) => {
			const canvas = window.__ventusMap?.getCanvas();
			if (!canvas) throw new Error('no map');
			const send = (name: string, width: number, fingers: number, part: number) => {
				const clientY = y + way[1] * part;
				const touches = [-1, 1].map(
					(side, identifier) =>
						new Touch({
							identifier,
							target: canvas,
							clientX: x + way[0] * part + (side * width) / 2,
							clientY
						})
				);
				const left = touches.slice(0, fingers);
				canvas.dispatchEvent(
					new TouchEvent(name, {
						bubbles: true,
						cancelable: true,
						touches: left,
						targetTouches: left,
						changedTouches: touches
					})
				);
			};
			const start = performance.now();
			send('touchstart', narrow, 2, 0);
			for (let part = 0; part < 1;) {
				await new Promise((resolve) => requestAnimationFrame(resolve));
				part = Math.min(1, (performance.now() - start) / moving);
				send('touchmove', narrow + (wide - narrow) * part, 2, part);
			}
			send('touchend', wide, 0, 1);
		},
		middle,
		spread,
		moving,
		way
	);
}

/** Waits until the globe has drawn no frame for half a second. */
export function atRest(page: Page): Promise<void> {
	return page.evaluate(async () => {
		const map = window.__ventusMap;
		if (!map) throw new Error('no map');
		let last = performance.now();
		const subscription = map.on('render', () => (last = performance.now()));
		while (performance.now() - last < 500) await new Promise((resolve) => setTimeout(resolve, 50));
		subscription.unsubscribe();
	});
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** The short way round, also over 180 degrees. */
export const turn = (from: number, to: number) => ((((to - from) % 360) + 540) % 360) - 180;

export interface Step {
	/** When the second of the two frames was shown. */
	readonly at: number;
	readonly ms: number;
	/** How far the middle of the map moved, in pixels. */
	readonly east: number;
	readonly north: number;
	/** In pixels per second. */
	readonly speed: number;
	/** The same in degrees per second, which a zoom does not change. */
	readonly turned: number;
}

/** What happened from each frame to the next. */
export function steps(frames: readonly Frame[]): Step[] {
	return frames.slice(1).map((to, i) => {
		const from = frames[i] as Frame;
		const radius = globeRadius(from.zoom, from.lat);
		const [lng, lat] = [turn(from.lng, to.lng) * Math.cos(radians(from.lat)), to.lat - from.lat];
		const [east, north] = [radians(lng) * radius, radians(lat) * radius];
		const ms = to.at - from.at;
		return {
			at: to.at,
			ms,
			east,
			north,
			speed: (Math.hypot(east, north) * 1000) / ms,
			turned: (Math.hypot(lng, lat) * 1000) / ms
		};
	});
}
