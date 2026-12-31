// The panel on the left of the globe: choosing a station with the mouse and by tapping, on the built site.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import { savedNetwork } from './fake-backend.ts';
import {
	jump,
	MIDDLE,
	networkAt,
	openGlobe,
	OPPOSITE,
	overlaps,
	PARTS,
	restAt,
	shown,
	shownAfterRest,
	spotOf,
	type Place,
	type Spot
} from './globe.ts';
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

test('a station is in the panel after a rest of 100 ms, at most 100 ms later and without a request', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite());
	const { stations } = await savedNetwork();
	const [station] = stations.filter(({ name }) => name === 'MUENCHEN-STADT');
	const [x, y] = await spotOf(page, [Number(station?.lon), Number(station?.lat)]);
	await page.evaluate(() => {
		const times: { event?: number; drawn?: number } = {};
		Object.assign(window, { times });
		addEventListener('pointermove', (event) => (times.event ??= event.timeStamp), true);
		new MutationObserver(() => {
			// The next frame begins when the one with the station has been drawn.
			requestAnimationFrame(() => (times.drawn ??= performance.now()));
		}).observe(document.querySelector('.panel') ?? document, { childList: true, subtree: true });
	});
	const requests: string[] = [];
	page.on('request', (request) => requests.push(request.url()));

	// The first of all, which also has to calculate where the stations are on the screen.
	await page.mouse.move(x, y);

	expect(await shownAfterRest(page)).toContain('MUENCHEN-STADT');
	const { event, drawn } = await page.evaluate(
		() => Reflect.get(window, 'times') as { event: number; drawn: number }
	);
	// The clocks of the browser are rounded.
	expect(drawn - event).toBeGreaterThanOrEqual(99);
	expect(drawn - event).toBeLessThan(200);
	expect(requests).toEqual([]);
});

test('a sweep over 50 stations changes nothing in the panel, and draws no frame of the globe', async ({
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
	const first = await restAt(page, apart[0] ?? MIDDLE);
	expect(first).not.toEqual([]);
	const spots: Spot[] = [];
	for (const place of apart.slice(1)) spots.push(await spotOf(page, place));
	const frames = await countFrames(page);
	await page.evaluate(() => {
		const changes = { count: 0 };
		Object.assign(window, { changes });
		const watch = new MutationObserver((all) => (changes.count += all.length));
		for (const part of document.querySelectorAll('.panel, .mark')) {
			const everything = { childList: true, characterData: true, attributes: true };
			watch.observe(part, { subtree: true, ...everything });
		}
	});
	const changes = () =>
		page.evaluate(() => (Reflect.get(window, 'changes') as { count: number }).count);

	await sweep(page, spots);

	expect(await changes()).toBe(0);
	expect(await shown(page)).toEqual(first);
	// The mouse has stopped on the last one, so it was over stations all the time.
	const last = await shownAfterRest(page);
	expect(last).not.toEqual([]);
	expect(last).not.toEqual(first);
	expect(await changes()).toBeGreaterThan(0);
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
			input === 'touch' ? tapAt(page, await spotOf(page, place)) : restAt(page, place);
		const measure = () =>
			page.evaluate(() => {
				const [panel, scale] = ['.scale', '.scale section'].map((one) =>
					document.querySelector(one)
				);
				if (!panel || !scale) throw new Error('no panel');
				const range = document.createRange();
				const hint = panel.querySelector(':scope > p');
				if (hint) range.selectNodeContents(hint);
				const { left, top, width } = panel.getBoundingClientRect();
				const { bottom } = (panel.closest('.panel') ?? panel).getBoundingClientRect();
				const { scrollWidth, scrollHeight } = document.documentElement;
				return {
					place: { left, top, width, scale: scale.getBoundingClientRect().width },
					bottom,
					hintLines: range.getClientRects().length,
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

test('the last station stays when the mouse leaves it, and when the globe is turned and zoomed', async ({
	startSite
}) => {
	const network = await networkAt(here);
	const page = await openGlobe(await startSite({ network }));
	const view = () =>
		page.evaluate(() => [window.__ventusMap?.getCenter().lng, window.__ventusMap?.getZoom()]);
	expect(await restAt(page, MIDDLE)).toEqual(['here']);

	expect(await restAt(page, MIDDLE, [-60, 0])).toEqual(['here']);
	for (const goal of ['header', '.panel']) {
		const box = await (await page.$(goal))?.boundingBox();
		if (!box) throw new Error(`no ${goal}`);
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
		expect(await shownAfterRest(page), goal).toEqual(['here']);
	}

	const [longitude, zoom] = await view();
	await moving(page, async () => {
		const [x, y] = await spotOf(page, MIDDLE);
		await page.mouse.move(x, y);
		await page.mouse.down();
		await page.mouse.move(x - 60, y, { steps: 4 });
		expect(await shown(page)).toEqual(['here']);
		await beforeLettingGo();
		await page.mouse.up();
	});
	expect((await view())[0]).not.toBe(longitude);
	expect(await shownAfterRest(page)).toEqual(['here']);
	await moving(page, () => page.mouse.wheel({ deltaY: -120 }));
	expect((await view())[1]).not.toBe(zoom);
	expect(await shownAfterRest(page)).toEqual(['here']);
});

test('Escape and the button close the station but not the scale, until the mouse has left the point', async ({
	startSite
}) => {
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
		expect(await restAt(page, MIDDLE)).toEqual(['here']);
		expect(await page.$eval(CLOSE, (button) => button.ariaLabel)).toBe('Close the station');

		await close();

		expect(await shown(page)).toEqual([]);
		expect(await page.$('.mark')).toBeNull();
		expect(await page.$('.panel [role=img]')).not.toBeNull();
		expect(await restAt(page, MIDDLE, [2, 2])).toEqual([]);
		await restAt(page, MIDDLE, [-60, 0]);
	}

	expect(await restAt(page, MIDDLE)).toEqual(['here']);
	await page.click(CLOSE);
	expect(await shown(page)).toEqual([]);
});

test('on the way into the panel the station stays, unless the mouse rests on another', async ({
	startSite
}) => {
	const between: Place = [MIDDLE[0] - 6, MIDDLE[1] + 2];
	const network = await networkAt({ ...longAt(MIDDLE), between: { at: between } });
	const page = await openGlobe(await startSite({ network }));
	await jump(page, MIDDLE, 4);
	const spots = [await spotOf(page, MIDDLE), await spotOf(page, between)] as const;
	expect(await restAt(page, MIDDLE)).toEqual(LONG_NAMES);

	const [[x, y], [toX, toY]] = spots;
	const way = Array.from({ length: 21 }, (_, i) => i / 10);
	await sweep(
		page,
		way.map((part) => [x + (toX - x) * part, y + (toY - y) * part] as const)
	);
	expect(await shown(page)).toEqual(LONG_NAMES);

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
	expect(await shownAfterRest(page)).toEqual(LONG_NAMES);
	expect(await zoomOf(page)).toBe(zoom);
	expect(await frames()).toBe(0);

	// The credit is at the end, and its link can be used.
	const link = await page.$('.panel a[href^=http]');
	const box = await link?.boundingBox();
	if (!link || !box) throw new Error('no link in the panel');
	await page.mouse.move(box.x + 5, box.y + box.height / 2);
	expect(await link.evaluate((a) => a.matches(':hover'))).toBe(true);
	expect(await shownAfterRest(page)).toEqual(LONG_NAMES);

	expect(await restAt(page, between)).toEqual(['between']);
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
