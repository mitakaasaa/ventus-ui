// The panel on the left of the globe: choosing a station with the mouse and by tapping, on the built site.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import { savedNetwork } from './fake-backend.ts';
import {
	clickAt,
	jump,
	MIDDLE,
	networkAt,
	openGlobe,
	OPPOSITE,
	overlaps,
	PARTS,
	restAt,
	settle,
	shown,
	shownAfterLeaving,
	shownAfterRest,
	spotOf,
	type Place,
	type Spot
} from './globe.ts';
import { gesture, pass, steadyClock } from './hand.ts';
import { FIRST_START, startFirefox, test } from './site.ts';
import { TILES_URL } from './tiles.ts';

test.beforeAll(startFirefox, FIRST_START);

const here = { here: { at: MIDDLE, temperature: 25 } };
/** Five stations at one place whose names and measurements take more room than there is. */
const LONG_NAMES = ['A', 'B', 'C', 'D', 'E'].map((letter) => letter + 'W'.repeat(40));
const longAt = (at: Place) =>
	Object.fromEntries(LONG_NAMES.map((name) => [name, { at, temperature: -25.5 }]));

const CLOSE = '.panel button';

async function tapAt(page: Page, [x, y]: Spot): Promise<string[]> {
	await page.touchscreen.tap(x, y);
	return shown(page);
}

/** Moves the mouse on to another of these spots in each frame, so quickly that it rests on none. */
function sweep(page: Page, spots: readonly Spot[]): Promise<void> {
	return page.evaluate(
		async (spots) => {
			const globe = window.__ventusMap?.getCanvas();
			for (const [clientX, clientY] of spots) {
				await new Promise(requestAnimationFrame);
				const init = { bubbles: true, isPrimary: true, pointerType: 'mouse', clientX, clientY };
				globe?.dispatchEvent(new PointerEvent('pointermove', init));
			}
		},
		spots.map(([x, y]) => [x, y] as const)
	);
}

/** Does something that moves the globe, and waits until it has come to rest. */
async function moving(page: Page, action: () => Promise<void>): Promise<void> {
	await page.evaluate(() => {
		const ended = new Promise<void>((end) => window.__ventusMap?.once('moveend', () => end()));
		Object.assign(window, { ended });
	});
	await action();
	await page.evaluate(() => Reflect.get(window, 'ended') as Promise<void>);
}

/** Rests before it lets go, so that the globe does not glide on. */
const beforeLettingGo = () => new Promise((resolve) => setTimeout(resolve, 150));

async function countFrames(page: Page): Promise<() => Promise<number>> {
	await page.evaluate(() => {
		const drawn = { frames: 0 };
		Object.assign(window, { drawn });
		window.__ventusMap?.on('render', () => drawn.frames++);
	});
	return () => page.evaluate(() => (Reflect.get(window, 'drawn') as { frames: number }).frames);
}

const zoomOf = (page: Page) => page.evaluate(() => window.__ventusMap?.getZoom());

/** Notes from now on when the mouse moves and what the panel shows, by the clock of the page. */
async function watchPanel(page: Page): Promise<() => Promise<{ at: number; what: string }[]>> {
	await page.evaluate(() => {
		const notes: { at: number; what: string }[] = [];
		Object.assign(window, { notes });
		const note = (what: string) => notes.push({ at: performance.now(), what });
		addEventListener('pointermove', () => note('mouse'), true);
		new MutationObserver(() => {
			const names = [...document.querySelectorAll('.panel h3')].map((name) => name.textContent);
			note(names.join() || 'empty');
		}).observe(document.querySelector('.panel') ?? document, { childList: true, subtree: true });
	});
	return () =>
		page.evaluate(() => (Reflect.get(window, 'notes') as { at: number; what: string }[]).splice(0));
}

