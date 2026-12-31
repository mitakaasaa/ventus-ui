import { expect, test, vi } from 'vitest';
import type { Station } from '../network/types';
import { onScreen, StationFinder } from './pointing';

function stationAt(name: string, lon: number, lat: number): Station {
	return { station: name, name, source: 'dmi', lon, lat, status: 'ok' };
}

/**
 * A map on which a degree is 10 pixels, with 0° in the corner. Its camera is a stand-in too. As on the real
 * one, a place on the globe is the same 360 degrees further, and from level 12 on it is not.
 */
function mapWith({ center = [0, 0], zoom = 0, height = 100 } = {}) {
	return {
		getCenter: () => ({ lng: center[0], lat: center[1] }) as never,
		getZoom: () => zoom,
		// With 90 degrees the camera is half the height of the map away from the globe.
		getVerticalFieldOfView: () => 90,
		getContainer: () => ({ clientWidth: 100, clientHeight: height }),
		project: vi.fn(([lon, lat]: [number, number]) => {
			const turns = zoom < 12 ? Math.round(lon / 360) : 0;
			return { x: (lon - 360 * turns) * 10, y: -lat * 10 } as never;
		})
	};
}

const names = (found: { stations: readonly Station[] } | undefined) =>
	found?.stations.map(({ name }) => name);

test('finds the nearest of several stations, and where it is on the globe', () => {
	const finder = new StationFinder(mapWith(), [
		stationAt('left', 1, -1),
		stationAt('right', 2, -1),
		stationAt('far', 9, -9)
	]);

	const found = finder.nearest({ x: 16, y: 12 }, 10);

	expect(names(found)).toEqual(['right']);
	expect(found).toMatchObject({ lon: 2, lat: -1 });
});

test('finds a station up to the reach and not beyond it', () => {
	const finder = new StationFinder(mapWith(), [stationAt('a', 5, -5)]);

	expect(names(finder.nearest({ x: 60, y: 50 }, 10))).toEqual(['a']);
	expect(finder.nearest({ x: 60.1, y: 50 }, 10)).toBeUndefined();
});

test('finds all stations with the same coordinates, in the order of the data', () => {
	const finder = new StationFinder(mapWith(), [
		stationAt('first', 5, -5),
		stationAt('beside', 5.01, -5),
		stationAt('second', 5, -5),
		stationAt('third', 5, -5)
	]);

	expect(names(finder.nearest({ x: 50, y: 50 }, 10))).toEqual(['first', 'second', 'third']);
});

test('gives the same object each time, so that a place can be recognised', () => {
	const finder = new StationFinder(mapWith(), [stationAt('a', 5, -5)]);
	const before = finder.nearest({ x: 50, y: 50 }, 10);

	finder.moved();

	expect(before).toBeDefined();
	expect(finder.nearest({ x: 51, y: 50 }, 10)).toBe(before);
});

test('finds nothing in a network without stations', () => {
	expect(new StationFinder(mapWith(), []).nearest({ x: 0, y: 0 }, 10)).toBeUndefined();
});

test('calculates the places again only after a movement', () => {
	let shift = 0;
	const map = mapWith();
	map.project.mockImplementation(([lon, lat]) => ({ x: lon * 10 + shift, y: -lat * 10 }) as never);
	const finder = new StationFinder(map, [stationAt('a', 1, -1), stationAt('b', 8, -8)]);
	finder.nearest({ x: 10, y: 10 }, 10);
	finder.nearest({ x: 80, y: 80 }, 10);
	expect(map.project).toHaveBeenCalledTimes(2);

	shift = 40;
	finder.moved();

	expect(finder.nearest({ x: 10, y: 10 }, 10)).toBeUndefined();
	expect(names(finder.nearest({ x: 50, y: 10 }, 10))).toEqual(['a']);
	expect(map.project).toHaveBeenCalledTimes(4);
});

// A camera that is as far from the globe as the globe is thick (its radius) sees 60° in every
// direction. At zoom level 0 the equator is 512 pixels long; around 60° north the globe is twice as
// large, because the levels there are counted by the size of what is in the middle.
const radius = 512 / (2 * Math.PI);
test.each([
	['the equator', { center: [100, 0], height: 2 * radius }, [100, 59.9], [100, 60.1]],
	['the date line', { center: [170, 0], height: 2 * radius }, [-130.1, 0], [-129.9, 0]],
	['60° north', { center: [10, 60], height: 4 * radius }, [10, 0.1], [10, -0.1]],
	['zoom level 3', { center: [0, 0], zoom: 3, height: 16 * radius }, [-59.9, 0], [-60.1, 0]]
])(
	'around %s a station just before the horizon is found, one just behind it is not',
	(_, view, before, behind) => {
		const map = mapWith(view);
		const [east = NaN, north = NaN] = before;
		const [eastBehind = NaN, northBehind = NaN] = behind;
		const finder = new StationFinder(map, [
			stationAt('before', east, north),
			stationAt('behind', eastBehind, northBehind),
			stationAt('opposite', (view.center[0] ?? NaN) - 180, -(view.center[1] ?? NaN))
		]);

		expect(names(finder.nearest({ x: east * 10, y: -north * 10 }, 1))).toEqual(['before']);
		expect(finder.nearest({ x: eastBehind * 10, y: -northBehind * 10 }, 1)).toBeUndefined();
		expect(map.project).toHaveBeenCalledOnce();
		const shown = onScreen(map, { lon: east, lat: north });
		expect(shown?.x).toBeCloseTo(east * 10, 6);
		expect(shown?.y).toBeCloseTo(-north * 10, 6);
		expect(onScreen(map, { lon: eastBehind, lat: northBehind })).toBeUndefined();
	}
);

test('a place beyond 180 degrees is looked for on the side of it that is in sight', () => {
	const map = mapWith({ center: [179.99, 0], zoom: 12 });

	expect(onScreen(map, { lon: -179.99, lat: 0 })?.x).toBeCloseTo(1800.1, 6);

	const finder = new StationFinder(map, [stationAt('beyond', -179.99, 0)]);
	expect(names(finder.nearest({ x: 1800, y: 0 }, 1))).toEqual(['beyond']);
});

test('from level 11 to 12 a place goes over evenly from the globe to the flat map', () => {
	// The middle of the map is at 50, 50 and has the longitude 0 and the latitude 60.
	const place = { lon: 0.0125, lat: 60.0125 };
	const at = (zoom: number) => onScreen(mapWith({ center: [0, 60], zoom }), place);
	/** What the stand-in says for the globe. */
	const globe = { x: 0.125, y: -600.125 };
	expect(at(11)).toEqual(globe);
	expect(at(12)).toEqual(globe);

	const between = at(11.25);

	// On the flat map a degree of longitude is as wide everywhere, and one of latitude is stretched by
	// 1 / cos(60°) = 2 there.
	const degree = (512 * 2 ** 11.25) / 360;
	const flat = { x: 50 + 0.0125 * degree, y: 50 - 0.0125 * degree * 2 };
	expect(between?.x).toBeCloseTo(0.75 * globe.x + 0.25 * flat.x, 6);
	expect(between?.y).toBeCloseTo(0.75 * globe.y + 0.25 * flat.y, 2);
});
