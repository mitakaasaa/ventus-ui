// How the globe turns by hand and by itself, in every frame that the browser draws. The physics alone
// is tested in src/lib/globe/flywheel.test.ts.
import type { Page } from 'puppeteer-core';
import { describe, expect } from 'vitest';
import { furthestLatitude, globeRadius } from '../../src/lib/globe/view.ts';
import { jump, MIDDLE, openGlobe, stationsDrawn, type Place } from './globe.ts';
import {
	atRest,
	gesture,
	pass,
	pinch,
	record,
	steadyClock,
	steps,
	turn,
	type Gesture,
	type Pointer,
	type Recording,
	type Step
} from './hand.ts';
import { FIRST_START, startFirefox, test, type Site } from './site.ts';
import { savedTiles } from './tiles.ts';

test.beforeAll(startFirefox, FIRST_START);

type Grab = 'direct' | 'heavy';
const GRABS: readonly Grab[] = ['direct', 'heavy'];
const HANDS = GRABS.flatMap((grab) =>
	(['mouse', 'finger'] as const).map((pointer): [Grab, Pointer] => [grab, pointer])
);

/** 1,600 pixels per second to the right, over the middle of the globe. */
const STRONG: Gesture = { from: [440, 430], speed: [1_600, 0], moving: 250 };
const START: Place = [5, 20];
/** A glide takes seconds, and most tests need several. */
const slow = { timeout: 120_000 };

