// Names of countries that the tiles place badly, at the places of country-levels.json. How they get into
// the tiles: src/lib/globe/moved-names.test.ts.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import countryLevels from '../../src/lib/globe/country-levels.json' with { type: 'json' };
import type { CountryName } from '../../src/lib/globe/moved-names.ts';
import { jump, openGlobe, type Place } from './globe.ts';
import { FIRST_START, startFirefox, test } from './site.ts';
import { savedTiles } from './tiles.ts';

test.beforeAll(startFirefox, FIRST_START);

interface DrawnName {
	/** `iso_a2` of a country, or the name of a city. */
	readonly of: string;
	readonly text: string;
	/** In pixels from the middle of the map. */
	readonly from: readonly [x: number, y: number];
}

const levels: Readonly<Record<string, CountryName>> = countryLevels;

function placeOf(country: string): Place {
	const { moved } = levels[country] ?? {};
	if (!moved) throw new Error(`the name of ${country} is not moved`);
	return [moved.lng, moved.lat];
}

/** The names of countries and cities that found room on the map. */
function drawnNames(page: Page): Promise<DrawnName[]> {
	return page.evaluate(() => {
		const map = window.__ventusMap;
		if (!map) throw new Error('no map');
		const middle = map.project(map.getCenter());
		return map
			.queryRenderedFeatures({ layers: ['places'] })
			.map(({ properties, geometry, layer }) => {
				const [lng = NaN, lat = NaN] =
					'coordinates' in geometry ? geometry.coordinates.flat(2) : [];
				const { x, y } = map.project([lng as number, lat as number]);
				const { 'text-field': text } = layer.layout as Record<string, unknown>;
				return {
					of: String(properties.iso_a2 ?? properties['name:en']),
					text: String(text),
					from: [x - middle.x, y - middle.y] as const
				};
			});
	});
}

test('large countries have their name on land, once, in both languages', async ({ startSite }) => {
	const page = await openGlobe(await startSite(), {
		language: 'en',
		width: 700,
		height: 600,
		answers: await savedTiles({ near: true })
	});

	/** Waits for the name, because a change of the language takes a moment. */
	async function expectName(country: string, level: number, text: string): Promise<void> {
		const found = async () => (await drawnNames(page)).filter((name) => name.of === country);
		await expect.poll(async () => (await found()).map((name) => name.text)).toEqual([text]);
		// The tiles of the levels 0 and 1, which are enlarged here, round the place.
		const [x, y] = (await found())[0]?.from ?? [NaN, NaN];
		expect(Math.hypot(x, y), `${country} at level ${level}`).toBeLessThan(2 ** (level - 1) / 8 + 1);
	}

	for (const [country, en, ru] of [
		['DK', 'Denmark', 'Дания'],
		['ID', 'Indonesia', 'Индонезия'],
		['GB', 'United Kingdom', 'Великобритания']
	] as const) {
		// The first one with the name in both languages.
		const level = Math.max(levels[country]?.en ?? NaN, levels[country]?.ru ?? NaN);
		await jump(page, placeOf(country), level);
		await expectName(country, level, en);
		await page.click('header button[lang=ru]');
		await expectName(country, level, ru);
		await page.click('header button[lang=en]');
	}
});

test('no country has its name twice, wherever one looks', async ({ startSite }) => {
	const page = await openGlobe(await startSite(), { width: 700, height: 600 });
	const seen = new Set<string>();

	const views: [Place, number][] = [
		...[-150, -90, -30, 30, 90, 150].map((lng): [Place, number] => [[lng, 10], 1]),
		[[-70, -20], 4],
		[[-77, 20], 5],
		[[35, -10], 4],
		[[15, 48], 3],
		[[105, 20], 4],
		[[113, 3], 4],
		[[123, 10], 5]
	];
	for (const [middle, level] of views) {
		await jump(page, middle, level);
		const names = await drawnNames(page);
		const countries = names.map((name) => name.of).filter((of) => of in levels);

		expect(countries, `${middle.join()} at level ${level}`).toEqual([...new Set(countries)]);
		for (const country of countries) seen.add(country);
	}

	const moved = [...seen].filter((country) => levels[country]?.moved);
	expect(moved).toEqual(expect.arrayContaining(['CL', 'CU', 'ID', 'MZ', 'PH', 'VN']));
});

test('a more important city still comes before a country with a moved name', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite(), { answers: await savedTiles({ near: true }) });
	const namesAt = async (level: number) => {
		await jump(page, placeOf('FJ'), level);
		return (await drawnNames(page)).map((name) => name.of);
	};

	// Here there is room only for one of them.
	const near = await namesAt(5);
	expect(near).toContain('Suva');
	expect(near).not.toContain('FJ');

	expect(await namesAt(6.5)).toEqual(expect.arrayContaining(['Suva', 'FJ']));
});