test('a station is shown after a rest of 50 ms, and the panel is empty 150 ms after the mouse has left', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite());
	const { stations } = await savedNetwork();
	const [station] = stations.filter(({ name }) => name === 'MUENCHEN-STADT');
	const [x, y] = await spotOf(page, [Number(station?.lon), Number(station?.lat)]);
	const requests: string[] = [];
	page.on('request', (request) => requests.push(request.url()));
	// How long the computer takes for a frame does not count: each one is 16 ms.
	await steadyClock(page);
	const notes = await watchPanel(page);

	// The first of all, which also has to calculate where the stations are on the screen.
	await page.mouse.move(x, y);
	await pass(page, 300);
	const coming = await notes();
	// Into the panel: that is off the globe too.
	await page.mouse.move(100, 700);
	await pass(page, 300);
	const going = await notes();

	const [moved, appeared] = coming;
	expect(coming.map(({ what }) => what)).toEqual([
		'mouse',
		expect.stringContaining('MUENCHEN-STADT')
	]);
	const rest = Number(appeared?.at) - Number(moved?.at);
	expect(rest).toBeGreaterThanOrEqual(50);
	expect(rest).toBeLessThanOrEqual(150);
	expect(going.map(({ what }) => what)).toEqual(['mouse', 'empty']);
	const [left, emptied] = going;
	const stay = Number(emptied?.at) - Number(left?.at);
	expect(stay).toBeGreaterThanOrEqual(150);
	expect(stay).toBeLessThanOrEqual(200);
	expect(requests).toEqual([]);
});

test('a sweep over 50 stations changes nothing in an empty panel nor at a fixed station, and draws no frame', async ({
	startSite
}) => {
	const { stations } = await savedNetwork();
	// Each 2 degrees or more from the others, which is at least 45 pixels at zoom level 4.
	const apart: Place[] = [];
	for (const { lon, lat } of stations) {
		const [x, y] = [Number(lon), Number(lat)];
		if (x < -5 || x > 25 || y < 40 || y > 56) continue;
		if (apart.every((one) => Math.hypot(one[0] - x, one[1] - y) > 2)) apart.push([x, y]);
	}
	expect(apart.length).toBeGreaterThan(50);
	const page = await openGlobe(await startSite());
	await jump(page, MIDDLE, 4);
	const spots: Spot[] = [];
	for (const place of apart.slice(1)) spots.push(await spotOf(page, place));
	await steadyClock(page);
	await page.evaluate(() => {
		const changes = { count: 0 };
		Object.assign(window, { changes });
		const watch = new MutationObserver((all) => (changes.count += all.length));
		const everything = { childList: true, characterData: true, attributes: true };
		const panel = document.querySelector('.panel');
		// The ring is beside the panel.
		if (panel?.parentElement) watch.observe(panel.parentElement, { subtree: true, ...everything });
	});
	const changes = () =>
		page.evaluate(() => (Reflect.get(window, 'changes') as { count: number }).count);

	await sweep(page, spots);

	expect(await changes()).toBe(0);
	// The mouse has stopped on the last one, so it was over stations all the time.
	const last = await shownAfterRest(page);
	expect(last).not.toEqual([]);
	expect(await changes()).toBeGreaterThan(0);

	const fixed = await clickAt(page, apart[0] ?? MIDDLE);
	expect(fixed).not.toEqual([]);
	expect(fixed).not.toEqual(last);
	const before = await changes();
	// After a click MapLibre draws a frame of its own.
	await settle(page);
	const frames = await countFrames(page);

	await sweep(page, spots);

	expect(await shownAfterRest(page)).toEqual(fixed);
	expect(await changes()).toBe(before);
	expect(await frames()).toBe(0);
});

test('the panel lists all stations with the same coordinates', async ({ startSite }) => {
	const { stations } = await savedNetwork();
	const together = [...Map.groupBy(stations, ({ lon, lat }) => `${lon} ${lat}`).values()];
	const most = together.toSorted((a, b) => b.length - a.length)[0] ?? [];
	expect(most.length).toBe(5);
	const place: Place = [Number(most[0]?.lon), Number(most[0]?.lat)];
	const page = await openGlobe(await startSite());
	await jump(page, place, 8);

	await restAt(page, place);

	const ids = await page.$$eval('.panel h3 + p', (all) => all.map((id) => id.textContent));
	expect(ids).toEqual(most.map(({ station }) => station));
});

