// The name of a country is shown only when it fits into the country. What the globe draws is compared
// here with the saved areas of the countries, not with the calculation that decides about it.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import countryLevels from '../../src/lib/globe/country-levels.json' with { type: 'json' };
import type { CountryName } from '../../src/lib/globe/moved-names.ts';
import { lowestZoom, MAX_ZOOM } from '../../src/lib/globe/view.ts';
import {
	measureText,
	project,
	readAreas,
	readPoints,
	type Area,
	type Corner
} from '../../scripts/country-levels.ts';
import { jump, openGlobe, settle, type Place } from './globe.ts';
import { steadyClock } from './hand.ts';
import { FIRST_START, startFirefox, test, type Site } from './site.ts';
import { savedTiles, serveSavedTiles } from './tiles.ts';

test.beforeAll(startFirefox, FIRST_START);

/**
 * Of all sizes, from Russia to Luxembourg. All of them are in the saved tiles, unlike Bhutan for example:
 * its point lies just east of the only tile of level 2 there.
 */
const COUNTRIES = [
	...['RU', 'CA', 'US', 'CN', 'BR', 'AU', 'IN', 'ID', 'ZA', 'CL', 'FR', 'NO', 'JP'],
	...['DE', 'VN', 'IT', 'GB', 'HR', 'PT', 'AT', 'CH', 'DK', 'SK', 'SI', 'LU']
];

/** From this level on every country has its name. */
const ALL_FROM = 9;

const levels: Readonly<Record<string, CountryName>> = countryLevels;
const [points, areas] = await Promise.all([readPoints(), readAreas()]);

function placeOf(country: string): Place {
	const { lng, lat } = levels[country]?.moved ?? points[country] ?? { lng: NaN, lat: NaN };
	return [lng, lat];
}

function contains({ rings }: Area, [lng, lat]: Corner): boolean {
	let inside = false;
	for (const ring of rings) {
		for (const [i, to] of ring.entries()) {
			const from = ring[i - 1];
			if (!from || from[1] > lat === to[1] > lat) continue;
			if (lng < from[0] + ((to[0] - from[0]) * (lat - from[1])) / (to[1] - from[1])) {
				inside = !inside;
			}
		}
	}
	return inside;
}

/** The part of a country that carries its name. */
function partWithName(country: string): Area {
	const part = areas[country]?.find((one) => contains(one, placeOf(country)));
	if (!part) throw new Error(`the name of ${country} is not on land`);
	return part;
}

interface Drawn {
	readonly level: number;
	/** Pixels of the letters, from the point of the name. */
	readonly pixels: Corner[];
	/** All names that have room on the map, in English. */
	readonly names: string[];
	/** The places under the letters of the name. None if it is not drawn. */
	readonly letters: Corner[];
}

/** Puts the name of a country into the middle at each of these levels, and looks for its letters. */
function drawnAt(page: Page, country: string, levels: readonly number[]): Promise<Drawn[]> {
	return page.evaluate(
		async (country, center, levels) => {
			const map = window.__ventusMap;
			if (!map) throw new Error('no map');
			map.setPaintProperty('places', 'text-color', [
				'case',
				['==', ['get', 'iso_a2'], country],
				'#fff',
				'transparent'
			]);
			const { width, height } = map.getCanvas();
			const copy = new OffscreenCanvas(width, height).getContext('2d', {
				willReadFrequently: true
			});
			if (!copy) throw new Error('the picture cannot be copied');

			/** Goes there, and copies the picture of the map. */
			const look = (level: number) => {
				map.jumpTo({ center, zoom: level });
				return new Promise<void>((resolve) => {
					// It comes while the map is being drawn. Only then its picture can be read.
					map.once('idle', () => {
						copy.clearRect(0, 0, width, height);
						copy.drawImage(map.getCanvas(), 0, 0);
						resolve();
					});
				});
			};

			const seen = [];
			for (const level of levels) {
				await look(level);
				// An enlarged tile of level 1 has the name up to 180 pixels beside its place at level 12.
				const all = map.queryRenderedFeatures({ layers: ['places'] });
				const name = all.find(({ properties }) => properties.iso_a2 === country)?.geometry;
				if (name && 'coordinates' in name) {
					const at = map.unproject(map.project(name.coordinates.flat(2) as [number, number]));
					const [from, to] = [map.project(center), map.project(at)];
					if (Math.hypot(from.x - to.x, from.y - to.y) > 20) {
						center = [at.lng, at.lat];
						await look(level);
					}
				}
				const { data } = copy.getImageData(0, 0, width, height);
				const letters: [number, number][] = [];
				const pixels: [number, number][] = [];
				const point = map.project(center);
				// Every second pixel of every second row. Less than half of one is its blurred edge.
				for (let y = 0; y < height; y += 2) {
					for (let x = 0; x < width; x += 2) {
						if ((data[(y * width + x) * 4 + 3] ?? 0) < 128) continue;
						const { lng, lat } = map.unproject([x + 0.5, y + 0.5]);
						letters.push([lng, lat]);
						pixels.push([x + 0.5 - point.x, y + 0.5 - point.y]);
					}
				}
				const names = all.map(({ properties }) => String(properties['name:en']));
				seen.push({ level, letters, pixels, names });
			}
			return seen;
		},
		country,
		[...placeOf(country)] as [number, number],
		[...levels]
	);
}

