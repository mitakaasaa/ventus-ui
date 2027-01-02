// Names go while the globe turns quickly, and come back: how visible they are in every frame. That none is
// seen through the globe meanwhile is tested in names-behind.browser.ts.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import { jump, openGlobe, reopenWithReducedMotion, type Place } from './globe.ts';
import {
	atRest,
	gesture,
	hold,
	pass,
	pinch,
	steadyClock,
	strike,
	type Gesture,
	type Pointer
} from './hand.ts';
import { FIRST_START, startFirefox, test, type PageOptions, type Site } from './site.ts';
import { savedTiles } from './tiles.ts';

test.beforeAll(startFirefox, FIRST_START);

/** A glide takes seconds, and most tests need several. */
const slow = { timeout: 120_000 };
const START: Place = [5, 20];
const FROM = [640, 430] as const;
/** Glides for more than 3 seconds. */
const STRONG: Gesture = { from: [440, 430], speed: [1_600, 0], moving: 256 };
/** Moves, rests and lets go without a push. */
const DRAG: Gesture = { from: FROM, speed: [300, 0], moving: 400, resting: 600 };
const PRESS: Gesture = { from: FROM, speed: [0, 0], moving: 0 };
/** One frame of `steadyClock`. */
const FRAME = 16;

/** One frame of the globe. */
interface Seen {
	/** By the clock of the page, in milliseconds. */
	readonly at: number;
	/** How visible the names are, from 0 to 1. */
	readonly opacity: number;
	/** Where the middle of the map is. */
	readonly lng: number;
}

/** Opens the globe with a clock that goes by the frames, and notes every frame from now on. */
async function open(site: Site, options: PageOptions = {}, reduced = false): Promise<Page> {
	const page = await openGlobe(site, options);
	if (reduced) await reopenWithReducedMotion(site, page);
	await steadyClock(page);
	await page.evaluate(() => {
		const map = window.__ventusMap;
		if (!map) throw new Error('no map');
		const seen: object[] = [];
		Object.assign(window, { seen });
		map.on('render', () => {
			const [places = 1, continents = 1] = ['places', 'continents'].map(
				(layer) => map.getPaintProperty(layer, 'text-opacity') as number | undefined
			);
			if (places !== continents) throw new Error('only some names fade');
			seen.push({ at: performance.now(), opacity: places, lng: map.getCenter().lng });
		});
	});
	return page;
}

/** The frames since the last call. */
const take = (page: Page): Promise<Seen[]> =>
	page.evaluate(() => (Reflect.get(window, 'seen') as Seen[]).splice(0));

/** The frames from the beginning of a movement until the globe rests. */
async function during(page: Page, move: () => Promise<unknown>): Promise<Seen[]> {
	await take(page);
	await move();
	await atRest(page);
	return take(page);
}

const opacities = (all: readonly Seen[]) => new Set(all.map(({ opacity }) => opacity));

/**
 * From the last frame with names as at first to the first one in which they are quite gone, or quite back.
 * A globe that rested before has its first frame when the fade has already begun.
 */
function fade(all: readonly Seen[], to: 0 | 1): { from: number; until: number; ms: number } {
	const end = all.findIndex(({ opacity }) => opacity === to);
	const last = all.slice(0, Math.max(end, 0)).findLast(({ opacity }) => opacity === 1 - to);
	const from = last?.at ?? (all[0]?.at ?? NaN) - FRAME;
	const until = all[end]?.at ?? NaN;
	return { from, until, ms: until - from };
}

function expectUsualLength({ ms }: { ms: number }): void {
	expect(ms).toBeGreaterThanOrEqual(250);
	expect(ms).toBeLessThanOrEqual(330);
}

/** From each frame to the next the opacity changes by no more than the constant rate allows. */
function expectNoJump(all: readonly Seen[]): void {
	for (const [i, { at, opacity }] of all.entries()) {
		const before = all[i - 1];
		if (!before || before.opacity === opacity) continue;
		const most = Math.min(at - before.at, 2 * FRAME) / 300 + 0.001;
		expect(Math.abs(opacity - before.opacity), `frame ${i}`).toBeLessThanOrEqual(most);
	}
}