test('the nearest station is chosen, and none that is more than a few pixels away', async ({
	startSite
}) => {
	// At zoom level 5 a degree of longitude is about 45 pixels wide.
	const beside: Place = [MIDDLE[0] - 0.3, MIDDLE[1]];
	const network = await networkAt({ ...here, beside: { at: beside } });
	const page = await openGlobe(await startSite({ network }));
	await jump(page, MIDDLE, 5);

	expect(await restAt(page, beside, [-12, 0])).toEqual([]);
	expect(await restAt(page, beside, [-9, 0])).toEqual(['beside']);
	expect(await restAt(page, MIDDLE, [-6, 0])).toEqual(['here']);
	expect(await restAt(page, MIDDLE, [-8, 0])).toEqual(['beside']);
});

test('a station behind the globe or less than half a degree behind the horizon is not chosen', async ({
	startSite
}) => {
	const network = await networkAt({ here: { at: [0, 0], temperature: 25 } });
	const page = await openGlobe(await startSite({ network }));
	await jump(page, [0, 0], 1.5);
	// A hidden place has the same spot on the screen as one before the horizon, so it does not
	// come back to itself. That finds the horizon without the calculation of the site.
	const horizon = await page.evaluate(() => {
		const map = window.__ventusMap;
		if (!map) throw new Error('no map');
		let [seen, hidden] = [0, 180];
		while (hidden - seen > 0.001) {
			const middle = (seen + hidden) / 2;
			const back = map.unproject(map.project([middle, 0])).lng;
			if (Math.abs(back - middle) < 0.0001) seen = middle;
			else hidden = middle;
		}
		return hidden;
	});
	expect(horizon).toBeGreaterThan(50);
	expect(horizon).toBeLessThan(90);

	for (const side of [1, -1]) {
		for (const [distance, expected] of [
			[horizon - 0.02, ['here']],
			[horizon + 0.02, []],
			[horizon + 0.5, []],
			[175, []]
		] as const) {
			await jump(page, [side * distance, 0], 1.5);
			// The place on the screen is nearly always the same, and only a movement counts.
			await restAt(page, [0, 0], [0, -200]);
			await page.keyboard.press('Escape');
			expect(await restAt(page, [0, 0]), `${side * distance}`).toEqual(expected);
		}
	}
});

test('on the far side none of the saved stations is chosen', async ({ startSite }) => {
	const { stations } = await savedNetwork();
	const page = await openGlobe(await startSite());
	await jump(page, OPPOSITE);

	// Around Munich, on the other side of the globe, the stations are close together.
	const dense = stations.filter(({ name }) => /^MUENCHEN/.test(String(name)));
	expect(dense.length).toBeGreaterThan(2);
	for (const { lon, lat } of dense) {
		expect(await restAt(page, [Number(lon), Number(lat)])).toEqual([]);
	}
});

