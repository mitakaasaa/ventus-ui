import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import type { CountryName } from '../src/lib/globe/moved-names.ts';
import { TILES_MAX_ZOOM } from '../src/lib/globe/style.ts';
import { lowestZoom } from '../src/lib/globe/view.ts';
import {
	bestPlace,
	fileOf,
	HIGHEST_LEVEL,
	LEVELS_FILE,
	levelsToCheck,
	lowestFittingLevel,
	marginAt,
	measureText,
	placeAllNames,
	placeName,
	readAreas,
	readPoints,
	type Area,
	type Box,
	type Corner,
	type NamedPoint
} from './country-levels.ts';

const FIXTURES = join(import.meta.dirname, '../tests/fixtures');
const LANGUAGES = ['en', 'ru'] as const;

const file = readFileSync(LEVELS_FILE, 'utf8');
const levels: Record<string, CountryName> = JSON.parse(file);
const [points, areas] = await Promise.all([readPoints(), readAreas()]);

/** Every name with its country, its level, its place and, if that is on land, the part with it. */
const names = Object.entries(points).flatMap(([code, given]) => {
	const { moved } = levels[code] ?? {};
	const point: NamedPoint = moved ? { ...given, ...moved, level: TILES_MAX_ZOOM } : given;
	const parts = areas[code] ?? [];
	const area = parts.find((part) => isInside([point.lng, point.lat], edgesOf(part)));
	return LANGUAGES.map((lang) => ({
		label: `${code} ${lang}`,
		name: point[`name:${lang}`],
		level: levels[code]?.[lang] ?? null,
		isMoved: moved !== undefined,
		point,
		parts,
		area
	}));
});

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
	test('are those of all countries that the saved tiles name, with the same names and ranks', () => {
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
				point.rank !== properties.rank ||
				Math.abs(turned - 180) > step + 0.0001 ||
				Math.abs(lat - point.lat) > step + 0.0001
			);
		});

		expect(wrong).toEqual([]);
	});

	test('lie in their country, except those of 27 countries, whose points are in the sea', () => {
		const outside = Object.entries(points).filter(
			([code, { lng, lat }]) =>
				!(areas[code] ?? []).some((part) => isInside([lng, lat], edgesOf(part)))
		);

		expect(outside.map(([code]) => code)).toEqual(
			'AG CK CV DK FJ FM GS ID IO KI KN KY MC MH MV PH PW SB ST TC TK TO TV VC VG VU WS'.split(' ')
		);
	});
});

