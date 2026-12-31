// The coast along 180° that the tiles have by mistake: that it is covered, and nothing else is.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import { networkAt, openGlobe, settle, stationsDrawn, type Place } from './globe.ts';
import { FIRST_START, startFirefox, test, type PageOptions, type Site } from './site.ts';
import { savedTiles, TILES_URL } from './tiles.ts';

test.beforeAll(startFirefox, FIRST_START);

type Colour = readonly number[];

const LATITUDES = [60, 30, 0, -17, -40, -70];
const SIZE = { width: 800, height: 800 };

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const degrees = (radians: number) => (radians * 180) / Math.PI;

type Answers = NonNullable<PageOptions['answers']>;

/** Opens the globe without stations and names, which may lie on what the tests look at. */
async function openBare(site: Site, answers?: Answers): Promise<Page> {
	const page = answers
		? await openGlobe(site, { ...SIZE, answers })
		: await site.open('/globe', {
				...SIZE,
				answers: [[TILES_URL, 'refused']],
				expectedErrors: [/JSHandle@error/, /Cross-Origin Request Blocked/]
			});
	await stationsDrawn(page);
	if (!answers) await page.waitForFunction(() => window.__ventusMap?.getLayer('outlines'));
	await page.evaluate(() => {
		for (const layer of ['stations', 'places']) {
			window.__ventusMap?.setLayoutProperty(layer, 'visibility', 'none');
		}
		// The site switches the visibility of these names itself, but leaves their levels alone.
		window.__ventusMap?.setLayerZoomRange('continents', 24, 24);
	});
	await settle(page);
	return page;
}

/** Waits only for the tiles: until MapLibre is idle, names fade for 0.3 seconds after each movement. */
function turnTo(page: Page, center: Place, zoom: number): Promise<void> {
	return page.evaluate(
		async (to) => {
			const map = window.__ventusMap;
			if (!map) throw new Error('no map');
			map.jumpTo(to);
			// Only drawing makes it ask for the tiles of the new view. Each that arrives is drawn.
			map.redraw();
			while (!map.areTilesLoaded()) {
				await new Promise<void>((resolve) => void map.once('render', () => resolve()));
			}
		},
		{ center: [...center] as [number, number], zoom }
	);
}

interface Look {
	readonly covered: Colour[][];
	/** Without the cover. */
	readonly bare: Colour[][];
}

