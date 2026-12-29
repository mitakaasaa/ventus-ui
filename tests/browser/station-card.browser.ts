// The card on the globe: pointing with the mouse and tapping, on the built site.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import { savedNetwork } from './fake-backend.ts';
import { jump, MIDDLE, networkAt, openGlobe, OPPOSITE, settle, type Place } from './globe.ts';
import { test } from './site.ts';

type Spot = [x: number, y: number];

const here = { here: { at: MIDDLE, temperature: 25 } };

/** Where a place on the globe is in the window. */
function spotOf(page: Page, place: Place): Promise<Spot> {
	return page.evaluate(
		(place) => {
			const map = window.__ventusMap;
			if (!map) throw new Error('no map');
			const { left, top } = map.getContainer().getBoundingClientRect();
			const { x, y } = map.project(place);
			return [left + x, top + y] as [number, number];
		},
		[...place] as [number, number]
	);
}

/** The stations on the card, after what has just been done had its effect. Without a card: none. */
async function shown(page: Page): Promise<string[]> {
	return page.evaluate(async () => {
		for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame);
		return [...document.querySelectorAll('main .card h3')].map((name) => name.textContent);
	});
}

/** Moves the mouse to a place on the globe, `by` pixels beside it. */
async function pointAt(page: Page, place: Place, by: Spot = [0, 0]): Promise<string[]> {
	const [x, y] = await spotOf(page, place);
	await page.mouse.move(x + by[0], y + by[1]);
	return shown(page);
}

async function tapAt(page: Page, [x, y]: Spot): Promise<string[]> {
	await page.touchscreen.tap(x, y);
	return shown(page);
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

/** The visible part of the card, and how much of its content is hidden. */
function cardBox(page: Page) {
	return page.$eval('main .card', (card) => {
		const { left, top, right, bottom } = card.getBoundingClientRect();
		const [x, y] = [(left + right) / 2, (top + bottom) / 2];
		const middles = [
			[left + 2, y],
			[right - 2, y],
			[x, top + 2],
			[x, bottom - 2]
		] as const;
		return {
			left,
			top,
			right,
			bottom,
			/** The middles of its sides where something else lies above it. */
			covered: middles.filter(([x, y]) => !card.contains(document.elementFromPoint(x, y))),
			hidden: card.scrollHeight - card.clientHeight
		};
	});
}

test('the card is there within 100 ms and without a request, also for the first of all stations', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite());
	const { stations } = await savedNetwork();
	const [station] = stations.filter(({ name }) => name === 'MUENCHEN-STADT');
	const [x, y] = await spotOf(page, [Number(station?.lon), Number(station?.lat)]);
	await page.evaluate(() => {
		const times: { event?: number; card?: number } = {};
		Object.assign(window, { times });
		addEventListener('pointermove', (event) => (times.event ??= event.timeStamp), true);
		new MutationObserver(() => {
			if (document.querySelector('main .card')) times.card ??= performance.now();
		}).observe(document.body, { childList: true, subtree: true });
	});
	const requests: string[] = [];
	page.on('request', (request) => requests.push(request.url()));

	await page.mouse.move(x, y);

	expect(await shown(page)).toContain('MUENCHEN-STADT');
	const { event, card } = await page.evaluate(
		() => Reflect.get(window, 'times') as { event: number; card: number }
	);
	expect(card - event).toBeGreaterThanOrEqual(0);
	expect(card - event).toBeLessThan(100);
	expect(requests).toEqual([]);
});

test('the card lists all stations with the same coordinates', async ({ startSite }) => {
	const { stations } = await savedNetwork();
	const together = [...Map.groupBy(stations, ({ lon, lat }) => `${lon} ${lat}`).values()];
	const most = together.toSorted((a, b) => b.length - a.length)[0] ?? [];
	expect(most.length).toBe(5);
	const place: Place = [Number(most[0]?.lon), Number(most[0]?.lat)];
	const page = await openGlobe(await startSite());
	await jump(page, place, 8);

	await pointAt(page, place);

	const ids = await page.$$eval('main .card h3 + p', (all) => all.map((id) => id.textContent));
	expect(ids).toEqual(most.map(({ station }) => station));
});

