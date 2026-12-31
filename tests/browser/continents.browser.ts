// Names of continents are shown while the whole globe is in the window, and not closer. Whether it is
// there is asked of MapLibre here, not of the calculation of the site.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import { jump, openGlobe, settle, type Place } from './globe.ts';
import { atRest, gesture, steadyClock } from './hand.ts';
import { FIRST_START, startFirefox, test } from './site.ts';

test.beforeAll(startFirefox, FIRST_START);

/** The middle of the first view, and one at the equator, where the globe is smaller at a level. */
const MIDDLES: readonly Place[] = [
	[5, 48],
	[20, 0]
];

interface Seen {
	/** Whether the names of continents are switched on. */
	readonly shown: boolean;
	/** Whether the middle of no side of the map lies on the globe. */
	readonly whole: boolean;
	readonly zoom: number;
	readonly latitude: number;
}

/** Jumps to each of these levels in turn, if any are given, and says what is there. */
function look(page: Page, levels: readonly number[] = []): Promise<Seen[]> {
	return page.evaluate(
		(levels) => {
			const map = window.__ventusMap;
			if (!map) throw new Error('no map');
			const see = (): Seen => {
				const { clientWidth: width, clientHeight: height } = map.getContainer();
				// Beside the globe, a point of the window is no place of it: there and back leads elsewhere.
				const onGlobe = ([x, y]: [number, number]) => {
					const back = map.project(map.unproject([x, y]));
					return Math.hypot(back.x - x, back.y - y) < 1;
				};
				return {
					shown: map.getLayoutProperty('continents', 'visibility') !== 'none',
					whole: !onGlobe([width / 2, 0]) && !onGlobe([0, height / 2]),
					zoom: map.getZoom(),
					latitude: map.getCenter().lat
				};
			};
			if (levels.length === 0) return [see()];
			return levels.map((zoom) => {
				map.jumpTo({ zoom });
				return see();
			});
		},
		[...levels]
	);
}

async function lookNow(page: Page): Promise<Seen> {
	const [seen] = await look(page);
	if (!seen) throw new Error('nothing seen');
	return seen;
}

/** The names of continents that are on the screen. */
function drawnNames(page: Page): Promise<string[]> {
	return page.evaluate(() =>
		(window.__ventusMap?.queryRenderedFeatures({ layers: ['continents'] }) ?? []).map((one) =>
			String(one.properties['name:en'])
		)
	);
}

/** The highest of the levels from 0 on, in steps of a quarter, at which the globe is whole. */
const lastWhole = (seen: readonly Seen[]) =>
	Math.max(...seen.filter(({ whole }) => whole).map(({ zoom }) => zoom));

const QUARTERS = Array.from({ length: 19 }, (_, step) => step / 4);

test.for([
	[1920, 1080],
	[1280, 800],
	[360, 640]
] as const)(
	'in a window of %i x %i names of continents go when the globe no longer fits',
	async ([width, height], { startSite }) => {
		const page = await openGlobe(await startSite(), { width, height });
		expect(await lookNow(page)).toMatchObject({ shown: true, whole: true });

		for (const middle of MIDDLES) {
			await jump(page, middle, 0);
			const seen = await look(page, [...QUARTERS, ...QUARTERS.toReversed()]);

			expect(seen.filter(({ shown, whole }) => shown !== whole)).toEqual([]);
			expect(new Set(seen.map(({ whole }) => whole))).toEqual(new Set([true, false]));

			// Not only switched on: they are drawn up to the last step, and not at the next one.
			const last = lastWhole(seen);
			await jump(page, middle, last);
			expect(await drawnNames(page)).not.toEqual([]);
			await jump(page, middle, last + 0.25);
			expect(await drawnNames(page)).toEqual([]);
		}
	}
);

test('a new size of the window hides and shows them', async ({ startSite }) => {
	const page = await openGlobe(await startSite());
	const { zoom } = await lookNow(page);

	for (const [width, height, whole] of [
		[1280, 450, false],
		[1280, 800, true],
		[360, 800, false],
		[1920, 1080, true]
	] as const) {
		await page.setViewport({ width, height });

		await expect
			.poll(() => lookNow(page), { timeout: 10_000 })
			.toMatchObject({ shown: whole, whole, zoom });
	}
});