/** The globe with nothing but the letters of names, which appear without fading. */
async function openNames(site: Site, language: string, width = 300): Promise<Page> {
	const page = await openGlobe(site, { language, width, height: 420, direct: true });
	// Firefox cannot be told by the test to prefer reduced motion for one page.
	await page.evaluateOnNewDocument(() => {
		const original = window.matchMedia.bind(window);
		window.matchMedia = (query) =>
			original(query.includes('prefers-reduced-motion') ? 'all' : query);
		// Frames as fast as the computer can: else over a thousand views would wait for the screen.
		window.requestAnimationFrame = (draw) =>
			window.setTimeout(() => draw(performance.now())) as unknown as number;
		window.cancelAnimationFrame = (id) => window.clearTimeout(id);
	});
	await page.goto(`${site.url}/globe`);
	await settle(page);
	await page.evaluate(() => {
		const map = window.__ventusMap;
		for (const { id } of map?.getStyle().layers ?? []) {
			if (id !== 'places') map?.setLayoutProperty(id, 'visibility', 'none');
		}
		map?.setLayerZoomRange('continents', 24, 24);
		map?.setPaintProperty('places', 'text-halo-width', 0);
	});
	return page;
}

test.for(['en', 'ru'] as const)(
	'at every level the whole name lies in the country, or it is not shown (%s)',
	{ timeout: 180_000 },
	async (language, { startSite, onTestFinished }) => {
		const tiles = await serveSavedTiles();
		onTestFinished(() => tiles.stop());

		const page = await openNames(await startSite({ tilesUrl: tiles.url }), language);
		for (const country of COUNTRIES) {
			const part = partWithName(country);
			const lowest = Math.ceil(2 * lowestZoom(0, placeOf(country)[1])) / 2;
			const steps = Array.from({ length: 2 * (MAX_ZOOM - lowest) + 1 }, (_, i) => lowest + i / 2);

			const seen = await drawnAt(page, country, steps);

			const outside = seen.filter(({ letters }) => letters.some((at) => !contains(part, at)));
			const label = `${country} ${language}`;
			expect
				.soft(
					outside.map(({ level }) => level),
					`${label} reaches out`
				)
				.toEqual([]);
			const shown = seen.filter(({ letters }) => letters.length > 0).map(({ level }) => level);
			const from = levels[country]?.[language] ?? NaN;
			// Level 0 is for names that also fit below it.
			const wanted = steps.filter((level) => level >= from || from === 0);
			expect.soft(shown, `${label} is shown`).toEqual(wanted);
		}
	}
);

/** Which names of countries do not fit into them at a level if they are in the middle. */
function tooLarge(countries: readonly string[], level: number): string[] {
	return countries.filter((country) => {
		const place = placeOf(country);
		const { left, top, right, bottom } = measureText(points[country]?.['name:en'] ?? '', level);
		return partWithName(country).rings.some((ring) =>
			ring.some(([lng, lat], i) => {
				const [fromLng, fromLat] = ring[i - 1] ?? [lng, lat];
				// Farther than any name reaches, and nearer than the hidden half of the globe.
				if (Math.abs(lng - place[0]) > 60) return false;
				return [0, 0.25, 0.5, 0.75].some((part) => {
					const at = [lng + (fromLng - lng) * part, lat + (fromLat - lat) * part] as const;
					const { x, y } = project(at, place, level);
					return left < x && x < right && top < y && y < bottom;
				});
			})
		);
	});
}