describe('country-levels.json', () => {
	// The search for the best places takes about 10 seconds, on a busy computer much longer.
	test('is what the script writes from the saved countries', { timeout: 120_000 }, async () => {
		expect(fileOf(await placeAllNames())).toBe(file);
	});

	test('has all countries in both languages, sorted, on at most 15 kB', () => {
		const codes = Object.keys(levels);

		expect(codes).toEqual(Object.keys(points).toSorted());
		for (const [code, entry] of Object.entries(levels)) {
			const { moved, ...ofLanguages } = entry;
			expect(Object.keys(ofLanguages), code).toEqual(['en', 'ru']);
			for (const level of Object.values(ofLanguages)) {
				if (level === null) continue;
				expect(Number.isInteger(level) && level >= 0 && level <= HIGHEST_LEVEL, code).toBe(true);
			}
			if (!moved) continue;
			const { rank, 'name:en': en, 'name:ru': ru } = points[code] ?? {};
			expect(moved, code).toEqual({
				lng: expect.any(Number),
				lat: expect.any(Number),
				rank,
				'name:en': en,
				'name:ru': ru
			});
		}
		expect(Buffer.byteLength(file)).toBeLessThanOrEqual(15_000);
	});

	// The saved tiles do not name most of them.
	test('has the small island states', () => {
		const states =
			'AG BS BH BB CV KM DM FJ GD KI MV MT MH MU FM NR PW KN LC VC WS ST SC SG SB TO TT TV VU';

		expect(Object.keys(levels)).toEqual(expect.arrayContaining(states.split(' ')));
	});

	test('never names Vatican City, and the Maldives only at the closest level', () => {
		expect(levels.VA).toEqual({ en: null, ru: null });
		// On Malé. At the point of the tiles, in the sea, the name fits at no level.
		expect(levels.MV).toMatchObject({ en: HIGHEST_LEVEL, ru: HIGHEST_LEVEL });
	});

	test('names the largest countries from afar', () => {
		for (const code of ['RU', 'CA', 'BR', 'AU']) {
			for (const lang of LANGUAGES) {
				expect(levels[code]?.[lang] ?? Infinity, `${code} ${lang}`).toBeLessThanOrEqual(2);
			}
		}
	});

	// These had no level or a late one, because the tiles have their points in the sea or at a coast.
	test('names large countries early, wherever their point is', () => {
		const countries = 'ID PH DK GB CU AE HR CL VN MZ JO'.split(' ');

		for (const code of countries) {
			expect(levels[code]?.moved, code).toBeDefined();
			for (const lang of LANGUAGES) {
				expect(levels[code]?.[lang] ?? Infinity, `${code} ${lang}`).toBeLessThanOrEqual(6);
			}
		}
	});

	test('has a level for all countries but three, and all names with a level on land', () => {
		const without = names.filter(({ level }) => level === null);
		const atSea = names.filter(({ area, level }) => !area && level !== null);

		expect(without.map(({ label }) => label)).toEqual(
			['IO', 'TK', 'VA'].flatMap((code) => [`${code} en`, `${code} ru`])
		);
		expect(atSea).toEqual([]);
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

// --- The best place, looked for the other way round than in the script: on a flat map, everywhere ---

/**
 * Whether a text fits anywhere in a part of a country, with so much room around it, on a flat map with
 * a grid of one pixel.
 */
function fitsOnFlatMap(
	name: string,
	level: number,
	part: Area,
	roomAt: (latitude: number) => number
): boolean {
	const size = 512 * 2 ** level;
	const flat = part.rings.map((ring) =>
		ring.map(([lng, lat]) => {
			const down = 0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI);
			return { x: ((lng + 180) / 360) * size, y: down * size };
		})
	);
	const corners = flat.flat();
	const [left, right, top, bottom] = [
		corners.reduce((least, { x }) => Math.min(least, x), Infinity),
		corners.reduce((most, { x }) => Math.max(most, x), -Infinity),
		corners.reduce((least, { y }) => Math.min(least, y), Infinity),
		corners.reduce((most, { y }) => Math.max(most, y), -Infinity)
	];
	const text = measureText(name, level);
	if (right - left < text.right - text.left || bottom - top < text.bottom - text.top) return false;

	const [columns, rows] = [Math.ceil(right - left) + 1, Math.ceil(bottom - top) + 1];
	/** How many places of the grid above and to the left of a place are not in the country. */
	const outside = new Uint32Array((columns + 1) * (rows + 1));
	for (let row = 0; row < rows; row++) {
		const y = top + row;
		const crossings = flat
			.flatMap((ring) =>
				ring.slice(1).flatMap((to, i) => {
					const from = ring[i] ?? to;
					if (from.y > y === to.y > y) return [];
					return [from.x + ((to.x - from.x) * (y - from.y)) / (to.y - from.y) - left];
				})
			)
			.toSorted((a, b) => a - b);
		let [passed, inRow] = [0, 0];
		for (let column = 0; column < columns; column++) {
			while ((crossings[passed] ?? Infinity) < column) passed++;
			if (passed % 2 === 0) inRow++;
			const at = (row + 1) * (columns + 1) + column + 1;
			outside[at] = inRow + (outside[at - columns - 1] ?? 0);
		}
	}
	const countIn = (west: number, east: number, north: number, south: number) => {
		const upTo = (column: number, row: number) => outside[row * (columns + 1) + column] ?? NaN;
		return upTo(east, south) - upTo(west, south) - upTo(east, north) + upTo(west, north);
	};

	for (let row = 0; row < rows; row++) {
		const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (top + row)) / size))) * 180) / Math.PI;
		const room = roomAt(lat);
		const [north, south] = [Math.ceil(row + text.top - room), Math.floor(row + text.bottom + room)];
		if (north < 0 || south >= rows) continue;
		for (let column = 0; column < columns; column++) {
			const west = Math.ceil(column + text.left - room);
			const east = Math.floor(column + text.right + room);
			if (west < 0 || east >= columns) continue;
			if (countIn(west, east + 1, north, south + 1) === 0) return true;
		}
	}
	return false;
}

