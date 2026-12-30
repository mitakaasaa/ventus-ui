import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { lowestZoom } from '../src/lib/globe/view.ts';
import {
	countryLevels,
	HIGHEST_LEVEL,
	LEVELS_FILE,
	levelsToCheck,
	lowestFittingLevel,
	marginAt,
	measureText,
	readAreas,
	readPoints,
	type Area,
	type Box,
	type Corner,
	type Level,
	type NamedPoint
} from './country-levels.ts';

const FIXTURES = join(import.meta.dirname, '../tests/fixtures');
const LANGUAGES = ['en', 'ru'] as const;

const file = readFileSync(LEVELS_FILE, 'utf8');
const levels: Record<string, Record<(typeof LANGUAGES)[number], Level>> = JSON.parse(file);
const [points, areas] = await Promise.all([readPoints(), readAreas()]);

/** Every name with its country, its level and, if its point is on land, its area. */
const names = Object.entries(points).flatMap(([code, point]) =>
	LANGUAGES.map((lang) => ({
		label: `${code} ${lang}`,
		name: point[`name:${lang}`],
		level: levels[code]?.[lang] ?? null,
		point,
		area: areas[code]
	}))
);

// --- The saved tiles ---

interface Tile {
	readonly z: number;
	readonly x: number;
	readonly y: number;
	readonly content: VectorTile;
}

const tiles: Tile[] = ['', 'near/'].flatMap((folder) =>
	readdirSync(join(FIXTURES, 'tiles', folder))
		.filter((name) => name.endsWith('.pbf.gz'))
		.map((name) => {
			const [z = NaN, x = NaN, y = NaN] = name.replace('.pbf.gz', '').split('-').map(Number);
			const packed = readFileSync(join(FIXTURES, 'tiles', folder, name));
			return { z, x, y, content: new VectorTile(new PbfReader(gunzipSync(packed))) };
		})
);

/** The features of a layer with their corners in degrees. */
function featuresOf({ z, x, y, content }: Tile, layerName: string) {
	const layer = content.layers[layerName];
	return Array.from({ length: layer?.length ?? 0 }, (_, i) => {
		const feature = layer?.feature(i);
		const lines = (feature?.loadGeometry() ?? []).map((line) =>
			line.map((step): Corner => {
				const down = (y + step.y / 4096) / 2 ** z;
				return [
					((x + step.x / 4096) / 2 ** z) * 360 - 180,
					(Math.atan(Math.sinh(Math.PI * (1 - 2 * down))) * 180) / Math.PI
				];
			})
		);
		return { properties: feature?.properties ?? {}, lines };
	});
}

function tileUnder([lng, lat]: Corner, z: number): [x: number, y: number] {
	const across = (lng + 180) / 360;
	const down = 0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI);
	return [Math.floor(across * 2 ** z), Math.floor(down * 2 ** z)];
}

const savedCountries = tiles.flatMap((tile) =>
	featuresOf(tile, 'place')
		.filter(({ properties }) => properties.class === 'country')
		.map(({ properties, lines }) => ({ z: tile.z, properties, at: lines[0]?.[0] ?? [NaN, NaN] }))
);

// --- The globe, calculated the other way round than in the script: from the screen to the place ---

/** The place under a pixel, counted from `middle` to the right and down, 480 pixels from the camera. */
function placeUnder(right: number, down: number, middle: Corner, level: number): Corner {
	const latitude = (middle[1] * Math.PI) / 180;
	const radius = (512 * 2 ** level) / (2 * Math.PI * Math.cos(latitude));
	const away = Math.hypot(right, down);
	if (away === 0) return middle;
	// The line of sight, the radius of the globe there and the middle of the globe form a triangle.
	const sight = Math.atan(away / 480);
	const turn = Math.asin(((480 + radius) / radius) * Math.sin(sight)) - sight;
	const [east, north] = [right / away, -down / away];
	const sine = Math.cos(turn) * Math.sin(latitude) + north * Math.sin(turn) * Math.cos(latitude);
	const lng = Math.atan2(
		east * Math.sin(turn),
		Math.cos(latitude) * Math.cos(turn) - north * Math.sin(latitude) * Math.sin(turn)
	);
	return [middle[0] + (lng * 180) / Math.PI, (Math.asin(sine) * 180) / Math.PI];
}

type Edge = readonly [Corner, Corner];

function edgesOf({ rings }: Area): Edge[] {
	return rings.flatMap((ring) => ring.slice(1).map((to, i): Edge => [ring[i] ?? to, to]));
}