test.for([
	[1280, 800, 'mouse'],
	[360, 640, 'touch']
] as const)(
	'at %i × %i the scale keeps its place and width, no part covers what it may not, and all can be read (%s)',
	async ([width, height, input], { startSite }) => {
		const isNarrow = width < 640;
		// At zoom level 3 a degree of latitude is about 17 pixels high: both are beside the panel, or
		// between its two parts.
		const short: Place = [MIDDLE[0], MIDDLE[1] + (isNarrow ? 4.5 : -6)];
		const long: Place = [MIDDLE[0], MIDDLE[1] + (isNarrow ? 2.5 : -11)];
		const network = await networkAt({ short: { at: short }, ...longAt(long) });
		const page = await openGlobe(await startSite({ network }), {
			...{ width, height, input },
			answers: [[TILES_URL, 'refused']],
			// MapLibre writes the error as an object, of which the test sees no text.
			expectedErrors: [/JSHandle@error/, /openfreemap/]
		});
		await page.waitForSelector(PARTS.message);
		await jump(page, MIDDLE, 3);
		const choose = async (place: Place) =>
			input === 'touch' ? tapAt(page, await spotOf(page, place)) : clickAt(page, place);
		const measure = () =>
			page.evaluate(() => {
				const [panel, scale] = ['.scale', '.scale section'].map((one) =>
					document.querySelector(one)
				);
				if (!panel || !scale) throw new Error('no panel');
				const hint = panel.querySelector(':scope > p');
				const lineHeight = hint ? parseFloat(getComputedStyle(hint).lineHeight) : 1;
				const { left, top, width } = panel.getBoundingClientRect();
				const { bottom } = (panel.closest('.panel') ?? panel).getBoundingClientRect();
				const { scrollWidth, scrollHeight } = document.documentElement;
				return {
					place: { left, top, width, scale: scale.getBoundingClientRect().width },
					bottom,
					hintLines: Math.round((hint?.getBoundingClientRect().height ?? 0) / lineHeight),
					window: [scrollWidth, scrollHeight]
				};
			});
		const globe = await page.$eval('.globe', (one) => one.getBoundingClientRect().toJSON());

		const { place } = await measure();
		// In a wide window 20 pixels are free around the panel, and the scale is inside of its edge.
		expect(place.left).toBeCloseTo(isNarrow ? 0 : 21, 1);
		expect(place.top).toBeCloseTo(globe.top + (isNarrow ? 0 : 21), 1);
		expect(place.left + place.width + 1).toBeLessThanOrEqual(isNarrow ? width + 1 : 0.3 * width);

		for (const [state, names, change] of [
			['before the first', [], () => shown(page)],
			['one station', ['short'], () => choose(short)],
			['five with long names', LONG_NAMES, () => choose(long)],
			['closed', [], () => page.$eval(CLOSE, (one) => (one as HTMLElement).click())]
		] as const) {
			await change();
			for (const language of ['ru', 'en']) {
				const name = `${state}, ${language}`;
				await page.$eval(`header button[lang=${language}]`, (one) => (one as HTMLElement).click());
				expect(await shown(page), name).toEqual(names);
				const now = await measure();
				expect(now.place, name).toEqual(place);
				expect(now.bottom, name).toBeCloseTo(globe.bottom - (isNarrow ? 0 : 20), 1);
				expect(now.hintLines, name).toBe(names.length === 0 ? 1 : 0);
				expect(now.window, name).toEqual([width, height]);
				const { panel, credit } = PARTS;
				const parts = isNarrow
					? { panel, station: '.station', credit }
					: { ...PARTS, panel: '.panel' };
				expect(await overlaps(page, names.length > 0 ? parts : PARTS), name).toEqual([]);
				if (names === LONG_NAMES)
					await expectReadable(page, isNarrow ? '.station' : '.panel', name);
			}
		}
	}
);

/** Each line of a panel that holds more than fits can be scrolled into sight, and none is cut off. */
async function expectReadable(page: Page, scrolling: string, name: string): Promise<void> {
	const { hidden, sideways, lines } = await page.$eval(scrolling, (panel) => {
		const linesOutside = (start: 'left' | 'top', end: 'right' | 'bottom') => {
			const edges = panel.getBoundingClientRect();
			const texts = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
			const lines: DOMRect[] = [];
			while (texts.nextNode()) {
				const range = document.createRange();
				range.selectNodeContents(texts.currentNode);
				lines.push(...range.getClientRects());
			}
			return {
				count: lines.length,
				before: lines.filter((line) => line[start] < edges[start]).length,
				after: lines.filter((line) => line[end] > edges[end]).length
			};
		};
		panel.scrollTop = 0;
		const beside = linesOutside('left', 'right');
		const atStart = linesOutside('top', 'bottom');
		panel.scrollTop = panel.scrollHeight;
		const atEnd = linesOutside('top', 'bottom');
		panel.scrollTop = 0;
		return {
			hidden: panel.scrollHeight - panel.clientHeight,
			sideways: panel.scrollWidth - panel.clientWidth,
			lines: { beside, atStart, atEnd }
		};
	});
	expect(hidden, name).toBeGreaterThan(0);
	expect(sideways, name).toBe(0);
	expect(lines.beside.count, name).toBeGreaterThan(50);
	expect(lines.beside, name).toMatchObject({ before: 0, after: 0 });
	expect(lines.atStart.before, name).toBe(0);
	expect(lines.atEnd.after, name).toBe(0);
}

