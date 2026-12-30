// The coast along 180° that the tiles have by mistake: that it is covered, and nothing else is.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import { jump, networkAt, openGlobe, settle, stationsDrawn, type Place } from './globe.ts';
import { test, type Site } from './site.ts';
import { savedTiles, TILES_URL } from './tiles.ts';

type Colour = readonly number[];

const LATITUDES = [60, 30, 0, -17, -40, -70];
const SIZE = { width: 800, height: 800 };

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const degrees = (radians: number) => (radians * 180) / Math.PI;

/** Opens the globe without stations and names, which may lie on what the tests look at. */
async function openBare(site: Site, withTiles = true): Promise<Page> {
	const page = withTiles
		? await openGlobe(site, { ...SIZE, answers: await savedTiles({ near: true }) })
		: await site.open('/globe', {
				...SIZE,
				answers: [[TILES_URL, 'refused']],
				expectedErrors: [/JSHandle@error/, /Cross-Origin Request Blocked/]
			});
	await stationsDrawn(page);
	if (!withTiles) await page.waitForFunction(() => window.__ventusMap?.getLayer('outlines'));
	for (const layer of ['stations', 'places', 'continents']) await show(page, layer, false);
	return page;
}

function show(page: Page, layer: string, visible: boolean): Promise<void> {
	return page
		.evaluate(
			(id, value) => void window.__ventusMap?.setLayoutProperty(id, 'visibility', value),
			layer,
			visible ? ('visible' as const) : ('none' as const)
		)
		.then(() => settle(page));
}

/** The colours in a square around a place, row by row: `reach` pixels to each side of its middle. */
function square(page: Page, [lng, lat]: Place, reach: number): Promise<Colour[][]> {
	return page.evaluate(
		(place, reach) =>
			new Promise<number[][][]>((resolve, reject) => {
				const map = window.__ventusMap;
				const gl = map?.getCanvas().getContext('webgl2');
				if (!map || !gl) throw new Error('no map');
				// What was drawn can be read only until the browser shows it.
				map.once('render', () => {
					const { x, y } = map.project(place);
					const back = map.project(map.unproject([x, y]));
					const { clientWidth, clientHeight } = map.getCanvas();
					const inside = (at: number, size: number) => at >= reach && at < size - reach;
					if (
						!inside(x, clientWidth) ||
						!inside(y, clientHeight) ||
						Math.hypot(back.x - x, back.y - y) > 1
					) {
						return reject(new Error(`${String(place)} is not in sight`));
					}
					const size = 2 * reach + 1;
					const data = new Uint8Array(size * size * 4);
					const bottom = gl.drawingBufferHeight - 1 - Math.floor(y) - reach;
					const left = Math.floor(x) - reach;
					gl.readPixels(left, bottom, size, size, gl.RGBA, gl.UNSIGNED_BYTE, data);
					const rows = Array.from({ length: size }, (_, row) =>
						Array.from({ length: size }, (_, column) => {
							const at = ((size - 1 - row) * size + column) * 4;
							return [...data.slice(at, at + 3)];
						})
					);
					resolve(rows);
				});
				map.triggerRepaint();
			}),
		[lng, lat] as [number, number],
		reach
	);
}

async function token(page: Page, name: string): Promise<Colour> {
	const hex = await page.evaluate(
		(id) => getComputedStyle(document.documentElement).getPropertyValue(id).trim(),
		`--color-${name}`
	);
	// The build shortens #000000 to #000.
	const parts = /^#(..?)(..?)(..?)$/.exec(hex)?.slice(1);
	if (!parts) throw new Error(`no colour ${name}`);
	return parts.map((part) => parseInt(part.padStart(2, part), 16));
}

const difference = (a: Colour, b: Colour) =>
	Math.max(...a.map((value, i) => Math.abs(value - (b[i] ?? NaN))));