function isInside([lng, lat]: Corner, edges: readonly Edge[]): boolean {
	let inside = false;
	for (const [a, b] of edges) {
		if (a[1] > lat === b[1] > lat) continue;
		if (lng < a[0] + ((b[0] - a[0]) * (lat - a[1])) / (b[1] - a[1])) inside = !inside;
	}
	return inside;
}

/** Whether all places under a box lie in the area, looked at in a grid of so many columns and rows. */
function liesInside(
	{ left, top, right, bottom }: Box,
	level: number,
	point: NamedPoint,
	area: Area,
	[columns, rows]: readonly [number, number]
): boolean {
	const places = Array.from({ length: (columns + 1) * (rows + 1) }, (_, i) => {
		const x = left + ((right - left) * (i % (columns + 1))) / columns;
		const y = top + ((bottom - top) * Math.floor(i / (columns + 1))) / rows;
		return placeUnder(x, y, [point.lng, point.lat], level);
	});
	// Only edges as far north as the box matter, and most are not.
	const [south, north] = places.reduce(
		([low, high], [, lat]) => [Math.min(low, lat), Math.max(high, lat)],
		[90, -90]
	);
	const edges = edgesOf(area).filter(
		([a, b]) => Math.max(a[1], b[1]) >= south && Math.min(a[1], b[1]) <= north
	);
	return places.every((place) => isInside(place, edges));
}

/** The same in ever smaller steps, so that most places outside are found soon. */
function boxIsInside(
	box: Box,
	level: number,
	point: NamedPoint,
	area: Area,
	stepsInPixels: readonly number[]
): boolean {
	return stepsInPixels.every((pixels) =>
		liesInside(box, level, point, area, [
			Math.ceil((box.right - box.left) / pixels),
			Math.ceil((box.bottom - box.top) / pixels)
		])
	);
}
/** Narrow fjords are not missed. */
const VERY_CLOSELY = [4, 1, 0.25];

function textWithMargin(name: string, level: number, point: NamedPoint, area: Area): Box {
	const { left, top, right, bottom } = measureText(name, level);
	const margin = marginAt(level, point, area);
	return {
		left: left - margin,
		top: top - margin,
		right: right + margin,
		bottom: bottom + margin
	};
}

// --- The file ---

describe('the saved points', () => {
	test('are those of all countries that the saved tiles name, with the same names', () => {
		expect(savedCountries.length).toBeGreaterThan(500);
		const wrong = savedCountries.filter(({ z, properties, at: [lng, lat] }) => {
			const point = points[String(properties.iso_a2)];
			if (!point) return true;
			// Both are rounded to the steps of their tiles. A turn of the globe makes no difference.
			const step = 360 / 4096 / 2 ** Math.min(z, point.level);
			const turned = (((lng - point.lng + 540) % 360) + 360) % 360;
			return (
				point['name:en'] !== properties['name:en'] ||
				point['name:ru'] !== properties['name:ru'] ||
				Math.abs(turned - 180) > step + 0.0001 ||
				Math.abs(lat - point.lat) > step + 0.0001
			);
		});

		expect(wrong).toEqual([]);
	});

	test('lie in the saved area of their country', () => {
		const outside = Object.entries(areas).filter(([code, area]) => {
			const point = points[code];
			return !point || !isInside([point.lng, point.lat], edgesOf(area));
		});

		expect(outside.map(([code]) => code)).toEqual([]);
	});
});

