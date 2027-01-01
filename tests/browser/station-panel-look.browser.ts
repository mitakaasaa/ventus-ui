// How the panel on the globe looks, that it is always there, and where its parts are in a narrow
// window, on the built site.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import {
	clickAt,
	jump,
	MIDDLE,
	networkAt,
	openGlobe,
	overlaps,
	PARTS,
	settle,
	shown,
	spotOf,
	type Place
} from './globe.ts';
import { atRest } from './hand.ts';
import { FIRST_START, startFirefox, test } from './site.ts';
import { savedTiles, TILES_URL } from './tiles.ts';

test.beforeAll(startFirefox, FIRST_START);

/** Five stations at one place: more than there is room for. */
const FIVE = ['A', 'B', 'C', 'D', 'E'];
const fiveAt = (at: Place) =>
	networkAt(Object.fromEntries(FIVE.map((name) => [name, { at, temperature: 25 }])));

const boxOf = (page: Page, selector: string) =>
	page.$eval(selector, (one) => one.getBoundingClientRect().toJSON() as DOMRect);

async function countFrames(page: Page): Promise<() => Promise<number>> {
	await page.evaluate(() => {
		const drawn = { frames: 0 };
		Object.assign(window, { drawn });
		window.__ventusMap?.on('render', () => drawn.frames++);
	});
	return () => page.evaluate(() => (Reflect.get(window, 'drawn') as { frames: number }).frames);
}

/** The parts of the panel that are glass, and what else in it has a background or a blur. */
function glasses(page: Page): Promise<string[]> {
	return page.$eval('.panel', (panel) =>
		[panel, ...panel.querySelectorAll('*:not(button, button *, [role=img] *, span)')]
			.filter((one) => {
				const { backgroundColor, backdropFilter } = getComputedStyle(one);
				return backgroundColor !== 'rgba(0, 0, 0, 0)' || backdropFilter !== 'none';
			})
			.map((one) => one.classList[0] ?? one.tagName)
	);
}

/** The radius of the corners of each glass. */
const cornersOf = (page: Page, selectors: readonly string[]) =>
	page.evaluate(
		(all) =>
			all.map((selector) => {
				const one = document.querySelector(selector);
				return one && getComputedStyle(one).borderRadius;
			}),
		selectors
	);

type Colour = readonly [red: number, green: number, blue: number];

/** The colours of a row of pixels, as the window shows them. */
async function pixels(page: Page, x: number, y: number, width: number): Promise<Colour[]> {
	const png = await page.screenshot({ encoding: 'base64', clip: { x, y, width, height: 1 } });
	return page.evaluate(async (png) => {
		const image = new Image();
		image.src = `data:image/png;base64,${png}`;
		await image.decode();
		const canvas = new OffscreenCanvas(image.width, 1);
		const context = canvas.getContext('2d');
		if (!context) throw new Error('no canvas');
		context.drawImage(image, 0, 0);
		const { data } = context.getImageData(0, 0, image.width, 1);
		return Array.from(
			{ length: image.width },
			(_, i) => [data[4 * i] ?? 0, data[4 * i + 1] ?? 0, data[4 * i + 2] ?? 0] as const
		);
	}, png);
}