/** A camera for which 180° at this latitude is near the edge of the globe, or else of the window. */
function besideDateLine(latitude: number, zoom: number): Place {
	if (zoom > 3) return [180 - (330 * 360) / (512 * 2 ** zoom), latitude];
	const radius = (512 * 2 ** zoom) / (2 * Math.PI);
	const distance = SIZE.height / 2 / Math.tan(radians(36.87) / 2);
	/** How far from the middle of the window one sees a place, by its angle at the middle of the globe. */
	const seenAt = (angle: number) =>
		(distance * radius * Math.sin(angle)) / (distance + radius * (1 - Math.cos(angle)));
	// Seen from above the equator, 6 pixels inside of the horizon.
	const horizon = Math.acos(radius / (radius + distance));
	let angle = horizon;
	while (seenAt(horizon) - seenAt(angle) < 6) angle -= 0.001;
	const east = Math.acos(Math.min(1, Math.cos(angle) / Math.cos(radians(latitude))));
	return [180 - degrees(east), 0];
}

/** At 180°. From afar the coast of Fiji is less than 2 pixels from 17° S: there it is 3 pixels lower. */
function seaAt(latitude: number, zoom: number): Place {
	const lower = latitude === -17 && zoom < 3 ? (3 * 360) / (512 * 2 ** zoom) : 0;
	return [180, latitude - lower];
}

const LEVELS = [0, 1, 2, 3.5, 5, 8];

/**
 * Expects only sea around 180° in the middle of the view. Near the edge of a small globe, New Zealand
 * and Fiji are less than 2 pixels west of 180°: there the pixels to the west may keep what they show
 * without the cover, and those at 180° and east of it are sea.
 */
async function expectSea(
	page: Page,
	latitude: number,
	zoom: number,
	view: 'middle' | 'edge',
	reach: number,
	/** Then this fails if the same look does not find it without the cover. */
	hasFalseCoast = false
): Promise<void> {
	const at = seaAt(latitude, zoom);
	const sea = await token(page, 'surface-raised');
	const row = async () => (await square(page, at, reach))[reach] ?? [];
	await jump(page, view === 'middle' ? at : besideDateLine(latitude, zoom), zoom);

	const covered = await row();
	expect(covered).toHaveLength(2 * reach + 1);
	const mayStay = (x: number) => view === 'edge' && zoom < 3 && x < reach;
	const notSea = [...covered.keys()].filter((x) => difference(covered[x] ?? [], sea) > 3);
	const where = `${latitude}°, level ${zoom}, ${view}`;
	expect(
		notSea.filter((x) => !mayStay(x)),
		where
	).toEqual([]);
	if (!hasFalseCoast && notSea.length === 0) return;

	await show(page, 'false-coasts', false);
	const bare = await row();
	await show(page, 'false-coasts', true);
	for (const x of notSea) expect(covered[x], where).toEqual(bare[x]);
	if (hasFalseCoast) {
		expect(Math.max(...bare.map((pixel) => difference(pixel, sea))), where).toBeGreaterThan(20);
	}
}

test.for(LEVELS)(
	'at level %d there is only sea at 180° where the tiles have a false coast',
	{ timeout: 120_000 },
	async (zoom, { startSite }) => {
		const page = await openBare(await startSite());
		// At level 8 the false coast at 17° S is just hidden by the exact tile beside it.
		const withFalseCoast = zoom === 8 ? [-40, -70] : [-17, -40, -70];
		for (const latitude of LATITUDES) {
			for (const view of ['middle', 'edge'] as const) {
				// An enlarged tile has its false coast beside 180°.
				const reach = zoom >= 5 ? 20 : view === 'middle' ? 4 : 2;
				await expectSea(page, latitude, zoom, view, reach, withFalseCoast.includes(latitude));
			}
		}
	}
);

test('without tiles there is only sea at 180° too, and the cover hides no coast', async ({
	startSite
}) => {
	const page = await openBare(await startSite(), false);
	for (const zoom of LEVELS) {
		for (const latitude of LATITUDES) {
			await expectSea(page, latitude, zoom, 'middle', 2);
			await expectSea(page, latitude, zoom, 'edge', 2);
		}
	}
	for (const zoom of [1, 5]) {
		for (const latitude of [71.52, 70.83, 68.96, 64.98, -16.07, -16.56, -84.71]) {
			await jump(page, [180, latitude], zoom);
			const covered = await square(page, [180, latitude], 30);
			await show(page, 'false-coasts', false);
			expect(await square(page, [180, latitude], 30)).toEqual(covered);
			await show(page, 'false-coasts', true);
		}
	}
}, 120_000);