/** Presses on a place of the globe, moves the mouse through these distances from it, and lets go. */
async function drag(page: Page, from: Place, by: readonly Spot[]): Promise<void> {
	const [x, y] = await spotOf(page, from);
	await moving(page, async () => {
		await page.mouse.move(x, y);
		await page.mouse.down();
		for (const [right, down] of by) await page.mouse.move(x + right, y + down);
		await beforeLettingGo();
		await page.mouse.up();
	});
}

const isFixed = async (page: Page) => (await page.$(CLOSE)) !== null;

test('a station that is only pointed at goes when the mouse leaves it or the globe starts to turn', async ({
	startSite
}) => {
	const beside: Place = [MIDDLE[0] + 6, MIDDLE[1]];
	const network = await networkAt({ ...here, beside: { at: beside } });
	const page = await openGlobe(await startSite({ network }));
	await jump(page, MIDDLE, 4);

	for (const leave of [
		() => restAt(page, MIDDLE, [0, 60]),
		() => page.mouse.move(100, 700),
		() => page.hover('header')
	]) {
		expect(await restAt(page, MIDDLE)).toEqual(['here']);
		expect(await isFixed(page)).toBe(false);
		await leave();
		expect(await shownAfterLeaving(page)).toEqual([]);
		expect(await page.$('.mark')).toBeNull();
	}

	expect(await restAt(page, MIDDLE)).toEqual(['here']);
	expect(await restAt(page, beside)).toEqual(['beside']);

	// The hand takes the station with it, so the mouse does not leave it.
	await page.mouse.down();
	const [x, y] = await spotOf(page, beside);
	await page.mouse.move(x + 2, y);
	expect(await shown(page)).toEqual(['beside']);
	await page.mouse.move(x + 20, y);
	await page.waitForFunction(() => window.__ventusMap?.isMoving());
	expect(await shown(page)).toEqual([]);
	await page.mouse.up();
});

test('a click fixes a station until another click, whatever the mouse points at and however the globe moves', async ({
	startSite
}) => {
	const beside: Place = [MIDDLE[0] + 6, MIDDLE[1]];
	const network = await networkAt({ ...here, beside: { at: beside } });
	const page = await openGlobe(await startSite({ network }));
	await jump(page, MIDDLE, 4);
	const view = () =>
		page.evaluate(() => [window.__ventusMap?.getCenter().lng, window.__ventusMap?.getZoom()]);

	// A drag from a station is no click, also if it ends where it began.
	await drag(page, MIDDLE, [[40, 0]]);
	expect(await shown(page)).toEqual([]);
	await drag(page, MIDDLE, [
		[40, 0],
		[0, 0]
	]);
	expect(await isFixed(page)).toBe(false);

	expect(await clickAt(page, MIDDLE)).toEqual(['here']);
	expect(await isFixed(page)).toBe(true);
	expect(await restAt(page, beside)).toEqual(['here']);
	await page.mouse.move(100, 700);
	expect(await shownAfterLeaving(page)).toEqual(['here']);

	const [longitude, zoom] = await view();
	await drag(page, beside, [
		[20, 0],
		[60, 0]
	]);
	expect((await view())[0]).not.toBe(longitude);
	await moving(page, () => page.mouse.wheel({ deltaY: -120 }));
	expect((await view())[1]).not.toBe(zoom);
	// A double click on a free place.
	const [x, y] = await spotOf(page, MIDDLE);
	await moving(page, () => page.mouse.click(x, y + 100, { count: 2 }));
	expect(Number((await view())[1])).toBeGreaterThan(Number(zoom) + 0.9);
	expect(await shownAfterLeaving(page)).toEqual(['here']);
	expect(await isFixed(page)).toBe(true);

	expect(await clickAt(page, beside)).toEqual(['beside']);
	expect(await isFixed(page)).toBe(true);
	expect(await clickAt(page, beside, [0, 60])).toEqual([]);
});