test.for(['mouse', 'finger'] as const)(
	'names fade out when the globe is dragged, stay away in a resting hand, and fade in when it lets go (%s)',
	slow,
	async (pointer: Pointer, { startSite }) => {
		const page = await open(await startSite(), {
			input: pointer === 'finger' ? 'touch' : 'mouse'
		});
		await jump(page, START);

		// Pressing alone, moving by less than 3 pixels, and letting go.
		const pressed = await during(page, async () => {
			await gesture(page, pointer, { ...PRESS, speed: [5, 0], moving: 400, resting: 400 });
		});
		expect(pressed.filter(({ opacity }) => opacity !== 1)).toEqual([]);

		await take(page);
		const pressedAt = await page.evaluate(() => performance.now());
		await gesture(page, pointer, { ...DRAG, resting: 2_000, ending: 'never' });
		const held = await take(page);
		expectUsualLength(fade(held, 0));
		// The hand moves by 3 pixels within a frame, and the globe is drawn in the next one.
		expect(fade(held, 0).until - pressedAt).toBeLessThanOrEqual(330 + 3 * FRAME);
		expect(held.at(-1)?.opacity).toBe(0);
		await pass(page, 1_000);
		// In a resting hand nothing is drawn, and the names stay away.
		expect(await take(page)).toEqual([]);

		const back = await during(page, () => gesture(page, pointer, DRAG));
		expectUsualLength(fade(back, 1));
		expect(back.at(-1)?.opacity).toBe(1);
		expectNoJump([...held, ...back]);
	}
);

test('letting go without a push brings names back at once', slow, async ({ startSite }) => {
	const page = await open(await startSite());
	await jump(page, START);
	let letGoAt = NaN;
	const all = await during(page, async () => {
		letGoAt = (await gesture(page, 'mouse', DRAG)).at;
	});
	const { from, until } = fade(
		all.filter(({ at }) => at > letGoAt - 200),
		1
	);
	expect(from - letGoAt).toBeLessThanOrEqual(3 * FRAME);
	expect(until - letGoAt).toBeLessThanOrEqual(330 + 3 * FRAME);
});

test(
	'a gliding globe has no names until it will rest within a second',
	slow,
	async ({ startSite }) => {
		const page = await open(await startSite());
		await jump(page, START);

		const all = await during(page, () => gesture(page, 'mouse', STRONG));

		const restsAt = all.findLast(({ lng }, i) => i > 0 && lng !== all[i - 1]?.lng)?.at ?? NaN;
		const out = fade(all, 0);
		expectUsualLength(out);
		const back = fade(
			all.filter(({ at }) => at >= out.until),
			1
		);
		expectUsualLength(back);
		expect(Math.abs(restsAt - back.from - 1_000)).toBeLessThan(4 * FRAME);
		expect(back.from - out.until).toBeGreaterThan(1_000);
		expectNoJump(all);

		await take(page);
		await pass(page, 10_000);
		expect(await take(page)).toEqual([]);
	}
);

test(
	'a gliding globe that is caught and held still has no names until it is let go',
	slow,
	async ({ startSite }) => {
		const page = await open(await startSite());
		// Caught when the names are gone, and while they still go.
		for (const after of [600, 10]) {
			await jump(page, START);
			await take(page);
			await gesture(page, 'mouse', { ...STRONG, moving: 96 });
			await pass(page, after);
			await gesture(page, 'mouse', { ...PRESS, ending: 'never' });
			const caught = await take(page);
			expect((caught.at(-1)?.opacity ?? NaN) > 0).toBe(after === 10);
			await pass(page, 1_500);
			const held = await take(page);
			expect([...caught, ...held].at(-1)?.opacity).toBe(0);
			await pass(page, 1_000);
			expect(await take(page)).toEqual([]);

			const back = await during(page, () =>
				page.evaluate(() => void document.dispatchEvent(new MouseEvent('mouseup')))
			);
			expect(back[0]?.opacity).toBeLessThan(0.1);
			expect(back.at(-1)?.opacity).toBe(1);
			expect(Math.abs((back.at(-1)?.at ?? NaN) - (back[0]?.at ?? NaN) - 300)).toBeLessThan(30);
			expectNoJump([...caught, ...held, ...back]);
		}
	}
);

test('a grab in the middle of a fade goes on from there', slow, async ({ startSite }) => {
	const page = await open(await startSite());
	await jump(page, START);
	const all = await during(page, async () => {
		const short = { ...DRAG, speed: [600, 0], moving: 64, resting: 110 } as const;
		// Lets go while names go, grabs while they come, and again.
		for (let i = 0; i < 3; i++) await gesture(page, 'mouse', short);
		// And once more when they are nearly back.
		await pass(page, 200);
		await gesture(page, 'mouse', { ...DRAG, resting: 100 });
	});

	expectNoJump(all);
	const turns = all.filter(({ opacity }, i) => {
		const [before, after] = [all[i - 1]?.opacity ?? opacity, all[i + 1]?.opacity ?? opacity];
		return opacity > 0 && opacity < 1 && (opacity - before) * (after - opacity) < 0;
	});
	// It went back in both directions, somewhere in the middle.
	expect(turns.length).toBeGreaterThan(4);
	expect(all.at(-1)?.opacity).toBe(1);
});

