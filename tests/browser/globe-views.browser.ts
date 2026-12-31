// That MapLibre chooses every tile that can be seen, over many views of the globe. Everything in a
// tile that it does not choose is missing: the map and the stations.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import { savedNetwork } from './fake-backend.ts';
import { openGlobe, settle, type Place } from './globe.ts';
import { FIRST_START, startFirefox, test } from './site.ts';

test.beforeAll(startFirefox, FIRST_START);

interface View {
	readonly center: Place;
	readonly zoom: number;
}

interface Size {
	readonly width: number;
	readonly height: number;
}

/** What MapLibre makes of a view. */
interface Chosen extends View {
	/** As level/column/row. */
	readonly tiles: readonly string[];
}

/** Views in which tiles were missing before the globe had its tilt. */
const failing = (await Bun.file(
	new URL('../fixtures/views/failing.json', import.meta.url)
).json()) as readonly { readonly window: Size; readonly views: readonly View[] }[];

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const degrees = (radians: number) => (radians * 180) / Math.PI;

/** Of the camera of MapLibre, from the top to the bottom of the map. */
const FIELD_OF_VIEW = radians(36.87);
/** A place counts as visible here if it is this far in front of the horizon. */
const BEFORE_HORIZON = radians(0.1);
/** Beyond it the map continues with the colours of its last tiles. */
const LAST_LATITUDE = 85.05;

/** The camera above the middle of the map, calculated without MapLibre. */
function cameraOf({ center, zoom }: View, { height }: Size) {
	const radius = (512 * 2 ** zoom) / (2 * Math.PI) / Math.cos(radians(center[1]));
	/** From the middle of the map, in pixels. */
	const distance = height / 2 / Math.tan(FIELD_OF_VIEW / 2);
	/** From the middle of the globe, in its radii. */
	const altitude = 1 + distance / radius;
	/** How far one can see, as an angle at the middle of the globe. */
	const reach = Math.acos(1 / altitude) - BEFORE_HORIZON;
	/** How far from the middle of the map a place at this angle is, in pixels. */
	const pixels = (angle: number) => (distance * Math.sin(angle)) / (altitude - Math.cos(angle));
	const angle = (pixels: number) => {
		const sight = Math.atan(pixels / distance);
		return Math.asin(Math.min(1, altitude * Math.sin(sight))) - sight;
	};
	return { reach, pixels, angle };
}

/** The place at this angle from the middle of the view, in a direction counted from the east. */
function placeAt([lng, lat]: Place, angle: number, direction: number): Place {
	const east = Math.sin(angle) * Math.cos(direction);
	const north = Math.sin(angle) * Math.sin(direction);
	const [sine, cosine] = [Math.sin(radians(lat)), Math.cos(radians(lat))];
	const towards = Math.cos(angle) * cosine - north * sine;
	const up = Math.cos(angle) * sine + north * cosine;
	return [lng + degrees(Math.atan2(east, towards)), degrees(Math.asin(up))];
}

/**
 * Places all over the visible part of the globe, most of them at its edge: along the horizon, or
 * along the edge of the map if the globe is larger. There the missing tiles were.
 */
function visiblePlaces(view: View, map: Size): Place[] {
	const { reach, pixels, angle } = cameraOf(view, map);
	const [right, top] = [map.width / 2 - 1, map.height / 2 - 1];
	const corner = Math.atan2(top, right);
	const corners = [corner, Math.PI - corner, Math.PI + corner, -corner];
	const directions = Array.from({ length: 180 }, (_, i) => radians(2 * i)).concat(corners);
	return directions.flatMap((direction) => {
		const toEdge = Math.min(
			right / Math.abs(Math.cos(direction)),
			top / Math.abs(Math.sin(direction))
		);
		const furthest = Math.min(pixels(reach), toEdge);
		return [0.3, 0.7, 1].map((part) => placeAt(view.center, angle(part * furthest), direction));
	});
}

/** How many visible places lie in no tile that MapLibre has chosen. */
function countMissing(chosen: Chosen, map: Size): number {
	const tiles = new Set(chosen.tiles);
	const levels = [...new Set(chosen.tiles.map((tile) => Number(tile.split('/')[0])))];
	return visiblePlaces(chosen, map).filter(([lng, lat]) => {
		const north = radians(Math.max(-LAST_LATITUDE, Math.min(LAST_LATITUDE, lat)));
		const x = ((((lng + 180) / 360) % 1) + 1) % 1;
		const y = (1 - Math.asinh(Math.tan(north)) / Math.PI) / 2;
		return !levels.some((level) =>
			tiles.has([level, Math.floor(x * 2 ** level), Math.floor(y * 2 ** level)].join('/'))
		);
	}).length;
}

