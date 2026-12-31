// The levels in src/lib/globe/country-levels.json are calculated without a browser. Here the size of
// the names that the calculation uses is compared with what the globe really draws.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import countryLevels from '../../src/lib/globe/country-levels.json' with { type: 'json' };
import type { CountryName } from '../../src/lib/globe/moved-names.ts';
import { measureText, project, readPoints, type Box } from '../../scripts/country-levels.ts';
import { jump, openGlobe, type Place } from './globe.ts';
import { FIRST_START, startFirefox, test } from './site.ts';

test.beforeAll(startFirefox, FIRST_START);

/** Countries whose names have one to three lines, from the most southern to the most northern. */
const COUNTRIES = ['ZA', 'CD', 'CF', 'AE', 'EG', 'US', 'KP', 'FR', 'GB', 'RU'];

const levels: Readonly<Record<string, CountryName>> = countryLevels;

/** The text grows from level 1 to level 6. */
const LEVELS = [1, 3.5, 8];

/** Leaves nothing on the globe but the letters of the names. */
async function hideAllButNames(page: Page): Promise<void> {
	await page.evaluate(() => {
		const map = window.__ventusMap;
		for (const { id } of map?.getStyle().layers ?? []) {
			if (id !== 'places') map?.setLayoutProperty(id, 'visibility', 'none');
		}
		// The site switches the visibility of these names itself, but leaves their levels alone.
		map?.setLayerZoomRange('continents', 24, 24);
		map?.setPaintProperty('places', 'text-halo-width', 0);
	});
}

/** Draws only the name of this country, in the middle, and returns the box around its pixels. */
async function drawnBox(page: Page, country: string, at: Place, level: number): Promise<Box> {
	const isMoved = levels[country]?.moved !== undefined;
	await page.evaluate(
		(code, moved) => {
			// The tiles also have a moved name at its old place.
			window.__ventusMap?.setFilter('places', [
				'all',
				['==', ['get', 'iso_a2'], code],
				['==', ['has', 'moved'], moved]
			]);
		},
		country,
		isMoved
	);
	await jump(page, at, level);
	return page.evaluate(
		() =>
			new Promise<Box>((resolve, reject) => {
				const map = window.__ventusMap;
				const geometry = map?.queryRenderedFeatures({ layers: ['places'] })[0]?.geometry;
				if (!map || !geometry || !('coordinates' in geometry)) {
					return reject(new Error('the name is not drawn'));
				}
				// Where the tile has the point, which it rounds. A tile of the whole world repeats it a
				// turn of the globe away, which is the same place.
				const [lng = 0, lat = 0] = geometry.coordinates.flat(2) as number[];
				const point = map.project([lng, lat]);
				// The picture of the map can be read only while it is being drawn.
				map.once('render', () => {
					const { width, height } = map.getCanvas();
					const copy = new OffscreenCanvas(width, height).getContext('2d');
					if (!copy) return reject(new Error('the picture cannot be copied'));
					copy.drawImage(map.getCanvas(), 0, 0);
					const { data } = copy.getImageData(0, 0, width, height);
					const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
					for (let y = 0; y < height; y++) {
						for (let x = 0; x < width; x++) {
							// What covers less than half of a pixel is its blurred edge.
							if ((data[(y * width + x) * 4 + 3] ?? 0) < 128) continue;
							box.left = Math.min(box.left, x);
							box.right = Math.max(box.right, x + 1);
							box.top = Math.min(box.top, y);
							box.bottom = Math.max(box.bottom, y + 1);
						}
					}
					resolve({
						left: box.left - point.x,
						top: box.top - point.y,
						right: box.right - point.x,
						bottom: box.bottom - point.y
					});
				});
				map.triggerRepaint();
			})
	);
}

test.for(['en', 'ru'] as const)(
	'the names of countries are as large as calculated (%s)',
	{ timeout: 120_000 },
	async (language, { startSite }) => {
		// A small window is drawn faster.
		const page = await openGlobe(await startSite(), { language, width: 400, height: 400 });
		await hideAllButNames(page);
		const points = await readPoints();
		const lineCounts = new Set<number>();

		for (const country of COUNTRIES) {
			const point = points[country];
			if (!point) throw new Error(`no point for ${country}`);
			const { lng, lat } = levels[country]?.moved ?? point;
			for (const level of LEVELS) {
				const drawn = await drawnBox(page, country, [lng, lat], level);
				const { lines, ...measured } = measureText(point[`name:${language}`], level);

				lineCounts.add(lines);
				const label = `${country} at level ${level}`;
				const width = drawn.right - drawn.left - (measured.right - measured.left);
				const height = drawn.bottom - drawn.top - (measured.bottom - measured.top);
				expect.soft(Math.abs(width), `width of ${label}`).toBeLessThanOrEqual(2);
				expect.soft(Math.abs(height), `height of ${label}`).toBeLessThanOrEqual(2);
				for (const side of ['left', 'top', 'right', 'bottom'] as const) {
					const by = Math.abs(drawn[side] - measured[side]);
					expect.soft(by, `${side} of ${label}`).toBeLessThanOrEqual(2);
				}
			}
		}
		expect([...lineCounts]).toEqual(expect.arrayContaining([1, 2, 3]));
	}
);

test('a place around the middle is where the calculation puts it', async ({ startSite }) => {
	const page = await openGlobe(await startSite());

	const mapHeight = await page.evaluate(() => window.__ventusMap?.getContainer().clientHeight);

	for (const [middle, level] of [
		[[25, 0], 0],
		[[-108, 61], -1],
		[[-108, 61], 2],
		[[135, -25], 1],
		[[8, 47], 9]
	] as const satisfies [Place, number][]) {
		await jump(page, middle, level);
		// As far from the middle as a name reaches, and a little farther.
		const places = await page.evaluate(() => {
			const map = window.__ventusMap;
			if (!map) throw new Error('no map');
			const { x, y } = map.project(map.getCenter());
			return [
				[-60, -20],
				[60, -20],
				[60, 20],
				[0, 30]
			].map(([right = 0, down = 0]) => ({
				at: map.unproject([x + right, y + down]).toArray(),
				pixels: [right, down] as const
			}));
		});
		for (const { at, pixels } of places) {
			const { x, y } = project(at, middle, level, mapHeight);
			const by = Math.hypot(x - pixels[0], y - pixels[1]);
			expect(by, `${pixels.join()} from ${middle.join()} at level ${level}`).toBeLessThan(0.5);
		}
	}
});