/** Counts the changes of the visibility of the layers from now on. */
async function countSwitches(page: Page): Promise<() => Promise<number>> {
	await page.evaluate(() => {
		const map = window.__ventusMap;
		if (!map) throw new Error('no map');
		const counted = { switches: 0 };
		Object.assign(window, { counted });
		const set = map.setLayoutProperty.bind(map);
		map.setLayoutProperty = (layer, property, value, options) => {
			if (property === 'visibility') counted.switches++;
			return set(layer, property, value, options);
		};
	});
	return () =>
		page.evaluate(() => (Reflect.get(window, 'counted') as { switches: number }).switches);
}

/**
 * How fast the mouse drags the globe from the middle of the window, in pixels per second: up and back
 * down, which each time turns it by about 20 degrees of latitude.
 */
const DRAGS = [
	[100, -500],
	[-100, 500]
] as const;

/** Turns the globe by mouse, which keeps its size. Says what is there at first and after each turn. */
async function turn(page: Page): Promise<Seen[]> {
	// However long this computer needs for a frame, the globe is drawn while the hand moves.
	await steadyClock(page);
	const seen = [await lookNow(page)];
	for (const speed of DRAGS) {
		// The hand rests before it lets go, so that the globe does not glide on.
		await gesture(page, 'mouse', { from: [640, 450], speed, moving: 400, resting: 150 });
		await atRest(page);
		seen.push(await lookNow(page));
	}
	return seen;
}

test.for([
	['just before', -0.01, true],
	['just after', 0.01, false]
] as const)('turning %s they go does not switch them', async ([, offset, whole], { startSite }) => {
	const page = await openGlobe(await startSite());
	// The level at which the globe fills the window, found by halving.
	let [inside, outside] = [1, 4];
	while (outside - inside > 0.001) {
		const half = (inside + outside) / 2;
		const [seen] = await look(page, [half]);
		if (seen?.whole) inside = half;
		else outside = half;
	}
	await look(page, [inside + offset]);
	expect(await lookNow(page)).toMatchObject({ shown: whole, whole });
	const switches = await countSwitches(page);

	const seen = await turn(page);

	const latitudes = seen.map(({ latitude }) => latitude);
	for (const [i, latitude] of latitudes.slice(1).entries()) {
		expect(Math.abs(latitude - (latitudes[i] ?? NaN))).toBeGreaterThan(10);
	}
	for (const one of seen) expect(one).toMatchObject({ shown: whole, whole });
	expect(await switches()).toBe(0);
});

test('a change of the language reaches them, also while they are hidden', async ({ startSite }) => {
	const page = await openGlobe(await startSite());
	const { zoom } = await lookNow(page);
	const textField = () =>
		page.evaluate(() =>
			JSON.stringify(window.__ventusMap?.getLayoutProperty('continents', 'text-field'))
		);

	await page.click('header button[lang=ru]');
	await expect.poll(textField).toContain('name:ru');
	expect((await lookNow(page)).shown).toBe(true);

	await look(page, [zoom + 1]);
	await page.click('header button[lang=en]');
	await expect.poll(textField).not.toContain('name:ru');
	expect((await lookNow(page)).shown).toBe(false);

	await look(page, [zoom]);
	await settle(page);
	expect(await drawnNames(page)).toContain('Europe');
});

test('while they are hidden the resting globe draws no frames', async ({ startSite }) => {
	const page = await openGlobe(await startSite());
	const { zoom } = await lookNow(page);
	await look(page, [zoom + 1]);
	await settle(page);
	// This is what the tiles are loaded anew from after they failed: it has to stay hidden.
	const visibility = await page.evaluate(
		() => window.__ventusMap?.getStyle().layers.find(({ id }) => id === 'continents')?.layout
	);
	expect(visibility).toMatchObject({ visibility: 'none' });

	const frames = await page.evaluate(async () => {
		let drawn = 0;
		window.__ventusMap?.on('render', () => drawn++);
		await new Promise((resolve) => setTimeout(resolve, 3_000));
		return drawn;
	});

	expect(frames).toBe(0);
});