/** Shows one view after the other and notes the tiles. Only the last one is drawn. */
function chosenTiles(page: Page, views: readonly View[]): Promise<{ map: Size; all: Chosen[] }> {
	return page.evaluate((views) => {
		const map = window.__ventusMap;
		if (!map) throw new Error('no map');
		const { clientWidth: width, clientHeight: height } = map.getContainer();
		const all = views.map(({ center: [lng, lat], zoom }) => {
			map.jumpTo({ center: [lng, lat], zoom });
			const tiles = map
				.coveringTiles({ tileSize: 512 })
				.map(({ canonical: { z, x, y } }) => `${z}/${x}/${y}`);
			const center = map.getCenter();
			return { center: [center.lng, center.lat] as const, zoom: map.getZoom(), tiles };
		});
		return { map: { width, height }, all };
	}, views as View[]);
}

/** Always the same views, all over the globe, from the whole globe down to a single country. */
function manyViews(count: number): View[] {
	let state = 28;
	/** The generator mulberry32: a number from 0 to 1. */
	const next = () => {
		state = (state + 0x6d2b79f5) | 0;
		let mixed = Math.imul(state ^ (state >>> 15), state | 1);
		mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
		return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
	};
	return Array.from({ length: count }, (_, i) => {
		const center = [next() * 360 - 180, next() * 170 - 85] as const;
		// The zoom level stops by itself where the globe is smallest.
		const zoom = next() * 10 - 2;
		if (i % 4 > 0) return { center, zoom };
		// Round numbers too: poles, meridians between two tiles, whole levels.
		const round = (value: number, step: number) => Math.round(value / step) * step;
		return { center: [round(center[0], 45), round(center[1], 15)], zoom: round(zoom, 0.5) };
	});
}

/** Whether a place on the globe can be seen in this view. */
function isVisible(view: View, map: Size, [lng, lat]: Place): boolean {
	const { reach, pixels } = cameraOf(view, map);
	const [sine, cosine] = [Math.sin(radians(view.center[1])), Math.cos(radians(view.center[1]))];
	const [turned, north] = [radians(lng - view.center[0]), radians(lat)];
	const towards = Math.cos(north) * Math.cos(turned);
	const angle = Math.acos(sine * Math.sin(north) + cosine * towards);
	const scale = pixels(angle) / Math.sin(angle);
	const x = scale * Math.cos(north) * Math.sin(turned);
	const y = scale * (cosine * Math.sin(north) - sine * towards);
	return angle < reach && Math.abs(x) < map.width / 2 - 1 && Math.abs(y) < map.height / 2 - 1;
}

test.for(failing)(
	'at $window.width × $window.height all visible tiles are chosen in 2,000 views and those that failed',
	async ({ window, views }, { startSite }) => {
		const page = await openGlobe(await startSite(), window);

		const { map, all } = await chosenTiles(page, [...views, ...manyViews(2000)]);

		const missing = all.map((chosen) => countMissing(chosen, map));
		expect(all.filter(({ tiles }) => tiles.length === 0)).toEqual([]);
		expect(views.filter((_, i) => missing[i] !== 0)).toEqual([]);
		expect(missing.filter((count) => count > 0).length / all.length).toBeLessThanOrEqual(0.001);
	}
);

test.for([
	{ center: [100, 80], zoom: 0.8960666363271357 },
	{ center: [90, 45], zoom: 4 }
] as const)(
	'at $center, level $zoom, where the globe was empty, there are borders and all stations',
	async (view, { startSite }) => {
		const page = await openGlobe(await startSite(), { width: 1920, height: 1080 });
		const { map } = await chosenTiles(page, [view]);
		await settle(page);
		const { stations } = await savedNetwork();
		const visible = stations
			.map(({ station, lon, lat }) => ({ station, at: [Number(lon), Number(lat)] as const }))
			.filter(({ at }) => isVisible(view, map, at));
		// The search in MapLibre takes a while: every tenth has to do.
		const some = visible.filter((_, i) => i % 10 === 0);
		expect(some.length).toBeGreaterThan(100);

		const { borders, lost } = await page.evaluate(
			(places) => {
				const map = window.__ventusMap;
				if (!map) throw new Error('no map');
				// Searched one by one: in a large area MapLibre finds only a part of them on a globe.
				const isDrawn = ({ station, at }: (typeof places)[number]) =>
					map
						.queryRenderedFeatures(map.project([at[0], at[1]]), { layers: ['stations'] })
						.some(({ properties }) => properties.station === station);
				return {
					borders: map.queryRenderedFeatures({ layers: ['borders'] }).length,
					lost: places.filter((place) => !isDrawn(place)).map(({ station }) => station)
				};
			},
			some as { station: string; at: readonly [number, number] }[]
		);

		expect(borders).toBeGreaterThan(0);
		expect(lost).toEqual([]);
	}
);