test('zooming into Switzerland shows no name that is larger than its country', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite(), {
		width: 700,
		height: 600,
		answers: await savedTiles({ near: true })
	});
	// However long this computer needs for a frame, there are many on the way.
	await steadyClock(page);

	const pictures = await page.evaluate(
		(center) =>
			new Promise<{ zoom: number; countries: string[] }[]>((resolve) => {
				const map = window.__ventusMap;
				if (!map) throw new Error('no map');
				const pictures: { zoom: number; countries: string[] }[] = [];
				map.on('render', () => {
					const countries = map
						.queryRenderedFeatures({ layers: ['places'] })
						.filter(({ properties }) => properties.class === 'country')
						.map(({ properties }) => String(properties.iso_a2));
					pictures.push({ zoom: map.getZoom(), countries });
				});
				map.once('idle', () => resolve(pictures));
				map.easeTo({ center, zoom: 12, duration: 4000 });
			}),
		[...placeOf('CH')] as [number, number]
	);

	const zooms = pictures.map(({ zoom }) => zoom);
	expect(Math.min(...zooms)).toBeLessThan(2.5);
	expect(Math.max(...zooms)).toBe(12);
	expect(new Set(zooms).size).toBeGreaterThan(50);
	expect(new Set(pictures.flatMap(({ countries }) => countries)).size).toBeGreaterThan(5);
	expect(pictures.at(-1)?.countries).toEqual(['CH']);
	const wrong = pictures
		.filter(({ zoom }) => zoom < ALL_FROM)
		.flatMap(({ zoom, countries }) =>
			tooLarge(countries, zoom).map((country) => `${country} at level ${zoom}`)
		);
	expect(wrong).toEqual([]);
});

test.for(['en', 'ru'] as const)(
	'a country smaller than its name is named from level 9 on, always on one side of its capital (%s)',
	{ timeout: 60_000 },
	async (language, { startSite, onTestFinished }) => {
		const tiles = await serveSavedTiles();
		onTestFinished(() => tiles.stop());
		// Slowly in and out again. Level 8.95 and the like are left out: see the early tiles in style.ts.
		const near = Array.from(
			{ length: 10 * (MAX_ZOOM - ALL_FROM) + 1 },
			(_, i) => ALL_FROM + i / 10
		);
		const steps = [8, 8.5, ...near, ...near.toReversed(), 8.5, 8];

		// Wide enough for Rome at level 12.
		const page = await openNames(await startSite({ tilesUrl: tiles.url }), language, 420);
		for (const [country, city, side] of [
			['VA', 'Rome', 'above'],
			['MV', 'Malé', 'below']
		] as const) {
			const seen = await drawnAt(page, country, steps);

			for (const { level, pixels, names } of seen) {
				const label = `${country} ${language} at level ${level}`;
				const downs = pixels.map(([, down]) => down);
				const sides = [
					...(downs.some((down) => down < 0) ? ['above'] : []),
					...(downs.some((down) => down > 0) ? ['below'] : [])
				];
				expect.soft(sides, label).toEqual(level < ALL_FROM ? [] : [side]);
				expect.soft(names, label).toContain(city);
			}
		}
	}
);

test('the switch of the language also applies the levels of that language', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite(), {
		language: 'en',
		answers: await savedTiles({ near: true })
	});
	const isNamed = () =>
		page.evaluate(() =>
			window.__ventusMap
				?.queryRenderedFeatures({ layers: ['places'] })
				.some(({ properties }) => properties.iso_a2 === 'NO')
		);
	// Norway fits from level 3 on in English, and from level 4 on in Russian.
	await jump(page, placeOf('NO'), 3.5);
	expect(await isNamed()).toBe(true);

	await page.click('header button[lang=ru]');
	await expect.poll(isNamed).toBe(false);

	await page.click('header button[lang=en]');
	await expect.poll(isNamed).toBe(true);
});