test('a single press of an arrow hides nothing, a held one does', slow, async ({ startSite }) => {
	const page = await open(await startSite());
	await page.focus('canvas');
	await jump(page, START);
	for (const ms of [0, 120]) {
		const short = await during(page, () => strike(page, hold('ArrowRight', ms)));
		expect(short.length).toBeGreaterThan(20);
		expect(opacities(short)).toEqual(new Set([1]));
	}

	let times: number[] = [];
	const held = await during(page, async () => {
		times = await strike(page, hold('ArrowRight', 1_500));
	});
	const [pressedAt = NaN, releasedAt = NaN] = [times[0], times.at(-1)];
	const out = fade(held, 0);
	expectUsualLength(out);
	expect(Math.abs(out.from - pressedAt - 150)).toBeLessThan(3 * FRAME);
	const back = fade(
		held.filter(({ at }) => at >= out.until),
		1
	);
	expect(back.from).toBeGreaterThan(releasedAt);
	expectUsualLength(back);
	const restsAt = held.findLast(({ lng }, i) => i > 0 && lng !== held[i - 1]?.lng)?.at ?? NaN;
	expect(Math.abs(restsAt - back.from - 1_000)).toBeLessThan(4 * FRAME);
	expectNoJump(held);
});

test('zooming alone hides no names', slow, async ({ startSite }) => {
	const page = await open(await startSite());
	await jump(page, START, 2);
	await page.focus('canvas');
	await page.mouse.move(700, 400);
	const click = (label: string) => () =>
		page.$eval(`button[aria-label="${label}"]`, (button) => (button as HTMLElement).click());
	const zooms: Record<string, () => Promise<unknown>> = {
		'wheel in': () => page.mouse.wheel({ deltaY: -240 }),
		'wheel out': () => page.mouse.wheel({ deltaY: 240 }),
		'button in': click('Zoom in'),
		'button out': click('Zoom out'),
		'key in': () => page.keyboard.press('+'),
		'key out': () => page.keyboard.press('-'),
		'double click': () => page.mouse.click(700, 400, { count: 2 })
	};
	for (const [name, zoom] of Object.entries(zooms)) {
		const all = await during(page, zoom);
		expect(all.length, name).toBeGreaterThan(5);
		expect(opacities(all), name).toEqual(new Set([1]));
	}
});

test('a pinch hides names only if it also moves the globe', slow, async ({ startSite }) => {
	const page = await open(await startSite(), { input: 'touch' });
	await jump(page, START, 2);
	const still = await during(page, () => pinch(page, FROM, [100, 200], 500));
	expect(still.length).toBeGreaterThan(20);
	expect(opacities(still)).toEqual(new Set([1]));

	const moving = await during(page, () => pinch(page, FROM, [200, 100], 500, [80, 0]));
	expectUsualLength(fade(moving, 0));
	expect(moving.at(-1)?.opacity).toBe(1);
});

test('with reduced motion names go and come at once', slow, async ({ startSite }) => {
	const page = await open(await startSite(), {}, true);
	await jump(page, START);
	await take(page);
	await gesture(page, 'mouse', { ...DRAG, ending: 'never' });
	const held = await take(page);
	expect(held.length).toBeGreaterThan(10);
	// The frame in which the globe is first seen turned has no names.
	expect(held.filter(({ opacity, lng }) => (lng === held[0]?.lng ? false : opacity > 0))).toEqual(
		[]
	);

	const back = await during(page, () =>
		page.evaluate(() => void document.dispatchEvent(new MouseEvent('mouseup')))
	);
	expect(back.at(-1)?.opacity).toBe(1);
	expect([...opacities([...held, ...back])].filter((one) => one > 0 && one < 1)).toEqual([]);

	await page.focus('canvas');
	const byKey = await during(page, () => strike(page, hold('ArrowRight', 0)));
	expect(opacities(byKey)).toEqual(new Set([1]));
});

interface View {
	readonly lng: number;
	readonly lat: number;
	readonly zoom: number;
}

/**
 * The picture of the globe as it is now, with nothing but names, and how many names are on it. Of each
 * pixel how opaque it is, as a character.
 */
function namesNow(page: Page): Promise<{ view: View; picture: string; names: number }> {
	return page.evaluate(async () => {
		const map = window.__ventusMap;
		if (!map) throw new Error('no map');
		for (const { id, type } of map.getStyle().layers) {
			if (type !== 'symbol') map.setLayoutProperty(id, 'visibility', 'none');
		}
		const names = await new Promise<{ picture: string; names: number }>((resolve) => {
			map.once('idle', () => {
				const gl = map.getCanvas().getContext('webgl2');
				if (!gl) throw new Error('no picture');
				const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
				const pixels = new Uint8Array(width * height * 4);
				gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
				let picture = '';
				for (let i = 3; i < pixels.length; i += 4) picture += String.fromCharCode(pixels[i] ?? 0);
				const names = map.queryRenderedFeatures({ layers: ['places', 'continents'] }).length;
				resolve({ picture, names });
			});
			map.triggerRepaint();
		});
		const { lng, lat } = map.getCenter();
		return { view: { lng, lat, zoom: map.getZoom() }, ...names };
	});
}