describe('the places in country-levels.json', () => {
	// One level lower for a moved name, two for one that stays: it may be one level later than possible.
	// A pixel more than needed, because the grid and the flat map are not exact.
	test(
		'are left only by names that would come more than one level later there, for the best one',
		{
			timeout: 60_000
		},
		() => {
			const better = names.filter(({ name, level, isMoved, parts }) => {
				const lower = Number(level) - (isMoved ? 1 : 2);
				if (level === null || lower < 0) return false;
				return parts.some((part) =>
					fitsOnFlatMap(
						name,
						lower,
						part,
						(lat) => 1 + marginAt(lower, { lat, level: TILES_MAX_ZOOM }, part)
					)
				);
			});
			const needless = Object.entries(levels).filter(([code, { moved, ...levelsThere }]) => {
				const point = points[code];
				if (!moved || !point) return false;
				const part = areas[code]?.find((one) => isInside([point.lng, point.lat], edgesOf(one)));
				return LANGUAGES.every((lang) => {
					const given = part && lowestFittingLevel(point[`name:${lang}`], point, part);
					return (given ?? Infinity) <= Number(levelsThere[lang]) + 1;
				});
			});

			expect(better.map(({ label }) => label)).toEqual([]);
			expect(needless.map(([code]) => code)).toEqual([]);
		}
	);

	test('are missing only for names that are larger than every part of their country', () => {
		const nameless = names.filter(({ level }) => level === null);
		const wrong = nameless.filter(({ name, parts }) =>
			parts.some((part) => fitsOnFlatMap(name, HIGHEST_LEVEL, part, () => 0))
		);

		expect(nameless.length).toBeGreaterThan(0);
		expect(wrong.map(({ label }) => label)).toEqual([]);
	});
});