test('the nearest station opens, and none that is more than a few pixels away', async ({
	startSite
}) => {
	// At zoom level 5 a degree of longitude is about 45 pixels wide.
	const beside: Place = [MIDDLE[0] - 0.3, MIDDLE[1]];
	const network = await networkAt({ ...here, beside: { at: beside } });
	const page = await openGlobe(await startSite({ network }));
	await jump(page, MIDDLE, 5);

	expect(await pointAt(page, MIDDLE, [-6, 0])).toEqual(['here']);
	expect(await pointAt(page, MIDDLE, [-8, 0])).toEqual(['beside']);
	expect(await pointAt(page, beside, [-9, 0])).toEqual(['beside']);
	expect(await pointAt(page, beside, [-12, 0])).toEqual([]);
	// The mark is at the station, not at the mouse.
	await pointAt(page, beside, [-5, 5]);
	const mark = await page.$eval('main .card', (card) => {
		const box =
			card.previousElementSibling?.querySelector('svg')?.getBoundingClientRect() ?? new DOMRect();
		return [box.x + box.width / 2, box.y + box.height / 2];
	});
	const [x, y] = await spotOf(page, beside);
	expect(mark[0]).toBeCloseTo(x, 0);
	expect(mark[1]).toBeCloseTo(y, 0);
});

test('a station behind the globe or less than half a degree behind the horizon does not open', async ({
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
			[horizon - 0.3, ['here']],
			[horizon - 0.02, ['here']],
			[horizon + 0.02, []],
			[horizon + 0.3, []],
			[horizon + 0.5, []],
			[horizon + 5, []],
			[175, []]
		] as const) {
			await jump(page, [side * distance, 0], 1.5);
			// The place on the screen is nearly always the same, and only a movement counts.
			await pointAt(page, [0, 0], [0, -200]);
			expect(await pointAt(page, [0, 0]), `${side * distance}`).toEqual(expected);
		}
	}
});

test('on the far side none of the saved stations opens', async ({ startSite }) => {
	const { stations } = await savedNetwork();
	const page = await openGlobe(await startSite());
	await jump(page, OPPOSITE);

	// Around Munich, on the other side of the globe, the stations are close together.
	const dense = stations.filter(({ name }) => /^MUENCHEN/.test(String(name)));
	expect(dense.length).toBeGreaterThan(2);
	for (const { lon, lat } of dense) {
		expect(await pointAt(page, [Number(lon), Number(lat)])).toEqual([]);
	}
});

test.for([
	[1920, 1080, 'mouse'],
	[360, 640, 'touch']
] as const)(
	'at %i × %i the card is completely visible at every edge of the window (%s)',
	async ([width, height, input], { startSite }) => {
		const network = await networkAt(here);
		const page = await openGlobe(await startSite({ network }), { width, height, input });
		const top = await page.$eval('header', (header) => header.getBoundingClientRect().bottom);
		const middle = (top + height) / 2;

		for (const [edge, wanted, inwards] of [
			['left', [3, middle], [1, 0]],
			['right', [width - 3, middle], [-1, 0]],
			['top', [width - 6, top + 3], [0, 1]],
			// On the phone the credit of the map lies at the bottom. This goes up to the globe.
			['bottom', [6, height - 3], [0, -1]],
			['middle', [width / 2, middle], [0, 1]]
		] as const) {
			await jump(page, MIDDLE, 5);
			await page.evaluate(
				(place, [x, y], [dx, dy]) => {
					const map = window.__ventusMap;
					if (!map) throw new Error('no map');
					while (document.elementFromPoint(x, y) !== map.getCanvas()) [x, y] = [x + dx, y + dy];
					const { left, top } = map.getContainer().getBoundingClientRect();
					for (let round = 0; round < 5; round++) {
						const now = map.project(place);
						map.panBy([now.x - (x - left), now.y - (y - top)], { animate: false });
					}
				},
				[...MIDDLE] as [number, number],
				[...wanted] as Spot,
				[...inwards] as Spot
			);
			await settle(page);
			const spot = await spotOf(page, MIDDLE);
			expect(Math.abs(spot[0] - wanted[0]), edge).toBeLessThan(2);
			expect(Math.abs(spot[1] - wanted[1]), edge).toBeLessThan(input === 'touch' ? 90 : 2);

			const names = input === 'touch' ? await tapAt(page, spot) : await pointAt(page, MIDDLE);

			expect(names, edge).toEqual(['here']);
			const box = await cardBox(page);
			expect(box.left, edge).toBeGreaterThanOrEqual(0);
			expect(box.top, edge).toBeGreaterThanOrEqual(top);
			expect(box.right, edge).toBeLessThanOrEqual(width);
			expect(box.bottom, edge).toBeLessThanOrEqual(height);
			expect(box.covered, edge).toEqual([]);
			// The mark at the edge must not make the page larger than the window.
			const size = await page.evaluate(() => {
				const { scrollWidth, scrollHeight } = document.documentElement;
				return [scrollWidth, scrollHeight];
			});
			expect(size, edge).toEqual([width, height]);
			if (input === 'mouse') expect(box.hidden, edge).toBe(0);
		}
	}
);