test('a flick between two frames of the globe is no click, and the glide after it keeps a fixed station', async ({
	startSite
}) => {
	const beside: Place = [MIDDLE[0] + 6, MIDDLE[1]];
	const network = await networkAt({ ...here, beside: { at: beside } });
	const page = await openGlobe(await startSite({ network }));
	await jump(page, MIDDLE, 4);
	expect(await clickAt(page, MIDDLE)).toEqual(['here']);
	const [x, y] = await spotOf(page, beside);

	const moved = await page.evaluate(
		async (x, y) => {
			const map = window.__ventusMap;
			const canvas = map?.getCanvas();
			if (!map || !canvas) throw new Error('no map');
			await new Promise(requestAnimationFrame);
			const before = map.getCenter().lng;
			const send = (type: string, by: number, buttons: number) => {
				const init = { bubbles: true, cancelable: true, buttons, clientX: x + by, clientY: y };
				const pointer = { ...init, isPrimary: true, pointerType: 'mouse' };
				canvas.dispatchEvent(
					type.startsWith('mouse') ? new MouseEvent(type, init) : new PointerEvent(type, pointer)
				);
			};
			send('pointerdown', 0, 1);
			send('mousedown', 0, 1);
			send('pointermove', 9, 1);
			send('mousemove', 9, 1);
			send('pointerup', 9, 0);
			send('mouseup', 9, 0);
			const wasDrawn = map.getCenter().lng !== before;
			// Still on the station.
			send('click', 9, 0);
			await new Promise(requestAnimationFrame);
			await new Promise(requestAnimationFrame);
			return { wasDrawn, turned: map.getCenter().lng !== before };
		},
		x,
		y
	);

	expect(moved).toEqual({ wasDrawn: false, turned: true });
	expect(await shown(page)).toEqual(['here']);
	expect(await isFixed(page)).toBe(true);
});

test('a click on a gliding globe stops it and keeps the fixed station, unless it hits another one', async ({
	startSite
}) => {
	const beside: Place = [MIDDLE[0] + 6, MIDDLE[1]];
	const network = await networkAt({ ...here, beside: { at: beside } });
	const page = await openGlobe(await startSite({ network }));
	await jump(page, MIDDLE, 4);
	expect(await clickAt(page, MIDDLE)).toEqual(['here']);
	const push = async () => {
		await gesture(page, 'mouse', { from: [700, 600], speed: [500, 0], moving: 200 });
		await page.waitForFunction(() => window.__ventusMap?.isMoving());
	};
	/** Presses on a place where it is now, lets go, and says whether the globe moved before and after. */
	const clickOnMoving = (place: Place, down: number, repeat?: KeyboardEventInit) =>
		page.evaluate(
			async (place, down, repeat) => {
				const map = window.__ventusMap;
				if (!map) throw new Error('no map');
				const before = map.isMoving();
				const { left, top } = map.getContainer().getBoundingClientRect();
				const { x, y } = map.project(place);
				const at = { bubbles: true, clientX: left + x, clientY: top + y + down };
				const pointer = { ...at, isPrimary: true, pointerType: 'mouse' };
				const canvas = map.getCanvas();
				canvas.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, buttons: 1 }));
				canvas.dispatchEvent(new MouseEvent('mousedown', { ...at, buttons: 1 }));
				// No hand lets go in the same frame. Until then the globe has come to rest.
				for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
				canvas.dispatchEvent(new PointerEvent('pointerup', pointer));
				canvas.dispatchEvent(new MouseEvent('mouseup', at));
				canvas.dispatchEvent(new PointerEvent('click', pointer));
				if (repeat) canvas.dispatchEvent(new KeyboardEvent('keydown', repeat));
				for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
				return [before, map.isMoving()];
			},
			[...place] as [number, number],
			down,
			repeat
		);

	await push();
	expect(await clickOnMoving(MIDDLE, 80)).toEqual([true, false]);
	expect(await shown(page)).toEqual(['here']);
	expect(await isFixed(page)).toBe(true);

	await push();
	expect(await clickOnMoving(beside, 0)).toEqual([true, false]);
	expect(await shown(page)).toEqual(['beside']);
	expect(await isFixed(page)).toBe(true);

	// The globe is at rest now.
	expect(await clickAt(page, beside, [0, 80])).toEqual([]);

	// A held arrow key turns it again before the next frame.
	expect(await clickAt(page, beside)).toEqual(['beside']);
	await page.keyboard.down('ArrowRight');
	await page.waitForFunction(() => window.__ventusMap?.isMoving());
	const repeat = { key: 'ArrowRight', code: 'ArrowRight', bubbles: true, repeat: true };
	expect(await clickOnMoving(MIDDLE, 0, repeat)).toEqual([true, true]);
	expect(await shown(page)).toEqual(['here']);
	expect(await isFixed(page)).toBe(true);
	await page.keyboard.up('ArrowRight');
});