describe('the place of a name', () => {
	const EN = 'Land';
	const RU = 'Страна';
	const pointAt = (lng: number, lat: number, en = EN, ru = RU): NamedPoint => ({
		lng,
		lat,
		level: 10,
		rank: 3,
		'name:en': en,
		'name:ru': ru
	});
	/** An island around a place at the equator, in degrees. */
	const island = (lng: number, width: number, height: number): Area => {
		const [west, east, south, north] = [lng - width / 2, lng + width / 2, -height / 2, height / 2];
		const ring: Corner[] = [
			[west, south],
			[east, south],
			[east, north],
			[west, north],
			[west, south]
		];
		return { island: true, rings: [ring] };
	};

	test('stays if the name comes one level later there than at the best place', () => {
		const country = island(20, 8, 4);
		const point = pointAt(20, 1.2);
		const best = lowestFittingLevel(EN, pointAt(20, 0), country);
		expect(lowestFittingLevel(EN, point, country)).toBe(Number(best) + 1);

		const { moved, en } = placeName(point, [country]);

		expect(moved).toBeUndefined();
		expect(en).toBe(Number(best) + 1);
	});

	test('changes if the name comes two levels later there, to where there is the most room', () => {
		const country = island(20, 8, 4);
		const point = pointAt(20, 1.6);
		const best = lowestFittingLevel(EN, pointAt(20, 0), country);
		expect(lowestFittingLevel(EN, point, country)).toBe(Number(best) + 2);

		const { moved, en } = placeName(point, [country]);

		expect(en).toBe(best);
		// In the middle, but for the letters, which do not lie exactly around their point.
		expect(Math.abs(moved?.lat ?? NaN)).toBeLessThan(0.3);
		expect(moved).toMatchObject({ rank: 3, 'name:en': EN, 'name:ru': RU });
	});

	test('is on land if the tiles have it in the sea', () => {
		const country = island(20, 8, 4);

		const { moved, en, ru } = placeName(pointAt(40, 0), [country]);

		expect(isInside([moved?.lng ?? NaN, moved?.lat ?? NaN], edgesOf(country))).toBe(true);
		expect([en, ru]).not.toContain(null);
	});

	test('is in the largest of the parts where the name fits at the lowest level', () => {
		const [long, large, small] = [island(0, 30, 0.2), island(40, 2.2, 2.2), island(60, 2, 2)];
		expect(lowestFittingLevel(EN, pointAt(40, 0), large)).toBe(
			lowestFittingLevel(EN, pointAt(60, 0), small)
		);

		const { moved } = placeName(pointAt(-90, 0), [long, large, small]);

		// Not in the long one, which is larger, but so narrow that the name fits much later.
		expect(moved?.lng).toBeCloseTo(40, 0);
	});

	test('is the same for both languages, the best one for English if one has to come later', () => {
		// Two short lines and a long one.
		const [en, ru] = ['United Kingdom', 'Великобритания'];
		const level = 5;
		/** An island on which this text just fits at this level. */
		const madeFor = (lng: number, name: string) => {
			const { left, top, right, bottom } = measureText(name, level);
			const degrees = 360 / 512 / 2 ** level;
			return island(lng, (right - left + 8) * degrees, (bottom - top + 8) * degrees);
		};
		const parts = [madeFor(20, en), madeFor(40, ru)];
		const point = pointAt(-90, 0, en, ru);
		expect(placeName(point, parts.slice(0, 1))).toMatchObject({ en: level, ru: level + 1 });
		expect(placeName(point, parts.slice(1)).ru).toBe(level);

		const name = placeName(point, parts);

		expect(name.moved?.lng).toBeCloseTo(20, 0);
		expect(name.en).toBe(level);
		expect(name.ru).toBe(level + 1);
	});

	test('is chosen for the language that fits, if the other one does nowhere', () => {
		const { moved, en, ru } = placeName(pointAt(-90, 0, 'I', 'Соломоновы Острова'), [
			island(20, 0.006, 0.006)
		]);

		expect(moved?.lng).toBeCloseTo(20, 2);
		expect([en, ru]).toEqual([HIGHEST_LEVEL, null]);
	});

	test('is also found if there is no room for the margin, which gives the closest level', () => {
		const { left, right } = measureText(EN, HIGHEST_LEVEL);
		const width = ((right - left + 4) * 360) / 512 / 2 ** HIGHEST_LEVEL;

		const { moved, en } = placeName(pointAt(-90, 0, EN, EN), [island(20, width, width)]);

		expect(moved?.lng).toBeCloseTo(20, 2);
		expect(en).toBe(HIGHEST_LEVEL);
	});

	test('is not looked for in vain: a name that is too large everywhere stays without a level', () => {
		const tiny = [island(20, 0.001, 0.001), island(30, 0.0005, 0.0005)];

		expect(bestPlace(pointAt(20, 0), tiny)).toBeUndefined();
		expect(placeName(pointAt(20, 0), tiny)).toEqual({ en: null, ru: null });
		expect(placeName(pointAt(20, 0), [])).toEqual({ en: null, ru: null });
	});

	test('is not in a hole or beyond the edge of a curved country', () => {
		const ring = (radius: number): Corner[] =>
			Array.from({ length: 61 }, (_, i) => {
				const turn = (i * 2 * Math.PI) / 60;
				return [20 + radius * Math.cos(turn), radius * Math.sin(turn)];
			});
		const country: Area = { island: true, rings: [ring(8), ring(4)] };

		const place = bestPlace(pointAt(-90, 0), [country]);

		expect(place && isInside(place, edgesOf(country))).toBe(true);
	});
});

describe('the lowest level', () => {
	const at = (lat: number): NamedPoint => ({
		lng: 20,
		lat,
		level: 10,
		rank: 1,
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
