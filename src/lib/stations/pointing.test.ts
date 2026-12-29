import { expect, test, vi } from 'vitest';
import type { Station } from '../network/types';
import { StationFinder } from './pointing';

function stationAt(name: string, lon: number, lat: number): Station {
	return { station: name, name, source: 'dmi', lon, lat, status: 'ok' };
}

/** A map on which a degree is 10 pixels, with 0° in the corner. Its camera is a stand-in too. */
function mapWith({ center = [0, 0], zoom = 0, height = 100 } = {}) {
	return {
		getCenter: () => ({ lng: center[0], lat: center[1] }) as never,
		getZoom: () => zoom,
		// With 90 degrees the camera is half the height of the map away from the globe.
		getVerticalFieldOfView: () => 90,
		getContainer: () => ({ clientWidth: 100, clientHeight: height }),
		project: vi.fn(([lon, lat]: [number, number]) => ({ x: lon * 10, y: -lat * 10 }) as never)
	};
}

const names = (found: { stations: readonly Station[] } | undefined) =>
	found?.stations.map(({ name }) => name);

test('finds the nearest of several stations, and where it is on the screen', () => {
	const finder = new StationFinder(mapWith(), [
		stationAt('left', 1, -1),
		stationAt('right', 2, -1),
		stationAt('far', 9, -9)
	]);

	const found = finder.nearest({ x: 16, y: 12 }, 10);

	expect(names(found)).toEqual(['right']);
	expect(found).toMatchObject({ x: 20, y: 10 });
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

test('gives the same list each time, so that a place can be recognised', () => {
	const finder = new StationFinder(mapWith(), [stationAt('a', 5, -5)]);
	const before = finder.nearest({ x: 50, y: 50 }, 10);

	finder.moved();

	expect(finder.nearest({ x: 51, y: 50 }, 10)?.stations).toBe(before?.stations);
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
	}
);