test.for(['mouse', 'touch'] as const)(
	'a double click that stops and zooms the globe does not bring back a closed station (%s)',
	async (input, { startSite }) => {
		const page = await openGlobe(await startSite({ network: await networkAt(here) }), { input });
		await jump(page, MIDDLE, 4);
		const [x, y] = await spotOf(page, MIDDLE);
		const press = (down: number) =>
			input === 'mouse' ? page.mouse.click(x, y + down) : page.touchscreen.tap(x, y + down);
		await press(0);
		expect(await shown(page)).toEqual(['here']);
		await press(120);
		expect(await shown(page)).toEqual([]);

		await gesture(page, input === 'mouse' ? 'mouse' : 'finger', {
			from: [700, 600],
			speed: [500, 0],
			moving: 200
		});
		await page.waitForFunction(() => window.__ventusMap?.isMoving());
		const zoom = Number(await zoomOf(page));
		if (input === 'mouse') await page.mouse.click(x, y + 200, { count: 2 });
		else for (let i = 0; i < 2; i++) await press(200);
		await expect.poll(() => zoomOf(page)).toBeGreaterThan(zoom + 0.9);

		expect(await shown(page)).toEqual([]);
		// A page that closes while its tiles still load can let their requests out.
		await settle(page);
	}
);

test('Escape and the button empty the panel but not the scale', async ({ startSite }) => {
	const network = await networkAt(here);
	const page = await openGlobe(await startSite({ network }));
	const byKeyboard = async () => {
		for (let presses = 0; presses < 40; presses++) {
			await page.keyboard.press('Tab');
			if (await page.evaluate((close) => document.activeElement?.matches(close), CLOSE)) break;
		}
		await page.keyboard.press('Enter');
	};

	for (const close of [() => page.keyboard.press('Escape'), byKeyboard]) {
		expect(await clickAt(page, MIDDLE)).toEqual(['here']);
		expect(await page.$eval(CLOSE, (button) => button.ariaLabel)).toBe('Close the station');

		await close();

		expect(await shown(page)).toEqual([]);
		expect(await page.$('.mark')).toBeNull();
		expect(await page.$('.panel [role=img]')).not.toBeNull();
		expect(await restAt(page, MIDDLE, [2, 2])).toEqual([]);
		await restAt(page, MIDDLE, [-60, 0]);
	}

	expect(await clickAt(page, MIDDLE)).toEqual(['here']);
	await page.click(CLOSE);
	expect(await shown(page)).toEqual([]);
});