/** As WCAG 2 defines them. */
function luminance(colour: Colour): number {
	const [r = 0, g = 0, b = 0] = colour.map((channel) => {
		const c = channel / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(one: Colour, other: Colour): number {
	const [dark = 0, light = 0] = [luminance(one), luminance(other)].toSorted((a, b) => a - b);
	return (light + 0.05) / (dark + 0.05);
}

test('the glass has an edge and a colour that stand out from land, sea and background, and is dense enough', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite({ network: await fiveAt(MIDDLE) }));
	expect(await clickAt(page, MIDDLE)).toEqual(FIVE);
	expect(await glasses(page)).toEqual(['panel']);
	expect(await cornersOf(page, ['.panel'])).toEqual(['12px']);
	const { right, top } = await boxOf(page, '.panel');
	/** Fills the globe with one colour, and returns what is beside, on and inside of the right edge. */
	const across = async (colour: string, zoom: number) => {
		await page.evaluate((colour) => {
			const map = window.__ventusMap;
			for (const { id } of map?.getStyle().layers ?? []) {
				if (id !== 'land') map?.setLayoutProperty(id, 'visibility', 'none');
			}
			map?.setPaintProperty('land', 'background-color', colour);
		}, colour);
		await jump(page, MIDDLE, zoom);
		const row = await pixels(page, right - 20, top + 200, 40);
		const [inside, edge, beside] = [row[5], row[19], row[30]];
		if (!inside || !edge || !beside) throw new Error('no pixels');
		return { inside, edge, beside };
	};

	for (const [name, colour, zoom, seen] of [
		['land', '#000000', 5, [0, 0, 0]],
		['sea', '#111820', 5, [0x11, 0x18, 0x20]],
		// So small that there is nothing but the page beside the panel.
		['background', '#ffffff', 0, [0, 0, 0]]
	] as const) {
		const { inside, edge, beside } = await across(colour, zoom);
		expect(beside, name).toEqual(seen);
		expect(contrast(edge, beside), name).toBeGreaterThanOrEqual(3);
		expect(luminance(inside), name).toBeGreaterThan(luminance(beside));
	}

	// Brighter than anything that the globe draws. A whole bright globe is the same with and without blur.
	const { inside, beside } = await across('#fffff2', 5);
	expect(beside).toEqual([0xff, 0xff, 0xf2]);
	const colours = await page.$eval('.panel', (panel) => {
		const all = [...panel.querySelectorAll('p, h2, h3, dt, dd, time, a, li, span, svg')];
		return [...new Set(all.map((one) => getComputedStyle(one).color))];
	});
	expect(colours.length).toBeGreaterThanOrEqual(3);
	for (const colour of colours) {
		const [r = 0, g = 0, b = 0] = (colour.match(/\d+/g) ?? []).map(Number);
		expect(contrast([r, g, b], inside), colour).toBeGreaterThanOrEqual(4.5);
	}
});

/** Where the lines of a text are, without the empty room beside them. */
const textBox = (page: Page, selector: string) =>
	page.$eval(selector, (one) => {
		const range = document.createRange();
		range.selectNodeContents(one);
		return range.getBoundingClientRect().toJSON() as DOMRect;
	});

test('the panel is in the same place while the stations load, when they are there, and without a globe', async ({
	startSite
}) => {
	const site = await startSite({ behaviour: { kind: 'silent' } });
	const place = { left: 20, right: 372, bottom: 780 };

	const page = await site.open('/globe', { answers: await savedTiles() });
	await page.waitForSelector('.scale [role=status]');
	const loading = await boxOf(page, '.panel');
	expect(loading).toMatchObject(place);
	expect(loading.top).toBe((await boxOf(page, 'header')).bottom + 20);
	await settle(page);
	expect(await boxOf(page, '.panel')).toEqual(loading);

	// The server of that site loads again only after a while, so another one gives the stations.
	const ready = await startSite({ network: await fiveAt(MIDDLE) });
	for (const [width, height] of [
		[1280, 800],
		[640, 640],
		[360, 640]
	] as const) {
		for (const language of ['en', 'ru']) {
			const name = `${width}, ${language}`;
			const without = await ready.open('/globe', { width, height, language, webGl: false });
			await without.waitForSelector('.globe [role=alert]');
			await without.waitForSelector('.scale [role=img]');
			if (width === 1280) expect(await boxOf(without, '.panel'), name).toEqual(loading);
			const message = await textBox(without, '.globe [role=alert] span');
			const credit = await boxOf(without, PARTS.credit);
			const panel = await boxOf(without, width < 640 ? '.scale' : '.panel');
			if (width < 640) expect(message.top, name).toBeGreaterThan(panel.bottom);
			else expect(Math.min(message.left, credit.left), name).toBeGreaterThanOrEqual(panel.right);
			expect(message.bottom, name).toBeLessThanOrEqual(credit.top);
		}
	}
});

test('at 640 × 640, the narrowest window with one panel, it covers no message, button or credit', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite({ network: await fiveAt(MIDDLE) }), {
		...{ width: 640, height: 640 },
		answers: [[TILES_URL, 'refused']],
		// MapLibre writes the error as an object, of which the test sees no text.
		expectedErrors: [/JSHandle@error/, /openfreemap/]
	});
	await page.waitForSelector(PARTS.message);

	for (const language of ['ru', 'en']) {
		await page.click(`header button[lang=${language}]`);
		await settle(page);
		expect(await overlaps(page, { ...PARTS, panel: '.panel' }), language).toEqual([]);
	}
});