/** How much the pixel differs that differs the most, from 0 to 255. */
function difference(one: string, other: string): number {
	let most = one.length === other.length ? 0 : Infinity;
	for (let i = 0; i < one.length; i++) {
		most = Math.max(most, Math.abs(one.charCodeAt(i) - other.charCodeAt(i)));
	}
	return most;
}

/** The same in a new page that goes there at once, without a turn. */
async function namesWithoutTurn(site: Site, view: View, options: PageOptions) {
	const page = await openGlobe(site, options);
	await jump(page, [view.lng, view.lat], view.zoom);
	const names = await namesNow(page);
	await page.close();
	return names;
}

test(
	'after a turn the names are the same as without it, in the language chosen during the turn',
	slow,
	async ({ startSite }) => {
		const site = await startSite();
		// To the east, where the saved tiles have more names.
		const push = { ...STRONG, from: [840, 430], speed: [-1_600, 0] } as const;
		const answers = await savedTiles({ near: true });
		for (const [center, zoom, hand, switches] of [
			[START, 1.5, push, false],
			[[0, 48], 4, push, false],
			[[0, 48], 4, push, true],
			// The name of the Vatican stands beside its place, because Rome takes the room there.
			[[12.45, 41.9], 9.5, { ...DRAG, speed: [300, 200] }, false]
		] as const) {
			const page = await open(site, { answers });
			await jump(page, center, zoom);
			await take(page);
			await gesture(page, 'mouse', hand);
			if (switches) {
				await pass(page, 400);
				expect((await take(page)).at(-1)?.opacity).toBe(0);
				await page.$eval('header button[lang=ru]', (button) => (button as HTMLElement).click());
				// Whether the names are calculated anew when the first of them is seen again.
				await page.evaluate(() => {
					const map = window.__ventusMap;
					const noted = map?.on('render', () => {
						if (!map.getPaintProperty('places', 'text-opacity')) return;
						Object.assign(window, { isNew: map.areTilesLoaded() });
						noted?.unsubscribe();
					});
				});
			}
			await atRest(page);
			expect((await take(page)).at(-1)?.opacity).toBe(1);
			if (switches) expect(await page.evaluate(() => Reflect.get(window, 'isNew'))).toBe(true);

			const turned = await namesNow(page);
			await page.close();
			const direct = await namesWithoutTurn(site, turned.view, {
				answers,
				language: switches ? 'ru' : 'en'
			});

			expect(turned.names).toBeGreaterThan(zoom > 9 ? 1 : 3);
			expect(turned.names).toBe(direct.names);
			// Each page has the letters at other places of its memory, which moves them by a part of a pixel.
			expect(difference(turned.picture, direct.picture)).toBeLessThan(30);
		}
	}
);

test('leaving the page during a fade leaves nothing running', slow, async ({ startSite }) => {
	const page = await openGlobe(await startSite());
	await jump(page, START);
	await page.evaluate(() => {
		const original = window.requestAnimationFrame.bind(window);
		const counted = { frames: 0 };
		Object.assign(window, { counted });
		window.requestAnimationFrame = (callback) => {
			counted.frames++;
			return original(callback);
		};
	});
	const left = await page.evaluate(async () => {
		const map = window.__ventusMap;
		const canvas = map?.getCanvas();
		if (!map || !canvas) throw new Error('no map');
		const send = (kind: string, clientX: number, buttons: number) =>
			canvas.dispatchEvent(
				new MouseEvent(kind, { bubbles: true, cancelable: true, clientX, clientY: 430, buttons })
			);
		send('mousedown', 640, 1);
		send('mousemove', 700, 1);
		// In the middle of the fade, whatever a frame takes here.
		for (;;) {
			await map.once('render');
			const opacity = Number(map.getPaintProperty('places', 'text-opacity') ?? 1);
			if (opacity === 1) continue;
			document.querySelector<HTMLElement>('header a[href="/"]')?.click();
			return opacity;
		}
	});
	expect(left).toBeGreaterThan(0);
	await page.waitForFunction(() => !document.querySelector('.globe'));
	const frames = () =>
		page.evaluate(() => (Reflect.get(window, 'counted') as { frames: number }).frames);
	// What was asked for before is over.
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 300)));
	const before = await frames();
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 1_000)));
	expect(await frames()).toBe(before);
});