test.for(['en', 'ru'] as const)(
	'at 360 × 640 five stations with names of 41 letters stay inside the card (%s)',
	async (language, { startSite }) => {
		const names = ['A', 'B', 'C', 'D', 'E'].map((letter) => letter + 'W'.repeat(40));
		const at = { at: MIDDLE, temperature: -25.5 };
		const network = await networkAt(Object.fromEntries(names.map((name) => [name, at])));
		const options = { width: 360, height: 640, input: 'touch', language } as const;
		const page = await openGlobe(await startSite({ network }), options);

		expect(await tapAt(page, await spotOf(page, MIDDLE))).toEqual(names);

		const box = await cardBox(page);
		expect(box.left).toBeGreaterThanOrEqual(0);
		expect(box.right).toBeLessThanOrEqual(360);
		expect(box.bottom).toBeLessThanOrEqual(640);
		expect(box.hidden).toBeGreaterThan(0);
		const outside = await page.$eval('main .card', (card) => {
			const linesOutside = (start: 'left' | 'top', end: 'right' | 'bottom') => {
				const edges = card.getBoundingClientRect();
				const texts = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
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
			const sideways = linesOutside('left', 'right');
			const atStart = linesOutside('top', 'bottom');
			card.scrollTop = card.scrollHeight;
			const atEnd = linesOutside('top', 'bottom');
			const cut = [...card.querySelectorAll('*')].filter(
				(part) => part instanceof HTMLElement && part.scrollWidth > part.clientWidth + 1
			);
			return { sideways, atStart, atEnd, cut: cut.length };
		});
		expect(outside.sideways.count).toBeGreaterThan(50);
		expect(outside.sideways).toMatchObject({ before: 0, after: 0 });
		// Every line can be brought into sight by scrolling.
		expect(outside.atStart.before).toBe(0);
		expect(outside.atEnd.after).toBe(0);
	}
);

test('a tap opens the card, also a little beside the point, and a tap elsewhere closes it', async ({
	startSite
}) => {
	const network = await networkAt(here);
	const page = await openGlobe(await startSite({ network }), { input: 'touch' });
	const [x, y] = await spotOf(page, MIDDLE);

	expect(await tapAt(page, [x, y])).toEqual(['here']);
	expect(await tapAt(page, [x - 100, y])).toEqual([]);

	expect(await tapAt(page, [x - 14, y - 14])).toEqual(['here']);
	const card = await cardBox(page);
	expect(await tapAt(page, [card.left + 30, card.top + 30])).toEqual(['here']);
	const legend = await page.$eval('main section', (one) => one.getBoundingClientRect().toJSON());
	expect(await tapAt(page, [legend.left + 5, legend.top + 5])).toEqual([]);

	expect(await tapAt(page, [x, y - 40])).toEqual([]);
});

test('turning the globe with a finger opens no card, and closes an open one', async ({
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
			await finger.end();
		});
		return shown(page);
	};
	const before = await spotOf(page, MIDDLE);

	expect(await turn()).toEqual([]);

	const after = await spotOf(page, MIDDLE);
	expect(Math.hypot(after[0] - before[0], after[1] - before[1])).toBeGreaterThan(30);
	// The globe has glided on, perhaps until the station was behind the horizon.
	await jump(page, MIDDLE);
	expect(await tapAt(page, await spotOf(page, MIDDLE))).toEqual(['here']);
	expect(await turn()).toEqual([]);
});