function open(site: Site, grab: Grab, pointer: Pointer = 'mouse'): Promise<Page> {
	const input = pointer === 'finger' ? 'touch' : 'mouse';
	return openGlobe(site, { input }, `/globe?debug&grab=${grab}`);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const mean = (all: readonly Step[], what: 'speed' | 'turned' = 'speed') =>
	all.reduce((sum, step) => sum + step[what] * step.ms, 0) /
	all.reduce((sum, { ms }) => sum + ms, 0);
const isMoving = (page: Page) => page.evaluate(() => window.__ventusMap?.isMoving());

/** Records from before `action` until the globe rests. */
async function during<Result>(page: Page, action: () => Promise<Result>) {
	const read = await record(page);
	const result = await action();
	await atRest(page);
	const recording = await read();
	return { ...recording, result, steps: steps(recording.frames) };
}

/** What a gesture did, and what came `then`: before the hand let go, and after it. */
async function push(page: Page, pointer: Pointer, hand: Gesture, then?: () => Promise<void>) {
	const all = await during(page, async () => {
		const result = await gesture(page, pointer, hand);
		await then?.();
		return result;
	});
	const { at, drawn } = all.result;
	/** The step from the last frame in the hand to the first one after it. */
	const first = Math.max(0, drawn - 1);
	const after = all.steps.slice(first);
	const moving = after.filter(({ speed }) => speed > 0.5);
	const last = moving.at(-1);
	return {
		...all,
		before: all.steps.slice(0, first),
		after,
		/** The frames in which the globe still turned. */
		moving,
		/** For how long it did, in milliseconds. In the last frame it came to rest. */
		glided: last ? Math.max(0, last.at - last.ms - at) : 0,
		/** After how many milliseconds nothing was drawn any more, also no names or stations. */
		rested: (all.frames.at(-1)?.at ?? at) - at
	};
}

/** Each frame is at most as fast as the one before, except for rounding. */
function expectNoFaster(all: readonly Step[]): void {
	for (const [i, { speed }] of all.entries()) {
		const before = all[i - 1];
		if (before) expect(speed, `frame ${i}`).toBeLessThanOrEqual(before.speed * 1.03 + 1);
	}
}

/**
 * No frame takes more than this part of the speed, also not the first one after letting go. Counted for
 * frames of a 60th of a second: a longer one may take more.
 */
function expectSoftStop({ before, after }: Awaited<ReturnType<typeof push>>, most: number): void {
	const held = { ms: 1000 / 60, speed: mean(before.slice(-4)) };
	for (const [i, { ms, speed }] of after.entries()) {
		const last = after[i - 1] ?? held;
		// Slower than this, nobody sees a step.
		if (last.speed < 60) continue;
		const left = (speed / last.speed) ** (1000 / 60 / ((ms + last.ms) / 2));
		expect(1 - left, `frame ${i}, ${last.speed} to ${speed}`).toBeLessThan(most);
	}
}

function expectOneMovement({ started, ended }: Recording, name?: string): void {
	expect({ started, ended }, name).toEqual({ started: 1, ended: 1 });
}

/** The place on the globe that is at a point of the window. */
function placeAt(page: Page, point: readonly [x: number, y: number]): Promise<Place> {
	return page.evaluate(([x, y]) => {
		const map = window.__ventusMap;
		if (!map) throw new Error('no map');
		const { left, top } = map.getCanvas().getBoundingClientRect();
		const { lng, lat } = map.unproject([x - left, y - top]);
		return [lng, lat] as const;
	}, point);
}

/**
 * To 2 degrees, which is about 12 pixels at the first zoom level: MapLibre keeps north at the top rather
 * than the place exactly under the hand.
 */
function expectSamePlace(one: Place, other: Place): void {
	expect(Math.abs(turn(one[0], other[0]))).toBeLessThan(2);
	expect(Math.abs(one[1] - other[1])).toBeLessThan(2);
}

/** The display of ?debug, where the last line says how long the globe has moved. */
const DISPLAY = '.globe section:has(table)';

test.for(GRABS)(
	'a strong push glides for 3 to 8 seconds, a weak one shorter, and then nothing is drawn (%s)',
	slow,
	async (grab, { startSite }) => {
		const page = await open(await startSite(), grab);
		await jump(page, START);
		await page.click(`${DISPLAY} button`);
		const strong = await push(page, 'mouse', STRONG);
		expectOneMovement(strong);
		expectNoFaster(strong.after);
		expect(strong.glided).toBeGreaterThanOrEqual(3_000);
		expect(strong.rested).toBeLessThanOrEqual(8_000);
		// ?debug says: the last movement took as long as all together.
		const seconds = await page.$$eval(`${DISPLAY} tbody tr:last-child td`, (cells) =>
			cells.map((cell) => Number(cell.textContent))
		);
		expect(seconds[0]).toBeGreaterThan(3);
		expect(seconds[1]).toBe(seconds[0]);

		await jump(page, START);
		const weak = await push(page, 'mouse', { ...STRONG, speed: [250, 0] });
		expectOneMovement(weak);
		expectNoFaster(weak.after);
		expect(weak.glided).toBeGreaterThan(500);
		expect(weak.glided).toBeLessThan(strong.glided - 1_000);

		const read = await record(page);
		await wait(10_000);
		expect((await read()).frames).toEqual([]);
	}
);

test.for(HANDS)(
	'after a push the globe glides on until a press, and after a rest it does not (%s, %s)',
	slow,
	async ([grab, pointer], { startSite }) => {
		const page = await open(await startSite(), grab, pointer);
		await steadyClock(page);
		await jump(page, START);
		// Otherwise a finger would also scroll the page.
		const touchAction = await page.$eval(
			'.maplibregl-canvas-container',
			(element) => getComputedStyle(element).touchAction
		);
		expect(touchAction).toBe('none');

		const from = [600, 430] as const;
		const press: Gesture = { from, speed: [0, 0], moving: 0 };
		let pressedAt = 0;
		// A whole number of frames: the hand moves as far in the last one as in the others.
		const strong = await push(page, pointer, { ...STRONG, moving: 256 }, async () => {
			await pass(page, 400);
			pressedAt = (await gesture(page, pointer, press)).at;
		});
		expectOneMovement(strong);
		expectNoFaster(strong.after);
		// To the right: the globe shows what is further west.
		for (const { east } of strong.after) expect(east).toBeLessThanOrEqual(0.01);
		for (const { bearing } of strong.frames) expect(bearing).toBe(0);
		// Only the last frames: with a delay the globe is still getting faster when it is let go.
		const held = mean(strong.before.slice(-2));
		const first = mean(strong.after.slice(0, 2));
		expect(first / held).toBeGreaterThan(0.7);
		expect(first / held).toBeLessThan(1.3);
		expect(strong.glided).toBeGreaterThan(300);
		const still = strong.steps.filter((step) => step.at - step.ms > pressedAt);
		for (const { speed } of still) expect(speed).toBeLessThan(0.5);

		// Also when the globe is still far behind the hand.
		for (const hand of [STRONG, { ...STRONG, speed: [6_000, 0], moving: 60 } as const]) {
			await jump(page, START);
			const rested = await push(page, pointer, { ...hand, resting: 105 });
			expectOneMovement(rested);
			expectNoFaster(rested.after);
			expect(rested.glided).toBeLessThanOrEqual(100);
			// Without a delay at most the last way of the hand is still to be drawn.
			if (grab === 'direct') expect(rested.moving.length).toBeLessThanOrEqual(1);
		}

		await jump(page, START);
		await gesture(page, pointer, STRONG);
		await pass(page, 400);
		await gesture(page, pointer, { ...press, ending: 'never' });
		const grabbed = await placeAt(page, from);
		const { result, steps } = await during(page, () =>
			// Long enough to catch up.
			gesture(page, pointer, { from, speed: [300, 0], moving: 300, resting: 900 })
		);
		expectSamePlace(await placeAt(page, result.to), grabbed);
		// Nothing but the hand moves it.
		for (const { speed } of steps) expect(speed).toBeLessThan(1_000);
	}
);

describe('a zoom while the globe glides', () => {
	const zooms: Record<string, (page: Page) => Promise<unknown>> = {
		wheel: async (page) => {
			await page.mouse.move(640, 430);
			await page.mouse.wheel({ deltaY: -240 });
		},
		'button in': (page) => page.click('button[aria-label="Zoom in"]'),
		'button out': (page) => page.click('button[aria-label="Zoom out"]'),
		key: (page) => page.keyboard.press('+')
	};

	/** The globe goes on in its direction, slower and slower, and its size changes in small steps. */
	function expectNoJump(
		{ frames, steps }: { frames: Recording['frames']; steps: readonly Step[] },
		letGoAt: number
	): void {
		const after = steps.filter(({ at }) => at > letGoAt);
		for (const [i, { turned }] of after.entries()) {
			// MapLibre goes by the clock and not by the frames, so that its zoom is a little uneven.
			const before = after.slice(Math.max(0, i - 3), i);
			if (before.length < 3) continue;
			expect(turned, `${i}`).toBeLessThanOrEqual(mean(before, 'turned') * 1.1 + 2);
		}
		for (const [i, { zoom }] of frames.entries()) {
			expect(Math.abs(zoom - (frames[i - 1] ?? { zoom }).zoom)).toBeLessThan(0.5);
		}
	}

	test.for(GRABS)(
		'makes no jump by wheel, button or key (%s)',
		slow,
		async (grab, { startSite }) => {
			const page = await open(await startSite(), grab);
			for (const [name, zoom] of Object.entries(zooms)) {
				await jump(page, START, 2);
				await page.focus('canvas');
				let letGoAt = 0;
				const all = await during(page, async () => {
					letGoAt = (await gesture(page, 'mouse', STRONG)).at;
					await wait(300);
					await zoom(page);
				});

				expectNoJump(all, letGoAt);
				const [first, last] = [all.frames[0], all.frames.at(-1)];
				expect(Math.abs((last?.zoom ?? NaN) - (first?.zoom ?? NaN)), name).toBeGreaterThan(0.2);
				expect(all.started, name).toBe(all.ended);
				expect(await isMoving(page), name).toBe(false);
			}

			// At the highest level there is nothing to zoom. There the map is flat, and moved in another way.
			for (const name of ['wheel', 'key'] as const) {
				await jump(page, START, 12);
				await page.focus('canvas');
				let letGoAt = 0;
				const all = await during(page, async () => {
					letGoAt = (await gesture(page, 'mouse', STRONG)).at;
					await wait(300);
					await zooms[name]?.(page);
				});
				const after = all.steps.filter(({ at }) => at > letGoAt);
				expectNoFaster(after);
				expect(after[1]?.speed, name).toBeGreaterThan(100);
				expect(all.started, name).toBe(all.ended);
			}
		}
	);

	test.for(GRABS)('makes no jump by a pinch (%s)', slow, async (grab, { startSite }) => {
		const page = await open(await startSite(), grab, 'finger');
		await jump(page, START, 2);
		let letGoAt = 0;
		const all = await during(page, async () => {
			letGoAt = (await gesture(page, 'finger', STRONG)).at;
			await wait(300);
			await pinch(page, [640, 430], [100, 200], 250);
		});

		expectNoJump(all, letGoAt);
		expect((all.frames.at(-1)?.zoom ?? 0) - 2).toBeGreaterThan(0.5);
		expect(all.started).toBe(all.ended);
	});

	test('the wheel while the globe is held keeps it in the hand', async ({ startSite }) => {
		const page = await open(await startSite(), 'direct');
		await jump(page, START, 2);
		const all = await during(page, async () => {
			await gesture(page, 'mouse', { ...STRONG, ending: 'never' });
			await page.evaluate(async () => {
				const init = { bubbles: true, cancelable: true, clientX: 840, clientY: 430 };
				const canvas = window.__ventusMap?.getCanvas();
				canvas?.dispatchEvent(new WheelEvent('wheel', { ...init, buttons: 1, deltaY: -240 }));
				await new Promise((resolve) => setTimeout(resolve, 500));
				canvas?.dispatchEvent(new MouseEvent('mouseup', init));
			});
		});
		expectOneMovement(all);
		expect((all.frames.at(-1)?.zoom ?? 0) - 2).toBeGreaterThan(0.2);
	});
});

test.for(GRABS)(
	'a push over a pole or over 180 degrees ends softly, with north at the top (%s)',
	slow,
	async (grab, { startSite }) => {
		const page = await open(await startSite(), grab);
		const zoom = await page.evaluate(() => window.__ventusMap?.getZoom());
		// A globe that follows directly is let go shortly before the pole, one with a delay further away.
		const known = { allDrawn: grab === 'direct' };
		const north = { from: [640, 200], speed: [0, 1_500], moving: 165, ...known } as const;
		const south = { from: [640, 650], speed: [0, -1_500], moving: 165, ...known } as const;
		const slant = { from: [820, 200], speed: [-1_060, 1_060], moving: 180, ...known } as const;
		for (const [hand, lng, lat, most] of [
			[north, ...MIDDLE, 0.5],
			[south, 180, -48, 0.5],
			[slant, ...MIDDLE, 0.35]
		] as const) {
			// Without a zoom MapLibre makes the globe larger when it jumps away from a pole.
			await jump(page, [lng, lat], zoom);
			const all = await push(page, 'mouse', hand);

			expectOneMovement(all);
			expectNoFaster(all.after);
			expectSoftStop(all, most);
			expect(all.rested).toBeLessThanOrEqual(8_000);
			for (const { bearing } of all.frames) expect(bearing).toBe(0);
			const lats = all.frames.map((frame) => frame.lat * Math.sign(lat));
			// It never comes back, as it would after flipping over the pole.
			for (const [i, one] of lats.entries()) {
				expect(one).toBeGreaterThanOrEqual((lats[i - 1] ?? one) - 0.05);
			}
			expect(lats.at(-1)).toBeGreaterThan(85);
			if (hand === slant) continue;
			// Otherwise this would not test how it stops when little of the way is left.
			if (grab === 'direct') expect(lats[all.result.drawn - 1]).toBeGreaterThan(80);
			// It does not turn round either. Near a pole 2 degrees are 1 pixel.
			for (const frame of all.frames) expect(Math.abs(turn(lng, frame.lng))).toBeLessThan(2);
		}

		await jump(page, [-170, 0]);
		const across = await push(page, 'mouse', { ...STRONG, speed: [400, 0] });
		expectNoFaster(across.after);
		for (const { east } of across.after) expect(east).toBeLessThanOrEqual(0.01);
		const lngs = across.frames.map(({ lng }) => ((lng % 360) + 360) % 360);
		expect(Math.max(...lngs)).toBeGreaterThan(180);
		expect(Math.min(...lngs)).toBeLessThan(180);
	}
);

test('the glide knows how near to a pole MapLibre lets the middle come', async ({ startSite }) => {
	const page = await open(await startSite(), 'direct');
	const { width, height, all } = await page.evaluate(() => {
		const map = window.__ventusMap;
		if (!map) throw new Error('no map');
		const { clientWidth: width, clientHeight: height } = map.getContainer();
		const all = [-2, 0, 2, 2.5, 3, 4, 5, 8].map((zoom) => {
			map.jumpTo({ center: [5, 90], zoom });
			return { zoom: map.getZoom(), lat: map.getCenter().lat };
		});
		return { width, height, all };
	});
	expect(all[0]?.lat).toBe(90);
	expect(all.at(-1)?.lat).toBeLessThan(86);
	for (const { zoom, lat } of all) {
		expect(furthestLatitude(globeRadius(zoom, lat), width, height), `${zoom}`).toBeCloseTo(lat, 6);
	}
});

test.for(GRABS)(
	'a hand that is lost never leaves the globe caught or turning for ever (%s)',
	slow,
	async (grab, { startSite }) => {
		const page = await open(await startSite(), grab);
		const legend = await (await page.$('main section'))?.boundingBox();
		if (!legend) throw new Error('no legend');
		const lost: Record<string, () => Promise<unknown>> = {
			'over the legend': async () => {
				await page.mouse.move(640, 430);
				await page.mouse.down();
				await page.mouse.move(legend.x + 20, legend.y + 20, { steps: 5 });
				// Without a push, so that the test need not wait for a glide.
				await wait(150);
				await page.mouse.up();
			},
			'outside the window, noticed': async () => {
				await gesture(page, 'mouse', { ...STRONG, speed: [250, 0], ending: 'never' });
				await page.evaluate(() => {
					const init = { bubbles: true, clientX: -50, clientY: 300 };
					document.dispatchEvent(new MouseEvent('mouseup', init));
				});
			},
			'outside the window, unnoticed': () =>
				gesture(page, 'mouse', { ...STRONG, ending: 'unnoticed' }),
			'by another window': async () => {
				await gesture(page, 'mouse', { ...STRONG, ending: 'never' });
				await page.evaluate(() => void window.dispatchEvent(new Event('blur')));
			}
		};
		for (const [name, lose] of Object.entries(lost)) {
			await jump(page, START);
			expectOneMovement(await during(page, lose), name);
			expect(await isMoving(page), name).toBe(false);

			// The mouse no longer moves it.
			const after = await during(page, async () => {
				await page.mouse.move(500, 400);
				await page.mouse.move(700, 450, { steps: 3 });
			});
			expect(after.started, name).toBe(0);
		}
	}
);

test.for(GRABS)(
	'with reduced motion the globe follows the mouse directly and does not glide (%s)',
	slow,
	async (grab, { startSite }) => {
		const site = await startSite();
		const page = await site.open('/', { answers: await savedTiles() });
		// Firefox cannot be told by the test to prefer reduced motion for one page.
		await page.evaluateOnNewDocument(() => {
			const original = window.matchMedia.bind(window);
			window.matchMedia = (query) =>
				original(query.includes('prefers-reduced-motion') ? 'all' : query);
		});
		await page.goto(`${site.url}/globe?grab=${grab}`);
		await stationsDrawn(page);
		await jump(page, START);
		const hand: Gesture = { from: [560, 430], speed: [1_600, 0], moving: 100 };
		const grabbed = await placeAt(page, hand.from);

		const { result, ...all } = await push(page, 'mouse', hand);

		expectOneMovement(all);
		// What it had not drawn yet of the way of the hand.
		expect(all.moving.length).toBeLessThanOrEqual(1);
		expectSamePlace(await placeAt(page, result.to), grabbed);
	}
);

test(
	'leaving the page during a glide leaves no loop and no listener',
	slow,
	async ({ startSite }) => {
		const site = await startSite();
		const page = await site.open('/', { answers: await savedTiles() });
		await page.evaluateOnNewDocument(() => {
			const watched = { frames: 0, listeners: 0 };
			Object.assign(window, { watched });
			const request = window.requestAnimationFrame.bind(window);
			window.requestAnimationFrame = (callback) => {
				watched.frames++;
				return request(callback);
			};
			// Only those that MapLibre and the flywheel need for a hand.
			const kinds = /^(mouse|touch|wheel|blur|pointer)/;
			const all = new Map<unknown, Set<string>>();
			for (const target of [window, document]) {
				const [add, remove] = [
					target.addEventListener.bind(target),
					target.removeEventListener.bind(target)
				];
				const key = (type: string, options: unknown) =>
					`${target === window} ${type} ${typeof options === 'object' ? Boolean(options && Reflect.get(options, 'capture')) : Boolean(options)}`;
				target.addEventListener = (type: string, listener: never, options?: never) => {
					if (kinds.test(type)) {
						const set = all.get(listener) ?? new Set();
						all.set(listener, set.add(key(type, options)));
					}
					add(type, listener, options);
				};
				target.removeEventListener = (type: string, listener: never, options?: never) => {
					all.get(listener)?.delete(key(type, options));
					remove(type, listener, options);
				};
			}
			Object.defineProperty(watched, 'listeners', {
				get: () => [...all.values()].reduce((sum, set) => sum + set.size, 0)
			});
		});
		const watched = () =>
			page.evaluate(() => {
				const { frames, listeners } = Reflect.get(window, 'watched') as Record<string, number>;
				return { frames: frames ?? NaN, listeners: listeners ?? NaN };
			});
		await page.goto(site.url);
		await page.waitForSelector('header a[href="/globe"]');
		const before = await watched();

		await page.click('header a[href="/globe"]');
		await stationsDrawn(page);
		await jump(page, START);
		expect((await watched()).listeners).toBeGreaterThan(before.listeners);
		await gesture(page, 'mouse', STRONG);
		await wait(100);
		expect(await isMoving(page)).toBe(true);
		await page.click('header a[href="/"]');
		await page.waitForFunction(() => location.pathname === '/' && !window.__ventusMap);
		await wait(300);

		const left = await watched();
		expect(left.listeners).toBe(before.listeners);
		await wait(1_000);
		expect((await watched()).frames).toBe(left.frames);
	}
);
