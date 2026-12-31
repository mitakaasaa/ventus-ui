// The tiles are read back with the library with which MapLibre reads them. The sea on the drawn globe:
// tests/browser/date-line.browser.ts.
import { classifyRings, VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { describe, expect, test } from 'vitest';
import { savedTiles } from '../../../tests/saved-tiles';
import { changeFields, readNumbers, writeField, writeNumbers } from './protobuf';
import { canHaveSlits, withoutSlits } from './sea-slits';
import { FEATURE, isLayer, LAYER, type TileId } from './vector-tile';

type Point = readonly [x: number, y: number];
type Ring = readonly Point[];
/** An outer coast, then its islands. */
type Polygon = readonly Ring[];

const read = (bytes: Uint8Array) => new VectorTile(new PbfReader(bytes));

/** The coasts of each feature with water. The last corner of a ring is followed by the first. */
function coastsIn(bytes: Uint8Array): Ring[][] {
	const water = read(bytes).layers.water;
	return Array.from({ length: water?.length ?? 0 }, (_, i) =>
		(water?.feature(i).loadGeometry() ?? []).map((ring) =>
			ring.slice(0, -1).map(({ x, y }): Point => [x, y])
		)
	);
}

type Edge = readonly [from: Point, to: Point];

const edgesOf = (ring: Ring) =>
	ring.map((from, i): Edge => [from, ring[(i + 1) % ring.length] ?? from]);

/**
 * Where two coasts of the same water run side by side for 40 steps or more, along a column or row of the
 * tile, with at most 4 steps of land between them: `x` or `y`, where, and from where to where. Knows
 * nothing about cuts. In the saved tiles real land as thin as this is at most 28 steps long.
 */
function slitsIn(bytes: Uint8Array): string[] {
	return coastsIn(bytes).flatMap((rings) => {
		const edges = rings.flatMap(edgesOf);
		return (['x', 'y'] as const).flatMap((name) => {
			const [across, along] = name === 'x' ? ([0, 1] as const) : ([1, 0] as const);
			const long = edges.filter(
				([a, b]) =>
					Math.abs(a[along] - b[along]) >= 40 &&
					Math.abs(a[across] - b[across]) <= Math.abs(a[along] - b[along]) / 10
			);
			const at = ([a, b]: Edge, place: number) =>
				a[across] + ((b[across] - a[across]) * (place - a[along])) / (b[along] - a[along]);
			// The sea is to the right of those who go along an edge.
			const seaIsBefore = ([a, b]: Edge) => a[along] < b[along] === (name === 'x');
			return long.filter(seaIsBefore).flatMap((one) =>
				long
					.filter((other) => !seaIsBefore(other))
					.flatMap((other) => {
						const from = Math.max(...[one, other].map(([a, b]) => Math.min(a[along], b[along])));
						const to = Math.min(...[one, other].map(([a, b]) => Math.max(a[along], b[along])));
						if (to - from < 40) return [];
						const widths = [from, to].map((place) => at(other, place) - at(one, place));
						if (Math.min(...widths) < 0 || Math.max(...widths) > 4) return [];
						return [`${name} ${Math.round(at(one, from))} from ${from} to ${to}`];
					})
			);
		});
	});
}

const saved = savedTiles();
const nameOf = ({ z, x, y }: TileId) => `${z}/${x}/${y}`;
/** The saved tile with this name. */
function savedTile(name: string) {
	const tile = saved.find((one) => nameOf(one) === name);
	if (!tile) throw new Error(`no tile ${name}`);
	return tile;
}

/** All slits of the saved tiles: along 180°, and in the sea north of Bilbao. */
const SLITS: Readonly<Record<string, readonly string[]>> = {
	'0/0/0': ['x 4096 from 2239 to 4053', 'x 0 from 2239 to 4053'],
	'1/0/1': ['x 0 from 382 to 4010'],
	'1/1/1': ['x 4096 from 382 to 4010'],
	'6/31/23': ['x 2048 from 0 to 1685']
};

describe('the saved tiles', () => {
	test('have slits only where the sea is cut, and none after they are closed', () => {
		const found = saved
			.map((tile) => [nameOf(tile), slitsIn(tile.bytes)] as const)
			.filter(([, slits]) => slits.length > 0);
		expect(Object.fromEntries(found)).toEqual(SLITS);

		for (const tile of saved) {
			expect(slitsIn(withoutSlits(tile.bytes, tile)), nameOf(tile)).toEqual([]);
		}
	});

	test('stay as they are if they have none', () => {
		for (const tile of saved) {
			const isSame = withoutSlits(tile.bytes, tile) === tile.bytes;
			expect(isSame, nameOf(tile)).toBe(!(nameOf(tile) in SLITS));
		}
	});

	test('keep every other coast, corner by corner, and all that is no sea', () => {
		for (const tile of saved.filter((one) => nameOf(one) in SLITS)) {
			const label = nameOf(tile);
			const closed = withoutSlits(tile.bytes, tile);
			const [before, after] = [tile.bytes, closed].map(
				(bytes) =>
					new Map(
						coastsIn(bytes)
							.flat()
							.flatMap(edgesOf)
							.map((edge) => [edge.join(), edge])
					)
			);
			if (!before || !after) throw new Error('no coasts');

			const gone = [...before].filter(([key]) => !after.has(key)).map(([, edge]) => edge);
			const added = [...after].filter(([key]) => !before.has(key)).map(([, edge]) => edge);
			// Both sides of each slit, and instead a coast without length at its open end.
			expect(gone, label).toHaveLength(2 * (SLITS[label]?.length ?? NaN));
			for (const [from, to] of added) {
				expect(Math.hypot(from[0] - to[0], from[1] - to[1]), label).toBeLessThan(3);
			}

			const others = (bytes: Uint8Array) =>
				Object.entries(read(bytes).layers).map(([name, layer]) => [
					name,
					Array.from({ length: layer.length }, (_, i) => {
						const { id, type, properties } = layer.feature(i);
						return [id, type, properties, name === 'water' || layer.feature(i).loadGeometry()];
					})
				]);
			expect(others(closed), label).toEqual(others(tile.bytes));
		}
	});
});

/** At level 6 the sea is cut in the middle of a tile and at its edges. */
const MIDDLE = 2048;
const LEVEL_6: TileId = { z: 6, x: 31, y: 23 };

/** The polygons as a row of numbers, as tiles have them. */
function geometryOf(polygons: readonly Polygon[]): number[] {
	let last: Point = [0, 0];
	return polygons.flat().flatMap((ring) => [
		...ring.flatMap((corner, i) => {
			const steps = [corner[0] - last[0], corner[1] - last[1]];
			last = corner;
			return [
				...(i === 0 ? [9] : i === 1 ? [8 * (ring.length - 1) + 2] : []),
				...steps.map((step) => (step < 0 ? -2 * step - 1 : 2 * step))
			];
		}),
		15
	]);
}

const POLYGON = writeField(3, 3);
const EXTENT = writeField(5, 4096);

/** A tile with one feature of water for each geometry. */
function tileOf(
	geometries: readonly (readonly number[])[],
	type = POLYGON,
	extent = EXTENT
): Uint8Array<ArrayBuffer> {
	const features = geometries.flatMap((geometry) =>
		writeField(2, [...type, ...writeField(4, writeNumbers(geometry))])
	);
	return Uint8Array.from(writeField(3, [...writeField(1, 'water'), ...features, ...extent]));
}

/** A tile with one feature of water for each group of polygons. */
const tileWith = (...features: (readonly Polygon[])[]) => tileOf(features.map(geometryOf));

/** The polygons as MapLibre sees them, each ring from its first corner in the order of `x`, then `y`. */
function polygonsIn(bytes: Uint8Array): Polygon[] {
	const water = read(bytes).layers.water;
	return Array.from({ length: water?.length ?? 0 }, (_, i) => water?.feature(i)).flatMap(
		(feature) =>
			classifyRings(feature?.loadGeometry() ?? []).map((polygon) =>
				polygon.map((ring) => {
					const corners = ring.slice(0, -1).map(({ x, y }): Point => [x, y]);
					const [first] = corners.toSorted((a, b) => a[0] - b[0] || a[1] - b[1]);
					const start = corners.findIndex((corner) => corner.join() === first?.join());
					return [...corners.slice(start), ...corners.slice(0, start)];
				})
			)
	);
}

/** Exchanges west and east with north and south. The other direction keeps the sea on its side. */
const turned = (polygons: readonly Polygon[]): Polygon[] =>
	polygons.map((polygon) =>
		polygon.map((ring) => ring.map(([x, y]): Point => [y, x]).toReversed())
	);

/** A ring from its corners, such as `0,0 100,0 100,100`. */
const ring = (corners: string): Ring =>
	corners.split(' ').map((corner): Point => {
		const [x = NaN, y = NaN] = corner.split(',').map(Number);
		return [x, y];
	});
const sea = (west: number, north: number, east: number, south: number) =>
	ring(`${west},${north} ${east},${north} ${east},${south} ${west},${south}`);
const island = (west: number, north: number, east: number, south: number) =>
	ring(`${west},${north} ${west},${south} ${east},${south} ${east},${north}`);

/** Shapes of the sea with slits along the middle of the tile, and the same shapes without. */
const CASES: Readonly<Record<string, { open: readonly Polygon[]; closed: readonly Polygon[] }>> = {
	'that ends in the sea': {
		open: [[ring('0,0 4000,0 4000,3000 2050,3000 2048,100 2047,3000 0,3000')]],
		closed: [[ring('0,0 4000,0 4000,3000 2050,3000 2047,3000 0,3000')]]
	},
	'whose sides have several corners': {
		open: [
			[
				ring(
					'0,0 4000,0 4000,3000 2049,3000 2049,1000 2048,100 2048,700 2047,710 2047,2000 2048,3000 0,3000'
				)
			]
		],
		closed: [[ring('0,0 4000,0 4000,3000 2049,3000 2048,3000 0,3000')]]
	},
	'from the coast to an island': {
		open: [
			[
				ring(
					'0,0 4000,0 4000,3000 2049,3000 2048,2000 2500,2000 2500,1000 1000,1000 1000,2000 2048,2000 2048,3000 0,3000'
				)
			]
		],
		closed: [
			[
				ring('0,0 4000,0 4000,3000 2049,3000 2048,3000 0,3000'),
				ring('1000,1000 1000,2000 2048,2000 2500,2000 2500,1000')
			]
		]
	},
	'between two islands': {
		open: [
			[
				sea(0, 0, 4000, 4000),
				ring(
					'1000,500 1000,1000 2047,1000 2048,2000 1500,2000 1500,2500 3000,2500 3000,2000 2048,2000 2048,1000 3000,1000 3000,500'
				)
			]
		],
		closed: [
			[
				sea(0, 0, 4000, 4000),
				ring('1000,500 1000,1000 2047,1000 2048,1000 3000,1000 3000,500'),
				ring('1500,2000 1500,2500 3000,2500 3000,2000 2048,2000')
			]
		]
	},
	'without any width': {
		open: [[sea(0, 0, 4000, 4000), ring('2048,1000 2048,2000 2048,3000')]],
		closed: [[sea(0, 0, 4000, 4000)]]
	},
	// The third one is in between only in the order of the tile.
	'between two of three polygons with islands': {
		open: [
			[sea(0, 0, 2047, 3000), island(500, 500, 600, 600)],
			[sea(100, 3500, 200, 3600)],
			[sea(2048, 0, 4000, 3000), island(3000, 500, 3100, 600)]
		],
		closed: [
			[
				ring('0,0 2047,0 2048,0 4000,0 4000,3000 2048,3000 2047,3000 0,3000'),
				island(500, 500, 600, 600),
				island(3000, 500, 3100, 600)
			],
			[sea(100, 3500, 200, 3600)]
		]
	},
	'between a long and a short coast': {
		open: [[sea(0, 0, 2048, 3000)], [sea(2049, 1000, 4000, 2000)]],
		closed: [
			[
				ring(
					'0,0 2048,0 2048,1000 2049,1000 4000,1000 4000,2000 2049,2000 2048,2000 2048,3000 0,3000'
				)
			]
		]
	},
	'with an island on one side': {
		open: [
			[ring('0,0 2048,0 2046,3000 0,3000')],
			[ring('2048,0 4000,0 4000,3000 2050,3000 2050,2000 2500,2000 2500,1500 2048,1500')]
		],
		closed: [
			[
				ring('0,0 2048,0 4000,0 4000,3000 2050,3000 2046,3000 0,3000'),
				ring('2047,1500 2047,2000 2050,2000 2500,2000 2500,1500 2048,1500')
			]
		]
	},
	'all around a square': {
		open: [
			[sea(-64, -64, 4160, 4160), island(0, 0, 2048, 2048)],
			[sea(0, 0, 2048, 2048), island(500, 500, 600, 600)]
		],
		closed: [[sea(-64, -64, 4160, 4160), island(500, 500, 600, 600)]]
	}
};

describe('a slit', () => {
	test.each(Object.entries(CASES))('%s is closed', (_kind, { open, closed }) => {
		expect(polygonsIn(withoutSlits(tileWith(open), LEVEL_6))).toEqual(polygonsIn(tileWith(closed)));
		// Also from west to east.
		expect(polygonsIn(withoutSlits(tileWith(turned(open)), LEVEL_6))).toEqual(
			polygonsIn(tileWith(turned(closed)))
		);
	});

	/** A slit with a width of 1 from the south, along this column of the tile. */
	const slitAt = (x: number) =>
		tileWith([[ring(`-64,0 4160,0 4160,3000 ${x},3000 ${x},100 ${x - 1},3000 -64,3000`)]]);

	test.each<[string, TileId, column: number]>([
		['at 180°, seen from the east', { z: 3, x: 0, y: 4 }, 0],
		['at 180°, seen from the west', { z: 5, x: 31, y: 17 }, 4096],
		['at the edge of a tile of level 7', { z: 7, x: 62, y: 46 }, 4096],
		['at the edge of a square at level 10', { z: 10, x: 504, y: 374 }, 0]
	])('is closed %s', (_where, id, column) => {
		expect(canHaveSlits(id)).toBe(true);
		expect(slitsIn(slitAt(column))).toHaveLength(1);
		expect(slitsIn(withoutSlits(slitAt(column), id))).toEqual([]);
	});

	test.each<[string, TileId, column: number]>([
		['beside a cut', LEVEL_6, 2100],
		['inside of the sea of Natural Earth', { z: 5, x: 15, y: 11 }, MIDDLE],
		['at an edge of a tile inside of a square', { z: 10, x: 501, y: 371 }, 0]
	])('%s is real land and stays', (_where, id, column) => {
		const tile = slitAt(column);
		expect(withoutSlits(tile, id)).toBe(tile);
	});
});

describe('a real coast along a cut stays', () => {
	test.each<[string, (readonly Polygon[])[]]>([
		['with sea only on one side', [[[sea(0, 0, MIDDLE, 3000)]]]],
		[
			'if it is that of a strip of land 5 steps wide',
			[[[sea(0, 0, 2045, 3000)], [sea(2050, 0, 4000, 3000)]]]
		],
		['if it is that of a channel', [[[sea(MIDDLE, 0, MIDDLE + 1, 3000)]]]],
		[
			'if it is that of a dam between the sea and a lake',
			[[[sea(0, 0, MIDDLE, 3000)]], [[sea(MIDDLE + 1, 0, 4000, 3000)]]]
		],
		[
			'if the land is as short as a pier',
			[[[ring('0,0 4000,0 4000,3000 2049,3000 2048,2993 2048,3000 0,3000')]]]
		]
	])('%s', (_kind, features) => {
		const tile = tileWith(...features);
		expect(withoutSlits(tile, LEVEL_6)).toBe(tile);
	});
});

/** A saved tile with another geometry in each feature with water. */
const withGeometry = (tile: Uint8Array, change: (numbers: number[]) => number[]) =>
	changeFields(tile, (layer) =>
		isLayer('water', layer.bytes)
			? changeFields(layer.bytes, (feature) =>
					feature.number === LAYER.feature
						? changeFields(feature.bytes, (field) =>
								field.number === FEATURE.geometry
									? Uint8Array.from(writeNumbers(change(readNumbers(field.bytes))))
									: undefined
							)
						: undefined
				)
			: undefined
	) ?? new Uint8Array();

describe('a tile stays as it is, so that MapLibre reports what is wrong with it, if it', () => {
	test.each([
		['is cut off', savedTile('6/31/23').bytes.slice(0, 40_000)],
		['is no tile', new TextEncoder().encode('<!doctype html><title>Error</title>')],
		['is empty', new Uint8Array()]
	])('%s', (_case, bytes) => {
		expect(withoutSlits(bytes, LEVEL_6)).toBe(bytes);
	});
});

// Each of these tiles has a slit, which would be closed without the fault.
describe('a slit stays, and with it the whole tile,', () => {
	const slit = CASES['that ends in the sea']?.open ?? [];
	const good = geometryOf(slit);
	const [corners, end] = [good.slice(0, -1), good.slice(-1)];
	const withFault = (geometry: readonly number[]) => tileOf([geometry]);

	test('but not without a fault', () => {
		for (const tile of [tileOf([good]), tileOf([good], POLYGON, []), tileOf([good, good])]) {
			expect(slitsIn(tile)).not.toEqual([]);
			expect(slitsIn(withoutSlits(tile, LEVEL_6))).toEqual([]);
		}
		for (const tile of Object.keys(SLITS).map(savedTile)) {
			const same = withGeometry(tile.bytes, (numbers) => numbers);
			expect(slitsIn(same), nameOf(tile)).not.toEqual([]);
			expect(slitsIn(withoutSlits(same, tile)), nameOf(tile)).toEqual([]);
		}
	});

	test.each<[string, Uint8Array<ArrayBuffer>]>([
		['if a coast starts twice', withFault(good.with(0, 8 * 2 + 1))],
		['if a coast is closed twice', withFault(good.with(-1, 8 * 2 + 7))],
		['if a coast has an unknown command as its start', withFault(good.with(0, 8 + 4))],
		['if a coast has an unknown command as its edges', withFault(good.with(3, (good[3] ?? 0) + 2))],
		['if a coast has an unknown command as its end', withFault(good.with(-1, 8 + 4))],
		['if a coast has an unknown command as an extra', withFault([...corners, 8 + 4, 2, 2, ...end])],
		['if a coast is not closed at the end', withFault([...good, ...corners])],
		['if a coast is not closed before the next one', withFault([...corners, ...good])],
		['if there is an end without a coast', withFault([...good, ...end])],
		['if a coast has no edges', withFault([...good, 9, 0, 0, 15])],
		['if a coast has one edge', withFault([...good, 9, 0, 0, 8 + 2, 2, 2, 15])],
		['if a command is done no times', withFault([...good, 8 * 0 + 1])],
		['if corners are missing', withFault([...good, 9, 0, 0, 8 * 9 + 2, 2, 2, 2, 2])],
		['if half of a corner is missing', withFault([...good, 9, 0, 0, 8 * 2 + 2, 2, 2, 2])],
		['if a step is larger than the format allows', withFault(good.with(1, 2 ** 32))],
		['if an island comes before all outer coasts', tileWith([[island(9, 9, 20, 20)], ...slit])],
		['if the fault is in other water', tileOf([good, corners])],
		['if the water is a line', tileOf([good], writeField(3, 2))],
		['if the water has no type', tileOf([good], [])],
		['if the tile has more steps', tileOf([good], POLYGON, writeField(5, 8192))],
		['if the tile has fewer steps', tileOf([good], POLYGON, writeField(5, 512))]
	])('%s', (_fault, tile) => {
		expect(withoutSlits(tile, LEVEL_6)).toBe(tile);
	});

	test.each(Object.keys(SLITS))('if a coast of the saved tile %s is not complete', (name) => {
		const tile = savedTile(name);
		for (const missing of [1, 2, 3]) {
			const broken = withGeometry(tile.bytes, (numbers) => numbers.slice(0, -missing));
			expect(withoutSlits(broken, tile) === broken, `${missing} missing`).toBe(true);
		}
	});
});