test.for(['en', 'ru'])(
	'at 360 × 640 a tapped station is at the bottom, above the credit, and the globe between can be used (%s)',
	async (language, { startSite }) => {
		const page = await openGlobe(await startSite({ network: await fiveAt(MIDDLE) }), {
			...{ width: 360, height: 640, input: 'touch', language },
			answers: [[TILES_URL, 'refused']],
			// MapLibre writes the error as an object, of which the test sees no text.
			expectedErrors: [/JSHandle@error/, /openfreemap/]
		});
		await page.waitForSelector(PARTS.message);
		const globe = await boxOf(page, '.globe');
		const credit = await boxOf(page, PARTS.credit);
		/** Which of these parts can be touched in their middle. */
		const touchable = () =>
			page.evaluate(
				(parts) =>
					Object.entries(parts)
						.filter(([, selector]) => {
							const part = document.querySelector(selector);
							if (!part) return false;
							const { x, y, width, height } = part.getBoundingClientRect();
							return part.contains(document.elementFromPoint(x + width / 2, y + height / 2));
						})
						.map(([name]) => name),
				{ zoom: '.globe button', credit: PARTS.credit }
			);
		expect(await touchable()).toEqual(['zoom', 'credit']);
		expect(await glasses(page)).toEqual(['scale']);

		await page.touchscreen.tap(...(await spotOf(page, MIDDLE)));

		expect(await shown(page)).toEqual(FIVE);
		expect(await glasses(page)).toEqual(['scale', 'station']);
		expect(await cornersOf(page, ['.scale', '.station'])).toEqual(['12px', '12px']);
		const [scale, station] = [await boxOf(page, '.scale'), await boxOf(page, '.station')];
		expect(scale).toMatchObject({ left: 0, width: 360, top: globe.top });
		expect(station).toMatchObject({ left: 0, width: 360 });
		expect(station.height).toBeLessThanOrEqual(globe.height / 2);
		expect(station.bottom).toBeLessThanOrEqual(credit.top);
		expect(credit.top - station.bottom).toBeLessThan(8);
		expect(station.top - scale.bottom).toBeGreaterThanOrEqual(88);
		expect(await touchable()).toEqual(['credit']);

		// What does not fit scrolls inside.
		const hidden = await page.$eval('.station', (one) => {
			one.scrollTop = one.scrollHeight;
			return one.scrollTop;
		});
		expect(hidden).toBeGreaterThan(100);

		// Turning with a finger, in the free part between the two.
		const free = [180, (scale.bottom + station.top) / 2] as const;
		const longitude = () => page.evaluate(() => window.__ventusMap?.getCenter().lng);
		const before = await longitude();
		const finger = await page.touchscreen.touchStart(...free);
		for (const by of [5, 20, 60]) await finger.move(free[0] - by, free[1]);
		await finger.end();
		await atRest(page);
		expect(await longitude()).not.toBeCloseTo(before ?? NaN, 1);
		expect(await shown(page)).toEqual(FIVE);

		// The station has turned away from here, or the tap would choose it anew.
		await jump(page, [-60, 0]);
		await page.touchscreen.tap(...free);
		expect(await shown(page)).toEqual([]);
		expect(await page.$('.station')).toBeNull();
		expect(await touchable()).toEqual(['zoom', 'credit']);
		expect(await overlaps(page, PARTS)).toEqual([]);
		// What to do, in one line that fits this window.
		expect(await page.$eval('.scale > p', (hint) => (hint as HTMLElement).innerText)).toBe(
			language === 'en'
				? 'Click or tap a point to see its station'
				: 'Нажмите на точку, чтобы увидеть станцию'
		);
	}
);

test('a change of the width across 640 pixels keeps the open station', async ({ startSite }) => {
	const page = await openGlobe(await startSite({ network: await fiveAt(MIDDLE) }));
	expect(await clickAt(page, MIDDLE)).toEqual(FIVE);
	await page.$eval('.panel h3', (opened) => Object.assign(window, { opened }));

	for (const [width, glass] of [
		[639, ['scale', 'station']],
		[640, ['panel']],
		[360, ['scale', 'station']],
		[1280, ['panel']]
	] as const) {
		await page.setViewport({ width, height: 800 });
		await page.waitForFunction((width) => innerWidth === width, {}, width);
		await settle(page);

		expect(await shown(page), `${width}`).toEqual(FIVE);
		expect(await glasses(page), `${width}`).toEqual(glass);
		// The same element, not a new one with the same name.
		const isSame = await page.$eval('.panel h3', (one) => one === Reflect.get(window, 'opened'));
		expect(isSame, `${width}`).toBe(true);
	}
});

// Reduced motion only takes movements away, and here is none to begin with.
test('an opened station is in its place at once and does not move, and the globe draws nothing for it', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite({ network: await fiveAt(MIDDLE) }), {
		...{ width: 360, height: 640, input: 'touch' }
	});
	const frames = await countFrames(page);
	await page.evaluate(() => {
		const places: string[] = [];
		Object.assign(window, { places });
		const look = () => {
			const station = document.querySelector('.station');
			if (station) {
				const { x, y, width, height } = station.getBoundingClientRect();
				const { opacity, transform } = getComputedStyle(station);
				const running = document.getAnimations().length;
				places.push(JSON.stringify([x, y, width, height, opacity, transform, running]));
			}
			requestAnimationFrame(look);
		};
		look();
	});

	const [x, y] = await spotOf(page, MIDDLE);
	// MapLibre itself draws a frame for each tap, also for one on nothing.
	await page.touchscreen.tap(x - 90, y - 60);
	expect(await shown(page)).toEqual([]);
	await atRest(page);
	const ofTap = await frames();
	expect(ofTap).toBeLessThanOrEqual(1);

	await page.touchscreen.tap(x, y);
	await page.waitForFunction(() => (Reflect.get(window, 'places') as string[]).length > 30);
	await atRest(page);

	const places = await page.evaluate(() => Reflect.get(window, 'places') as string[]);
	expect([...new Set(places)]).toHaveLength(1);
	expect(places[0]).toMatch(/"1","none",0\]$/);
	expect((await frames()) - ofTap).toBe(ofTap);
});
