// The globe rests while there is nothing to draw, and `?debug` shows what it draws.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import { openGlobe, overlaps, PARTS, stationsDrawn } from './globe.ts';
import { FIRST_START, startFirefox, test } from './site.ts';
import { TILES_URL } from './tiles.ts';

test.beforeAll(startFirefox, FIRST_START);

const DISPLAY = '.globe section:has(table)';

/** Counts the frames of the globe from now on. */
async function countFrames(page: Page): Promise<() => Promise<number>> {
	await page.evaluate(() => {
		const drawn = { frames: 0 };
		Object.assign(window, { drawn });
		window.__ventusMap?.on('render', () => drawn.frames++);
	});
	return () => page.evaluate(() => (Reflect.get(window, 'drawn') as { frames: number }).frames);
}

/** So that a count of 0 cannot come from an event that never arrives. */
function drawOne(page: Page): Promise<void> {
	return page.evaluate(async () => {
		window.__ventusMap?.triggerRepaint();
		await window.__ventusMap?.once('render');
	});
}

/** The numbers of the display: rows with the last and all movements, then the frames. */
function shownNumbers(page: Page) {
	return page.$eval(DISPLAY, (display) => ({
		movements: [...display.querySelectorAll('tbody tr')].map((row) =>
			[...row.querySelectorAll('td')].map((cell) => cell.textContent.trim())
		),
		frames: display.querySelector('p')?.textContent.replace(/\D/g, '')
	}));
}

test.for(['/globe', '/globe?debug'])(
	'%s with all stations draws no frames for 10 seconds while nobody touches it',
	async (path, { startSite }) => {
		const page = await openGlobe(await startSite(), {}, path);
		expect((await page.$(DISPLAY)) !== null).toBe(path.endsWith('?debug'));
		const frames = await countFrames(page);

		await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 10_000)));

		expect(await frames()).toBe(0);
		await drawOne(page);
		expect(await frames()).toBe(1);
	}
);

test('in a hidden tab the globe draws no frames, nor when it is shown again', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite());
	const frames = await countFrames(page);
	const isHidden = () => page.evaluate(() => document.hidden);
	expect(await isHidden()).toBe(false);

	const other = await page.browserContext().newPage();
	await other.bringToFront();
	expect(await isHidden()).toBe(true);
	await other.evaluate(() => new Promise((resolve) => setTimeout(resolve, 5_000)));
	expect(await isHidden()).toBe(true);
	expect(await frames()).toBe(0);

	await page.bringToFront();
	expect(await isHidden()).toBe(false);
	await drawOne(page);
	expect(await frames()).toBe(1);
});

test('the display counts the frames and movements of the globe, and a reset draws nothing', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite(), {}, '/globe?debug');
	const nothing = {
		movements: [
			['–no value', '–no value'],
			['–no value', '–no value'],
			['–no value', '0.0']
		],
		frames: '0'
	};
	expect(Number((await shownNumbers(page)).frames)).toBeGreaterThan(0);
	const frames = await countFrames(page);

	await page.click(`${DISPLAY} button`);
	await expect.poll(() => shownNumbers(page)).toEqual(nothing);
	expect(await frames()).toBe(0);

	for (const label of ['Zoom in', 'Zoom out']) {
		await page.click(`button[aria-label="${label}"]`);
		await page.evaluate(() => window.__ventusMap?.once('idle').then(() => {}));
	}
	// How large the numbers are says nothing here: this browser draws without a graphics card.
	const number = expect.stringMatching(/^[\d,.]+$/);
	await expect
		.poll(() => shownNumbers(page))
		.toEqual({
			movements: [
				[number, number],
				[number, number],
				[number, number]
			],
			frames: String(await frames())
		});
	const [, , duration] = (await shownNumbers(page)).movements;
	expect(Number(duration?.[1])).toBeGreaterThan(Number(duration?.[0]));
});

test('the code of the display is loaded only with ?debug', async ({ startSite }) => {
	const site = await startSite();
	const scriptsOfDisplay = async (path: string) => {
		const page = await openGlobe(site, {}, path);
		const files = await page.evaluate(() =>
			performance.getEntriesByType('resource').map(({ name }) => name)
		);
		const texts = await Promise.all(
			files.filter((file) => /\.m?js$/.test(file)).map(async (file) => (await fetch(file)).text())
		);
		return texts.filter((text) => text.includes('Longest frame')).length;
	};

	expect(await scriptsOfDisplay('/globe')).toBe(0);
	expect(await scriptsOfDisplay('/globe?debug')).toBe(1);
});

test('the display covers no other part, also while the map is missing', async ({ startSite }) => {
	const page = await openGlobe(
		await startSite(),
		// MapLibre writes the error as an object, of which the test sees no text.
		{ answers: [[TILES_URL, 'refused']], expectedErrors: [/JSHandle@error/, /openfreemap/] },
		'/globe?debug'
	);
	await page.waitForSelector(PARTS.message);

	for (const [width, height] of [
		[1280, 800],
		[360, 640]
	] as const) {
		await page.setViewport({ width, height });
		for (const language of ['ru', 'en'] as const) {
			await page.click(`header button[lang=${language}]`);
			await stationsDrawn(page);
			expect(await overlaps(page, { ...PARTS, display: DISPLAY })).toEqual([]);
		}
	}
});