test('a fixed station can be read to its end, and its links can be used', async ({ startSite }) => {
	const network = await networkAt(longAt(MIDDLE));
	const page = await openGlobe(await startSite({ network }));
	expect(await clickAt(page, MIDDLE)).toEqual(LONG_NAMES);
	await settle(page);

	// The panel scrolls to its end, and the globe is not zoomed there either.
	const frames = await countFrames(page);
	const zoom = await zoomOf(page);
	const panel = await (await page.$('.panel'))?.boundingBox();
	if (!panel) throw new Error('no panel');
	await page.mouse.move(panel.x + panel.width / 2, panel.y + panel.height / 2);
	const left = () =>
		page.$eval('.panel', (one) => one.scrollHeight - one.clientHeight - one.scrollTop);
	expect(await left()).toBeGreaterThan(100);
	await page.mouse.wheel({ deltaY: 100_000 });
	await expect.poll(left).toBeLessThan(1);
	await page.mouse.wheel({ deltaY: 500 });
	expect(await shownAfterLeaving(page)).toEqual(LONG_NAMES);
	expect(await zoomOf(page)).toBe(zoom);
	expect(await frames()).toBe(0);

	// The credit is at the end, and its link can be used.
	const link = await page.$('.panel a[href^=http]');
	const box = await link?.boundingBox();
	if (!link || !box) throw new Error('no link in the panel');
	await page.mouse.move(box.x + 5, box.y + box.height / 2);
	expect(await link.evaluate((a) => a.matches(':hover'))).toBe(true);
});

test('in a narrow window the mouse opens a station by a click only, so that it does not flicker', async ({
	startSite
}) => {
	const network = await networkAt(here);
	const page = await openGlobe(await startSite({ network }), { width: 600, height: 700 });

	expect(await restAt(page, MIDDLE)).toEqual([]);
	expect(await clickAt(page, MIDDLE)).toEqual(['here']);
	// The station covers the lower half of the globe now.
	expect(await clickAt(page, MIDDLE, [60, -60])).toEqual([]);
});

test('a tap chooses a station, also a little beside it, and a tap elsewhere on the globe closes it', async ({
	startSite
}) => {
	const network = await networkAt(here);
	const page = await openGlobe(await startSite({ network }), { input: 'touch' });
	const [x, y] = await spotOf(page, MIDDLE);

	expect(await tapAt(page, [x, y])).toEqual(['here']);
	expect(await tapAt(page, [x - 100, y])).toEqual([]);
	expect(await tapAt(page, [x - 14, y - 14])).toEqual(['here']);
	const panel = await (await page.$('.panel'))?.boundingBox();
	if (!panel) throw new Error('no panel');
	expect(await tapAt(page, [panel.x + 30, panel.y + panel.height - 5])).toEqual(['here']);
	// Not nearer to the point, or it would be a double tap, which zooms.
	expect(await tapAt(page, [x, y + 60])).toEqual([]);
});

test('turning the globe with a finger neither chooses a station nor closes one', async ({
	startSite
}) => {
	const network = await networkAt(here);
	const page = await openGlobe(await startSite({ network }), { input: 'touch' });
	const turn = async () => {
		const [x, y] = await spotOf(page, MIDDLE);
		await moving(page, async () => {
			const finger = await page.touchscreen.touchStart(x, y);
			// MapLibre takes a shorter way for the first half of a double tap, which zooms.
			for (const by of [5, 20, 60]) await finger.move(x - by, y);
			await beforeLettingGo();
			await finger.end();
		});
		return shownAfterRest(page);
	};
	const before = await spotOf(page, MIDDLE);

	expect(await turn()).toEqual([]);

	const after = await spotOf(page, MIDDLE);
	expect(Math.hypot(after[0] - before[0], after[1] - before[1])).toBeGreaterThan(30);
	expect(await tapAt(page, after)).toEqual(['here']);
	expect(await turn()).toEqual(['here']);
});

test('pointing draws no frame of the globe, nor does an open station for 10 seconds', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite());
	const frames = await countFrames(page);
	const [x, y] = await spotOf(page, [10, 50]);

	await page.mouse.move(x - 100, y);
	await page.mouse.move(x, y, { steps: 30 });
	expect(await shownAfterRest(page)).not.toEqual([]);
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 10_000)));

	expect(await shown(page)).not.toEqual([]);
	expect(await frames()).toBe(0);
	// So that a count of 0 cannot come from an event that never arrives.
	await page.evaluate(() => {
		window.__ventusMap?.triggerRepaint();
		return window.__ventusMap?.once('render').then(() => {});
	});
	expect(await frames()).toBe(1);
});
