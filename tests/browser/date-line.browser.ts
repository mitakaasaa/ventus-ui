// The straight coasts in the sea that the tiles have by mistake, along 180° and north of Bilbao: that they
// are gone, and the real ones are still there. How they get out of the tiles: src/lib/globe/sea-slits.test.ts.
import type { VectorTileSource } from 'maplibre-gl';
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

/** The same globe with the tiles as the server has them. */
async function openOriginal(site: Site, answers: Answers): Promise<Page> {
	const page = await openBare(site, answers);
	await page.evaluate(async (url) => {
		const map = window.__ventusMap;
		const source = map?.getSource('tiles') as VectorTileSource | undefined;
		if (!map || !source) throw new Error('no map');
		map.setTransformRequest(null);
		source.setUrl(url);
		await new Promise<void>((resolve) => void map.once('idle', () => resolve()));
	}, TILES_URL);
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

/** Colours row by row, from the north. */
type Picture = readonly (readonly Colour[])[];

/** A square around each place: `reach` pixels to each side of its middle. */
async function look(page: Page, places: readonly Place[], reach: number): Promise<Picture[]> {
	const size = 2 * reach + 1;
	const pictures = await page.evaluate(
		(places, reach, size) => {
			const map = window.__ventusMap;
			const gl = map?.getCanvas().getContext('webgl2');
			if (!map || !gl) throw new Error('no map');
			// Draws at once. What was drawn can be read only until the browser shows it.
			map.redraw();
			return places.map((place) => {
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
			});
		},
		places.map(([lng, lat]) => [lng, lat] as [number, number]),
		reach,
		size
	);
	// WebGL gives the lowest row first.
	return pictures.map((picture) =>
		Array.from({ length: size }, (_, row) =>
			Array.from({ length: size }, (_, column) => {
				const at = ((size - 1 - row) * size + column) * 4;
				return [0, 1, 2].map((channel) => picture.charCodeAt(at + channel));
			})
		)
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

/** Drawing on the processor rounds by 1. */
const isSame = (a: Colour, b: Colour) => difference(a, b) <= 2;

const nameOf = ({ zoom, nearEdge }: View, latitude: number) =>
	`${latitude}°, level ${zoom}${nearEdge ? ', near the edge' : ''}`;

/** The row of pixels across 180° in all views, by the names of the places. */
async function rowsAcross(
	page: Page,
	views: readonly View[]
): Promise<Map<string, readonly Colour[]>> {
	const rows = new Map<string, readonly Colour[]>();
	for (const view of views) {
		const { zoom, camera, latitudes } = view;
		// The slit of an enlarged tile is beside 180°.
		const reach = zoom < 3 ? 2 : zoom < 5 ? 4 : 20;
		await turnTo(page, camera, zoom);
		const places = latitudes.map((latitude) => seaAt(latitude, zoom));
		for (const [i, picture] of (await look(page, places, reach)).entries()) {
			rows.set(nameOf(view, latitudes[i] ?? NaN), picture[reach] ?? []);
		}
	}
	return rows;
}

/**
 * Expects only sea around 180°. Near the edge of a small globe, New Zealand and Fiji are less than 2
 * pixels west of 180°: there the pixels to the west may be as in `before`, if that is given, and those at
 * 180° and east of it are sea.
 */
function expectSea(
	views: readonly View[],
	sea: Colour,
	now: ReadonlyMap<string, readonly Colour[]>,
	before?: ReadonlyMap<string, readonly Colour[]>
): void {
	for (const view of views) {
		for (const latitude of view.latitudes) {
			const name = nameOf(view, latitude);
			const row = now.get(name) ?? [];
			const middle = (row.length - 1) / 2;
			expect(middle, name).toBeGreaterThan(0);
			const wrong = row.filter((pixel, x) => {
				if (isSame(pixel, sea)) return false;
				const mayStay = view.nearEdge && view.zoom < 3 && x < middle;
				return !mayStay || (before && !isSame(pixel, before.get(name)?.[x] ?? []));
			});
			expect(wrong, name).toEqual([]);
		}
	}
}

/** Expects a coast in each of these rows, so that a test cannot pass by looking at the wrong place. */
function expectFalseCoast(sea: Colour, rows: ReadonlyMap<string, readonly Colour[]>): void {
	expect(rows.size).toBeGreaterThan(0);
	for (const [name, row] of rows) {
		expect(Math.max(...row.map((pixel) => difference(pixel, sea))), name).toBeGreaterThan(20);
	}
}

// Always one page after the other: Firefox draws nothing in a page that is not in front.
test('there is only sea at 180° where the tiles have a false coast', async ({ startSite }) => {
	const site = await startSite();
	const near = await savedTiles({ near: true });
	const page = await openBare(site, near);
	const sea = await token(page, 'surface-raised');
	const now = await rowsAcross(page, VIEWS);
	await page.close();

	// The tiles of level 2 and higher have no false coast.
	const fromAfar = VIEWS.filter(({ zoom }) => zoom < 3);
	const before = await rowsAcross(await openOriginal(site, near), fromAfar);

	expectSea(VIEWS, sea, now, before);
	expectFalseCoast(sea, new Map([...before].filter(([name]) => /^-.* level [01]/.test(name))));
}, 120_000);

test('there is only sea at 180° while tiles of level 1 stand in for better ones', async ({
	startSite
}) => {
	const views = VIEWS.filter(({ zoom, nearEdge }) => zoom >= 2 && !nearEdge);
	const site = await startSite();
	const far = await savedTiles();
	const page = await openBare(site, far);
	const sea = await token(page, 'surface-raised');
	expectSea(views, sea, await rowsAcross(page, views));
	await page.close();

	const before = await rowsAcross(await openOriginal(site, far), views);
	expectFalseCoast(sea, new Map([...before].filter(([name]) => name.startsWith('-'))));
}, 120_000);

/** Whether a coast is seen in the middle of a picture, at most 3 pixels from it. */
function showsCoast(picture: Picture, land: Colour, sea: Colour): boolean {
	const middle = (picture.length - 1) / 2;
	const near = picture
		.slice(middle - 3, middle + 4)
		.flatMap((row) => row.slice(middle - 3, middle + 4));
	// A coast is brighter than both land and sea.
	return near.some((pixel) => difference(pixel, sea) > 20 && difference(pixel, land) > 40);
}

test('without tiles there is only sea at 180° too, with the coasts of Asia, Fiji and Antarctica', async ({
	startSite
}) => {
	const page = await openBare(await startSite());
	const [land, sea] = [await token(page, 'background'), await token(page, 'surface-raised')];

	expectSea(VIEWS, sea, await rowsAcross(page, VIEWS));
	for (const latitude of [68.96, -16.56, -84.71]) {
		await turnTo(page, [180, latitude], 5);
		const [seen = []] = await look(page, [[180, latitude]], 5);
		expect(showsCoast(seen, land, sea), String(latitude)).toBe(true);
	}
}, 120_000);

/** Where the sea north of Bilbao is cut, from the coast to 45.09° north. In tiles of level 6 it is open. */
const CUT = -2.8125;

test('there is only sea north of Bilbao, at every level and while a tile is enlarged', async ({
	startSite
}) => {
	const site = await startSite();
	const near = await savedTiles({ near: true });
	// Without the tiles of higher levels MapLibre enlarges that of level 6.
	const only6 = near.filter(([address]) => !/\/(7|8|9|10)\/\d+\/\d+\.pbf$/.test(String(address)));
	const reach = 30;
	const places = [6, 6.5, 6.95, 7, 7.5, 8, 9, 10, 11, 12].flatMap((zoom) =>
		(zoom < 8 ? [44.9, 44.5, 44, 43.6] : [43.55, 43.5]).map((latitude) => ({ zoom, latitude }))
	);

	async function rowsOf(page: Page) {
		const rows = new Map<string, readonly Colour[]>();
		for (const { zoom, latitude } of places) {
			const at: Place = [CUT, latitude];
			await turnTo(page, at, zoom);
			const [picture] = await look(page, [at], reach);
			rows.set(`${latitude}°, level ${zoom}`, picture?.[reach] ?? []);
		}
		return rows;
	}

	for (const tiles of [near, only6]) {
		const page = await openBare(site, tiles);
		const sea = await token(page, 'surface-raised');
		for (const [name, row] of await rowsOf(page)) {
			expect(row, name).toHaveLength(2 * reach + 1);
			expect(
				row.filter((pixel) => !isSame(pixel, sea)),
				name
			).toEqual([]);
		}
		await page.close();
	}

	const original = await openOriginal(site, only6);
	expectFalseCoast(await token(original, 'surface-raised'), await rowsOf(original));
}, 120_000);

interface Coasts {
	readonly name: string;
	readonly longitude: number;
	/** Where they meet the cut in these tiles. */
	readonly latitudes: readonly number[];
	/** Up to just before the next level, where a tile is largest. */
	readonly levels: readonly number[];
	/** The false coast ends here in these tiles, and only the pixels beside it may change. */
	readonly hasFalseCoast?: boolean;
}

const COASTS: readonly Coasts[] = [
	{
		name: 'all',
		longitude: 180,
		latitudes: [71.51, 70.83, 68.96, 64.98, -16.09, -16.55, -84.71],
		levels: [1, 1.95],
		hasFalseCoast: true
	},
	{ name: 'Antarctica', longitude: 180, latitudes: [-84.352], levels: [2, 2.95, 4, 4.95, 5, 5.95] },
	{ name: 'Fiji', longitude: 180, latitudes: [-16.15, -16.784, -16.962], levels: [3, 3.95] },
	{
		name: 'Wrangel Island and Chukotka',
		longitude: 180,
		latitudes: [71.537, 70.994, 68.984],
		levels: [4, 4.95]
	},
	{ name: 'Fiji', longitude: 180, latitudes: [-16.149, -16.786, -16.965], levels: [5, 5.95] },
	{ name: 'Ross Ice Shelf', longitude: 180, latitudes: [-77.703], levels: [6, 6.95] },
	{
		name: 'Wrangel Island and Chukotka',
		longitude: 180,
		latitudes: [71.531, 70.975, 68.977, 65.039],
		levels: [7, 8]
	},
	{
		name: 'Fiji',
		longitude: 180,
		latitudes: [-16.168, -16.482, -16.528, -16.769, -16.967],
		levels: [7, 7.95, 8]
	},
	{
		name: 'Bilbao',
		longitude: CUT,
		latitudes: [43.432],
		levels: [6, 6.95],
		hasFalseCoast: true
	},
	{ name: 'Bilbao', longitude: CUT, latitudes: [43.432], levels: [7, 7.95, 8, 9, 10, 12] }
];

test('real coasts stay where they meet a cut, and nothing changes but the false coast', async ({
	startSite
}) => {
	const site = await startSite();
	const near = await savedTiles({ near: true });
	const reach = 40;
	async function picturesOf(page: Page, coasts: readonly Coasts[]) {
		const pictures = new Map<string, Picture>();
		for (const { name, longitude, latitudes, levels } of coasts) {
			for (const zoom of levels) {
				for (const latitude of latitudes) {
					const at: Place = [longitude, latitude];
					await turnTo(page, at, zoom);
					const [picture = []] = await look(page, [at], reach);
					pictures.set(`${name}, ${latitude}°, level ${zoom}`, picture);
				}
			}
		}
		return pictures;
	}

	const page = await openBare(site, near);
	const [land, sea] = [await token(page, 'background'), await token(page, 'surface-raised')];
	const now = await picturesOf(page, COASTS);
	await page.close();
	for (const [name, picture] of now) {
		expect(showsCoast(picture, land, sea), `${name}: coast`).toBe(true);
	}

	const before = await picturesOf(
		await openOriginal(site, near),
		COASTS.filter(({ hasFalseCoast }) => hasFalseCoast)
	);
	for (const [name, picture] of before) {
		const changes = picture.flatMap((row, y) =>
			row.flatMap((was, x) => {
				const is = now.get(name)?.[y]?.[x] ?? [];
				return isSame(was, is) ? [] : [{ x, was, is }];
			})
		);
		// The line is up to 2 pixels wide, and a real coast that it met can end beside it.
		expect(
			changes.filter(({ x }) => Math.abs(x - reach) > 3),
			name
		).toEqual([]);
		expect(
			changes.filter(({ was }) => isSame(was, land)),
			`${name}: land`
		).toEqual([]);
		expect(
			changes.filter(({ was, is }) => isSame(was, sea) && !isSame(is, sea)),
			`${name}: sea`
		).toEqual([]);
	}
}, 120_000);

test('stations at 180° are drawn like others, and names and borders lie above the pole', async ({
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
		return (await look(page, [at], 0))[0]?.[0]?.[0] ?? [];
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
		'pole',
		'border-glow',
		'borders',
		'stations',
		'places',
		'continents'
	]);
}, 60_000);