describe('country-levels.json', () => {
	test('is what the script writes from the saved countries', { timeout: 30_000 }, async () => {
		expect(await countryLevels()).toBe(file);
	});

	test('has all countries in both languages, sorted, on at most 15 kB', () => {
		const codes = Object.keys(levels);

		expect(codes).toEqual(Object.keys(points).toSorted());
		for (const [code, entry] of Object.entries(levels)) {
			expect(Object.keys(entry), code).toEqual(['en', 'ru']);
			for (const level of Object.values(entry)) {
				if (level === null) continue;
				expect(Number.isInteger(level) && level >= 0 && level <= HIGHEST_LEVEL, code).toBe(true);
			}
		}
		expect(Buffer.byteLength(file)).toBeLessThanOrEqual(15_000);
	});

	// The saved tiles do not name most of them.
	test('has the small island states', () => {
		const states =
			'AG BS BH BB CV KM DM FJ GD KI MV MT MH MU FM NR PW KN LC VC WS ST SC SG SB TO TT TV VU';

		expect(Object.keys(levels)).toEqual(expect.arrayContaining(states.split(' ')));
	});

	test('never names Vatican City and the Maldives, but the largest countries from afar', () => {
		expect(levels.VA).toEqual({ en: null, ru: null });
		expect(levels.MV).toEqual({ en: null, ru: null });
		for (const code of ['RU', 'CA', 'BR', 'AU']) {
			for (const lang of LANGUAGES) {
				expect(levels[code]?.[lang] ?? Infinity, `${code} ${lang}`).toBeLessThanOrEqual(2);
			}
		}
	});

	test('names no country whose point lies in the sea', () => {
		const inTheSea = names.filter(({ area }) => !area);

		expect(inTheSea.length).toBeGreaterThan(0);
		expect(inTheSea.filter(({ level }) => level !== null)).toEqual([]);
	});

	test(
		'has levels from which the text lies inside its area up to the closest one',
		{ timeout: 30_000 },
		() => {
			const wrong = names.flatMap(({ label, name, level: from, point, area }) => {
				if (from === null || !area) return [];
				const { normal, below } = levelsToCheck(point.lat);
				const checked =
					from === 0 ? [...normal, ...below] : normal.filter((level) => level >= from);
				const isInsideAt = (level: number) => {
					const text = measureText(name, level);
					// At the lowest level the text covers the most, so there every pixel is looked at.
					return level === checked.at(-1)
						? boxIsInside(text, level, point, area, [4, 1])
						: liesInside(text, level, point, area, [12, 4]);
				};
				return checked
					.filter((level) => !isInsideAt(level))
					.map((level) => `${label} at level ${level}`);
			});

			expect(wrong).toEqual([]);
		}
	);

	test('has no level that could be lower', { timeout: 30_000 }, () => {
		const tooLate = names.flatMap(({ label, name, level: from, point, area }) => {
			if (!area || from === 0 || from === null) return [];
			const { below } = levelsToCheck(point.lat);
			const lower = from === 1 ? [0, ...below] : [from - 1];
			return lower.every((level) =>
				boxIsInside(textWithMargin(name, level, point, area), level, point, area, VERY_CLOSELY)
			)
				? [`${label} from ${from}`]
				: [];
		});

		expect(tooLate).toEqual([]);
	});

	test('has no level only for names that are larger than their area even at the closest one', () => {
		const wrong = names.filter(
			({ name, level, point, area }) =>
				area &&
				level === null &&
				boxIsInside(measureText(name, HIGHEST_LEVEL), HIGHEST_LEVEL, point, area, VERY_CLOSELY)
		);

		expect(wrong.map(({ label }) => label)).toEqual([]);
	});

	// The areas are those of Natural Earth, the lines on the map come from OpenStreetMap. The finest
	// saved tile at a point counts: coarser ones are not drawn at the levels of small countries.
	test('has levels at which no border or coast of the saved map tiles runs through a name', () => {
		const drawn = tiles
			.toSorted((a, b) => b.z - a.z)
			.map((tile) => {
				const borders = featuresOf(tile, 'boundary').filter(
					({ properties }) => properties.admin_level === 2 && properties.maritime !== 1
				);
				const coasts = featuresOf(tile, 'water').filter(
					({ properties }) => properties.class === 'ocean'
				);
				const lines = [...borders, ...coasts].flatMap((feature) => feature.lines);
				return { ...tile, edges: edgesOf({ island: false, rings: lines }) };
			});
		const shown = names.filter(({ level }) => level !== null);
		const crossed = shown.filter(({ name, level, point }) => {
			const from = Number(level);
			const middle: Corner = [point.lng, point.lat];
			const { left, top, right, bottom } = measureText(name, from);
			const [west, north] = placeUnder(left, top, middle, from);
			const [east, south] = placeUnder(right, bottom, middle, from);
			const isUnderName = ([lng, lat]: Corner) =>
				lng > west && lng < east && lat > south && lat < north;
			const finest = drawn.find(({ z, x, y }) => {
				const [column, row] = tileUnder(middle, z);
				return column === x && row === y;
			});
			if (!finest) throw new Error(`no saved tile has the point of ${name}`);
			return finest.edges.some(([a, b]) => {
				if (Math.max(a[0], b[0]) < west || Math.min(a[0], b[0]) > east) return false;
				if (Math.max(a[1], b[1]) < south || Math.min(a[1], b[1]) > north) return false;
				const steps = Array.from({ length: 101 }, (_, i) => i / 100);
				return steps.some((step) =>
					isUnderName([a[0] + (b[0] - a[0]) * step, a[1] + (b[1] - a[1]) * step])
				);
			});
		});

		expect(shown.length).toBeGreaterThan(300);
		expect(crossed.map(({ label, level }) => `${label} at level ${level}`)).toEqual([]);
	});
});