/** The colours in a square around each place, row by row: `reach` pixels to each side of its middle. */
async function look(page: Page, places: readonly Place[], reach: number): Promise<Look[]> {
	const size = 2 * reach + 1;
	const pictures = await page.evaluate(
		(places, reach, size) => {
			const map = window.__ventusMap;
			const gl = map?.getCanvas().getContext('webgl2');
			if (!map || !gl) throw new Error('no map');
			const read = (place: [number, number]) => {
				const { x, y } = map.project(place);
				const back = map.project(map.unproject([x, y]));
				const { clientWidth, clientHeight } = map.getCanvas();
				const inside = (at: number, end: number) => at >= reach && at < end - reach;
				const isOnGlobe = Math.hypot(back.x - x, back.y - y) < 1;
				if (!inside(x, clientWidth) || !inside(y, clientHeight) || !isOnGlobe) {
					throw new Error(`${String(place)} is not in sight`);
				}
				const data = new Uint8Array(size * size * 4);
				const left = Math.floor(x) - reach;
				const bottom = gl.drawingBufferHeight - 1 - Math.floor(y) - reach;
				gl.readPixels(left, bottom, size, size, gl.RGBA, gl.UNSIGNED_BYTE, data);
				// Text reaches the test many times faster than lists of numbers.
				return String.fromCharCode(...data);
			};
			const draw = (opacity: number) => {
				map.setPaintProperty('false-coasts', 'fill-opacity', opacity);
				// Draws at once. What was drawn can be read only until the browser shows it.
				map.redraw();
				return places.map(read);
			};
			const bare = draw(0);
			return draw(1).map((covered, i) => ({ covered, bare: bare[i] ?? '' }));
		},
		places.map(([lng, lat]) => [lng, lat] as [number, number]),
		reach,
		size
	);
	// WebGL gives the lowest row first.
	const rows = (picture: string) =>
		Array.from({ length: size }, (_, row) =>
			Array.from({ length: size }, (_, column) => {
				const at = ((size - 1 - row) * size + column) * 4;
				return [0, 1, 2].map((channel) => picture.charCodeAt(at + channel));
			})
		);
	return pictures.map(({ covered, bare }) => ({ covered: rows(covered), bare: rows(bare) }));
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

/** At 180°. The coast of Fiji is just north of 17° S, so there it is 3 pixels lower except from nearby. */
function seaAt(latitude: number, zoom: number): Place {
	const lower = latitude === -17 && zoom < 6 ? (3 * 360) / (512 * 2 ** zoom) : 0;
	return [180, latitude - lower];
}

interface View {
	readonly zoom: number;
	readonly camera: Place;
	readonly latitudes: readonly number[];
	readonly nearEdge: boolean;
}

/** All latitudes at all levels, in the middle and near the edge, with as few views as possible. */
const VIEWS: readonly View[] = [0, 1, 2, 3.5, 5, 8].flatMap((zoom) => [
	...(zoom < 3
		? [{ zoom, camera: [180, -5] as const, latitudes: LATITUDES, nearEdge: false }]
		: LATITUDES.map((latitude) => ({
				zoom,
				camera: [180, latitude] as const,
				latitudes: [latitude],
				nearEdge: false
			}))),
	...LATITUDES.map((latitude) => ({
		zoom,
		camera: besideDateLine(latitude, zoom),
		latitudes: [latitude],
		nearEdge: true
	}))
]);

/**
 * Expects only sea around 180°. Near the edge of a small globe, New Zealand and Fiji are less than 2
 * pixels west of 180°: there the pixels to the west may keep what they show without the cover, and
 * those at 180° and east of it are sea. `hasFalseCoast` says for which latitudes the same look has to
 * find a coast without the cover, so that this cannot pass by looking at the wrong place.
 */
async function expectSea(
	page: Page,
	{ zoom, camera, latitudes, nearEdge }: View,
	hasFalseCoast: (latitude: number) => boolean
): Promise<void> {
	const sea = await token(page, 'surface-raised');
	// The slit of an enlarged tile is beside 180°.
	const reach = zoom < 3 ? 2 : zoom < 5 ? 4 : 20;
	await turnTo(page, camera, zoom);
	const looks = await look(
		page,
		latitudes.map((latitude) => seaAt(latitude, zoom)),
		reach
	);
	for (const [i, latitude] of latitudes.entries()) {
		const covered = looks[i]?.covered[reach] ?? [];
		const bare = looks[i]?.bare[reach] ?? [];
		const where = `${latitude}°, level ${zoom}${nearEdge ? ', near the edge' : ''}`;
		expect(covered).toHaveLength(2 * reach + 1);
		const wrong = covered.filter((pixel, x) => {
			// Drawing on the processor rounds by 1. Too thin a cover lets 3 or 4 through at 70° south.
			if (difference(pixel, sea) <= 2) return false;
			const mayStay = nearEdge && zoom < 3 && x < reach;
			return !mayStay || difference(pixel, bare[x] ?? []) > 0;
		});
		expect(wrong, where).toEqual([]);
		if (hasFalseCoast(latitude)) {
			expect(Math.max(...bare.map((pixel) => difference(pixel, sea))), where).toBeGreaterThan(20);
		}
	}
}

test('there is only sea at 180° where the tiles have a false coast', async ({ startSite }) => {
	const site = await startSite();
	const exact = await openBare(site, await savedTiles({ near: true }));
	for (const view of VIEWS) {
		// The tiles of level 2 and higher have none.
		await expectSea(exact, view, (latitude) => view.zoom < 2 && latitude < 0);
	}
	await exact.close();

	// Here tiles of level 1 are enlarged, as while better ones are loaded.
	const enlarged = await openBare(site, await savedTiles());
	for (const view of VIEWS) {
		if (view.zoom < 2 || view.nearEdge) continue;
		await expectSea(enlarged, view, (latitude) => latitude < 0);
	}
}, 120_000);

test('without tiles there is only sea at 180° too, and the cover hides no coast', async ({
	startSite
}) => {
	const page = await openBare(await startSite());
	for (const view of VIEWS) await expectSea(page, view, () => false);
	for (const latitude of [68.96, -16.56, -84.71]) {
		await turnTo(page, [180, latitude], 5);
		const [seen] = await look(page, [[180, latitude]], 30);
		expect(seen?.covered).toEqual(seen?.bare);
	}
}, 120_000);

interface Coasts {
	readonly name: string;
	/** Where they meet 180° in these tiles. */
	readonly latitudes: readonly number[];
	readonly levels: readonly number[];
	/** Above level 6 no exact tile is saved west of 180°. */
	readonly onlyEast?: boolean;
}

// Up to just before the next level, where a strip is widest.
const COASTS: readonly Coasts[] = [
	{
		name: 'all',
		latitudes: [71.51, 70.83, 68.96, 64.98, -16.09, -16.55, -84.71],
		levels: [1, 1.95]
	},
	{ name: 'Antarctica', latitudes: [-84.352], levels: [2, 2.95, 4, 4.95, 5, 5.95] },
	{ name: 'Fiji', latitudes: [-16.15, -16.784, -16.962], levels: [3, 3.95] },
	{ name: 'Wrangel Island and Chukotka', latitudes: [71.537, 70.994, 68.984], levels: [4, 4.95] },
	{ name: 'Fiji', latitudes: [-16.149, -16.786, -16.965], levels: [5, 5.95] },
	{ name: 'Ross Ice Shelf', latitudes: [-77.703], levels: [6, 6.95] },
	{
		name: 'Wrangel Island and Chukotka',
		latitudes: [71.531, 70.975, 68.977, 65.039],
		levels: [7, 8],
		onlyEast: true
	},
	{
		name: 'Fiji',
		latitudes: [-16.168, -16.482, -16.528, -16.769, -16.967],
		levels: [7, 7.95, 8],
		onlyEast: true
	}
];

test('real coasts have a gap of at most 3 pixels at 180°, and no land gets the colour of the sea', async ({
	startSite
}) => {
	const page = await openBare(await startSite(), await savedTiles({ near: true }));
	const [land, sea] = [await token(page, 'background'), await token(page, 'surface-raised')];
	const reach = 40;
	for (const { name, latitudes, levels, onlyEast = false } of COASTS) {
		// The strips are as wide in the west as in the east.
		const [first, most] = onlyEast ? [reach, 1] : [0, 3];
		for (const zoom of levels) {
			for (const latitude of latitudes) {
				const at: Place = [180, latitude];
				await turnTo(page, at, zoom);
				const [seen] = await look(page, [at], reach);
				if (!seen) throw new Error('nothing seen');
				const { covered, bare } = seen;

				const where = `${name}, ${latitude}°, level ${zoom}`;
				// A coast is brighter than both land and sea.
				const isCoast = (pixel: Colour) =>
					difference(pixel, sea) > 20 && difference(pixel, land) > 40;
				const near = covered
					.slice(reach - 3, reach + 4)
					.flatMap((row) => row.slice(Math.max(first, reach - 3), reach + 4));
				expect(near.some(isCoast), `${where}: coast`).toBe(true);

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
				if (zoom >= 2) {
					expect(changes.filter((row) => row.length > 0).length, where).toBeLessThanOrEqual(3);
				}
			}
		}
	}
}, 120_000);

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
		await turnTo(page, at, zoom);
		return (await look(page, [at], 0))[0]?.covered[0]?.[0] ?? [];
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