test('the mouse reaches the link in the credit without the card closing', async ({ startSite }) => {
	const network = await networkAt(here);
	const page = await openGlobe(await startSite({ network }));
	const [x, y] = await spotOf(page, MIDDLE);
	expect(await pointAt(page, MIDDLE)).toEqual(['here']);
	const card = await page.$('main .card');
	const link = await page.$('main .card a');
	const box = await link?.boundingBox();
	if (!card || !link || !box) throw new Error('no link in the card');
	const [toX, toY] = [box.x + box.width / 2, box.y + box.height / 2];

	// Slowly, so that there is a search at each step, also between the reach of the point and the card.
	let between = 0;
	for (let step = 1; step <= 40; step++) {
		const spot: Spot = [x + ((toX - x) * step) / 40, y + ((toY - y) * step) / 40];
		await page.mouse.move(...spot);
		expect(await shown(page)).toEqual(['here']);
		const onGlobe = await page.evaluate(
			(x, y) => document.elementFromPoint(x, y) instanceof HTMLCanvasElement,
			...spot
		);
		if (onGlobe && Math.hypot(spot[0] - x, spot[1] - y) > 10) between++;
	}

	expect(between).toBeGreaterThan(0);
	expect(await link.evaluate((a) => a.matches(':hover'))).toBe(true);
	expect(await card.evaluate((one) => one.isConnected)).toBe(true);
});

test('a station on the way to the card opens if the mouse stays on it', async ({ startSite }) => {
	// At zoom level 5: 8 pixels to the right of the point and 20 below it.
	const between: Place = [MIDDLE[0] + 0.18, MIDDLE[1] - 0.29];
	const network = await networkAt({ ...here, between: { at: between } });
	const page = await openGlobe(await startSite({ network }));
	await jump(page, MIDDLE, 5);
	expect(await pointAt(page, MIDDLE)).toEqual(['here']);

	await pointAt(page, between);

	await expect.poll(() => shown(page)).toEqual(['between']);
});

test('the card closes when the mouse leaves the point or the card, and on turning and zooming', async ({
	startSite
}) => {
	const network = await networkAt(here);
	const page = await openGlobe(await startSite({ network }));
	const longitude = () => page.evaluate(() => window.__ventusMap?.getCenter().lng);
	const openCard = async () => {
		await pointAt(page, MIDDLE, [-200, 0]);
		expect(await pointAt(page, MIDDLE)).toEqual(['here']);
	};

	await openCard();
	expect(await pointAt(page, MIDDLE, [-30, 0])).toEqual([]);

	for (const goal of ['header', 'main section', '.globe canvas']) {
		await openCard();
		const { left, top, right } = await cardBox(page);
		await page.mouse.move((left + right) / 2, top + 20, { steps: 5 });
		expect(await shown(page)).toEqual(['here']);
		const box = await (await page.$(goal))?.boundingBox();
		if (!box) throw new Error(`no ${goal}`);
		await page.mouse.move(box.x + 5, box.y + (goal === '.globe canvas' ? 400 : 5));
		expect(await shown(page), goal).toEqual([]);
	}

	await openCard();
	const before = await longitude();
	const [x, y] = await spotOf(page, MIDDLE);
	await moving(page, async () => {
		await page.mouse.down();
		await page.mouse.move(x - 40, y, { steps: 4 });
		expect(await shown(page)).toEqual([]);
		await page.mouse.up();
	});
	expect(await longitude()).not.toBe(before);
	expect(await shown(page)).toEqual([]);

	await jump(page, MIDDLE);
	await openCard();
	await moving(page, () => page.mouse.wheel({ deltaY: -120 }));
	expect(await shown(page)).toEqual([]);
});

test('Escape closes the card, and it stays closed until the mouse has been elsewhere', async ({
	startSite
}) => {
	const network = await networkAt(here);
	const page = await openGlobe(await startSite({ network }));
	expect(await pointAt(page, MIDDLE)).toEqual(['here']);

	await page.keyboard.press('Escape');

	expect(await shown(page)).toEqual([]);
	expect(await pointAt(page, MIDDLE, [2, 2])).toEqual([]);
	expect(await pointAt(page, MIDDLE, [-60, 0])).toEqual([]);
	expect(await pointAt(page, MIDDLE)).toEqual(['here']);
});

test('pointing draws no frame of the globe, nor does an open card for 10 seconds', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite());
	await page.evaluate(() => {
		const drawn = { frames: 0 };
		Object.assign(window, { drawn });
		window.__ventusMap?.on('render', () => drawn.frames++);
	});
	const frames = () =>
		page.evaluate(() => (Reflect.get(window, 'drawn') as { frames: number }).frames);
	const [x, y] = await spotOf(page, [10, 50]);

	await page.mouse.move(x - 100, y);
	await page.mouse.move(x, y, { steps: 30 });
	expect(await shown(page)).not.toEqual([]);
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