describe('the lowest level', () => {
	const at = (lat: number): NamedPoint => ({
		lng: 20,
		lat,
		level: 10,
		'name:en': 'Land',
		'name:ru': 'Страна'
	});
	/** An area as large on all sides of its point, in degrees of latitude. */
	const around = ({ lng, lat }: NamedPoint, size: number, ...holes: Corner[][]): Area => {
		const wide = size / Math.cos((lat * Math.PI) / 180);
		const [west, east, south, north] = [lng - wide, lng + wide, lat - size, lat + size];
		const edge: Corner[] = [
			[west, south],
			[east, south],
			[east, north],
			[west, north],
			[west, south]
		];
		return { island: true, rings: [edge, ...holes] };
	};
	const levelOf = (point: NamedPoint, area: Area) =>
		lowestFittingLevel(point['name:en'], point, area);

	test('is one lower for an area twice as large', () => {
		const point = at(0);
		const sizes = [0.5, 1, 2, 4].map((size) => levelOf(point, around(point, size)));

		expect(sizes[0]).toBeGreaterThan(4);
		expect(sizes).toEqual([0, 1, 2, 3].map((step) => Number(sizes[0]) - step));
	});

	test('is none if the name does not fit at the closest level', () => {
		const point = at(0);

		expect(levelOf(point, around(point, 0.001))).toBeNull();
		expect(levelOf(point, around(point, 0.014))).toBe(HIGHEST_LEVEL);
	});

	test('is the closest one if there is room for the name, but not for its margin', () => {
		const point = at(0);
		const area = around(point, 0.005);
		const { right } = textWithMargin(point['name:en'], HIGHEST_LEVEL, point, area);
		expect(right).toBeGreaterThan((0.005 * 512 * 2 ** HIGHEST_LEVEL) / 360);

		expect(levelOf(point, area)).toBe(HIGHEST_LEVEL);
	});

	test('is 0 only if the name fits also below it, where the globe can be zoomed out to', () => {
		const point = at(60);
		expect(lowestZoom(0, 60)).toBeCloseTo(-1);

		expect(levelOf(point, around(point, 25))).toBe(0);
		// The text and its margins need about 16 pixels to each side: 11.5 degrees at level -1, but
		// half of that at level 0.
		expect(levelOf(point, around(point, 9))).toBe(1);
	});

	test('counts what lies in the middle of an area, but not in it', () => {
		const point = at(0);
		const hole: Corner[] = [
			[20.1, 0.02],
			[20.12, 0.02],
			[20.12, 0.04],
			[20.1, 0.02]
		];

		expect(levelOf(point, around(point, 4, hole))).toBeGreaterThan(
			Number(levelOf(point, around(point, 4)))
		);
	});

	test('is higher next to another country, whose border is less exact than a coast', () => {
		const point = at(0);
		const area = around(point, 0.05);

		expect(levelOf(point, { ...area, island: false })).toBeGreaterThan(
			Number(levelOf(point, area))
		);
	});

	test('is higher for a point that was read from a coarse tile', () => {
		const point = at(0);
		const area = around(point, 0.05);

		expect(levelOf({ ...point, level: 1 }, area)).toBeGreaterThan(Number(levelOf(point, area)));
	});
});

describe('the text', () => {
	test('is broken into lines like on the map', () => {
		const lines = (text: string) => measureText(text, 3).lines;

		expect(lines('Germany')).toBe(1);
		expect(lines('Papua New Guinea')).toBe(2);
		expect(lines('Democratic Republic of the Congo')).toBe(3);
	});

	test('grows from 12 to 18 pixels between the levels 1 and 6, and stays as it is beyond', () => {
		const width = (level: number) => {
			const { left, right } = measureText('Germany', level);
			return right - left;
		};

		expect(width(-1)).toBe(width(1));
		expect(width(6) / width(1)).toBeCloseTo(18 / 12);
		expect(width(3.5) / width(1)).toBeCloseTo(15 / 12);
		expect(width(12)).toBe(width(6));
	});

	test('cannot be measured with a letter that the font does not have', () => {
		expect(() => measureText('日本', 3)).toThrow('Onest has no letter "日"');
	});
});

test('the saved areas take at most 2 MB', () => {
	expect(statSync(join(FIXTURES, 'countries/areas.json.gz')).size).toBeLessThanOrEqual(2_000_000);
});