/** Where coasts meet 180°, with levels for which the exact tiles are saved. */
const COASTS: readonly (readonly [name: string, latitudes: readonly number[], levels: number[]])[] =
	[
		['of the whole world', [71.51, 70.83, 68.96, 64.98, -16.05, -16.55, -84.71], [1, 1.95]],
		['of Wrangel Island', [71.531, 70.975], [7, 7.95, 8]],
		['of Chukotka', [68.977, 65.039], [7, 7.95, 8]],
		['of Fiji', [-16.14, -16.168, -16.482, -16.528, -16.769, -16.967], [7, 7.95, 8]],
		// The tile of level 7 has only land here.
		['of Antarctica', [-84.72], [7, 7.95, 8]]
	];

test.for(COASTS)(
	'coasts %s have a gap of at most 3 pixels at 180°, and no land gets the colour of the sea',
	{ timeout: 120_000 },
	async ([, latitudes, levels], { startSite }) => {
		const page = await openBare(await startSite());
		const land = await token(page, 'background');
		const reach = 40;
		for (const zoom of levels) {
			// West of 180° no tile of level 7 is saved. The strips there are as wide as in the east.
			const [first, most] = zoom < 2 ? [0, 3] : [reach, 1];
			for (const latitude of latitudes) {
				const at: Place = [180, latitude];
				await jump(page, at, zoom);
				const covered = await square(page, at, reach);
				await show(page, 'false-coasts', false);
				const bare = await square(page, at, reach);
				await show(page, 'false-coasts', true);

				const where = `${latitude}°, level ${zoom}`;
				const changes = bare.map((row, y) =>
					row.flatMap((was, x) =>
						x >= first && difference(was, covered[y]?.[x] ?? []) > 3 ? [{ x, was }] : []
					)
				);
				for (const row of changes) {
					const columns = row.map(({ x }) => x);
					const gap = columns.length && Math.max(...columns) - Math.min(...columns) + 1;
					expect(gap, where).toBeLessThanOrEqual(most);
				}
				const onLand = changes.flat().filter(({ was }) => difference(was, land) <= 3);
				expect(onLand, where).toEqual([]);
				// Without a false coast, all that changes is where a real one ends.
				if (zoom >= 7) {
					expect(changes.filter((row) => row.length > 0).length, where).toBeLessThanOrEqual(3);
				}
			}
		}
	}
);

test('stations at 180° are not covered, and names and borders lie above the cover', async ({
	startSite
}) => {
	const elsewhere: Place = [160, -40];
	const stations: Record<string, Place> = {
		elsewhere,
		north: [180, 30],
		south: [180, -40],
		west: [-180, -60]
	};
	const network = await networkAt(
		Object.fromEntries(
			Object.entries(stations).map(([name, at]) => [name, { at, temperature: 20 }])
		)
	);
	const page = await openGlobe(await startSite({ network }), {
		...SIZE,
		answers: await savedTiles({ near: true })
	});
	const sea = await token(page, 'surface-raised');
	const colourOf = async (at: Place, zoom: number) => {
		await jump(page, at, zoom);
		return (await square(page, at, 0))[0]?.[0] ?? [];
	};
	for (const zoom of [1, 5]) {
		const wanted = await colourOf(elsewhere, zoom);
		expect(difference(wanted, sea)).toBeGreaterThan(50);
		for (const at of Object.values(stations)) {
			expect(difference(await colourOf(at, zoom), wanted), String(at)).toBeLessThanOrEqual(3);
		}
	}

	const order = await page.evaluate(() => window.__ventusMap?.getLayersOrder());
	expect(order).toEqual([
		'land',
		'sea',
		'false-coasts',
		'border-glow',
		'borders',
		'stations',
		'places',
		'continents'
	]);
}, 60_000);
