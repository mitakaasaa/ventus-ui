// Writes src/lib/globe/country-levels.json: from which zoom level the name of each country fits inside
// its borders and coasts, in English and Russian. Run `bun run country-levels` again after a change of
// the size, the font or the line breaks of the names in src/lib/globe/style.ts, or of the saved
// countries. It needs no network: tests/fixtures/countries/README.md says where the areas and the
// points come from.
import { join } from 'node:path';
import { createExpression } from '@maplibre/maplibre-gl-style-spec';
import { create } from 'fontkit';
import { globeStyle } from '../src/lib/globe/style.ts';
import { lowestZoom } from '../src/lib/globe/view.ts';
import type { Lang } from '../src/lib/i18n/index.ts';

const ROOT = join(import.meta.dirname, '..');
const COUNTRIES = join(ROOT, 'tests/fixtures/countries');
export const LEVELS_FILE = join(ROOT, 'src/lib/globe/country-levels.json');

/** The globe cannot be zoomed closer. */
export const HIGHEST_LEVEL = 12;

export type Corner = readonly [lng: number, lat: number];

/** The part of a country that carries the point of its name. */
export interface Area {
	/** No other country shares its border: all of it is coast. */
	readonly island: boolean;
	/** The outer edge, then holes, such as Lesotho in South Africa. */
	readonly rings: readonly (readonly Corner[])[];
}

/** Where the map tiles have the name of a country. */
export interface NamedPoint {
	readonly lng: number;
	readonly lat: number;
	/** The level of the tile that it was read from, which says how much it is rounded. */
	readonly level: number;
	readonly 'name:en': string;
	readonly 'name:ru': string;
}

/** In pixels from the point of the name, y downwards. */
export interface Box {
	readonly left: number;
	readonly top: number;
	readonly right: number;
	readonly bottom: number;
}

export type Level = number | null;

// --- The text as MapLibre draws it ---

/** MapLibre lays text out in units of which one em has 24. */
const EM = 24;
/** Where MapLibre puts the baseline of a letter, in these units below the `y` of its layout. */
const BASELINE = 27;
const FONT = 'Onest';

interface PlacedLetter {
	readonly grapheme: string;
	readonly x: number;
	readonly y: number;
}

/** The function of MapLibre that breaks a text into lines and places its letters. */
type ShapeText = (
	text: unknown,
	glyphs: Record<string, { default: Record<string, { metrics: { advance: number } }> }>,
	...rest: readonly unknown[]
) => { positionedLines: { positionedGlyphs: PlacedLetter[] }[] } | false;

// MapLibre exports it only in its source, which its package contains. The path is a variable, or
// TypeScript would check that source by the rules of this project.
const SHAPING = '../node_modules/maplibre-gl/src/symbol/shaping.ts';
const { shapeText } = (await import(SHAPING)) as { shapeText: ShapeText };

// The fonts are variable; without a choice they have the weight 400, like the names on the map.
const fonts = await Promise.all(
	['latin', 'latin-ext', 'cyrillic'].map(async (part) => {
		const file = join(ROOT, `src/lib/theme/fonts/${FONT.toLowerCase()}-${part}.woff2`);
		const font = create(await Bun.file(file).bytes());
		if (!('glyphForCodePoint' in font)) throw new Error(`${file} is a collection of fonts`);
		return font;
	})
);

interface Letter {
	readonly advance: number;
	readonly left: number;
	readonly right: number;
	/** Above the baseline. */
	readonly top: number;
	readonly bottom: number;
}
const letters = new Map<string, Letter>();

/** The size of a letter in units of the layout. MapLibre places each one alone, without kerning. */
function letter(character: string): Letter {
	const known = letters.get(character);
	if (known) return known;
	const code = character.codePointAt(0) ?? 0;
	const font = fonts.find((one) => one.hasGlyphForCodePoint(code));
	if (!font || character.length > 1) throw new Error(`${FONT} has no letter "${character}"`);
	const { advanceWidth, bbox } = font.glyphForCodePoint(code);
	const scale = EM / font.unitsPerEm;
	const measured = {
		advance: advanceWidth * scale,
		left: bbox.minX * scale,
		right: bbox.maxX * scale,
		top: bbox.maxY * scale,
		bottom: bbox.minY * scale
	};
	letters.set(character, measured);
	return measured;
}

const places = globeStyle({
	colours: {
		land: '#000',
		sea: '#000',
		coast: '#000',
		border: '#000',
		continent: '#000',
		country: '#000',
		city: '#000'
	},
	fonts: {},
	lang: 'en',
	tilesUrl: ''
}).layers.find((layer) => layer.id === 'places');
if (places?.type !== 'symbol') throw new Error('the style has no layer with places');
const layout = places.layout ?? {};

const parsed = createExpression(layout['text-size'], 'text-size');
if (parsed.result === 'error') throw new Error('the size of the names is not understood');
const textSize = parsed.value;

/** The size of a country's name in pixels. */
function sizeAt(level: number): number {
	return textSize.evaluate({ zoom: level }, { type: 'Point', properties: { class: 'country' } });
}

/** The box around the letters of a country's name at a level, as MapLibre draws them, without halo. */
export function measureText(text: string, level: number): Box & { readonly lines: number } {
	const glyphs = Object.fromEntries([...text].map((one) => [one, { metrics: letter(one) }]));
	const shaped = shapeText(
		{ sections: [{ text, scale: null, image: null, fontStack: null }] },
		{ [FONT]: { default: glyphs } },
		{},
		{},
		FONT,
		Number(layout['text-max-width']) * EM,
		// The rest are the defaults of MapLibre, which the style keeps: the height of a line, centred
		// on its point, centred lines, no spacing, no offset, horizontal.
		1.2 * EM,
		'center',
		'center',
		0,
		[0, 0],
		1,
		false,
		EM,
		EM
	);
	if (!shaped) throw new Error(`"${text}" cannot be drawn`);

	const boxes = shaped.positionedLines
		.flatMap((line) => line.positionedGlyphs)
		.filter(({ grapheme }) => grapheme.trim() !== '')
		.map(({ grapheme, x, y }) => {
			const { left, right, top, bottom } = letter(grapheme);
			const baseline = y + BASELINE;
			return { left: x + left, right: x + right, top: baseline - top, bottom: baseline - bottom };
		});
	const scale = sizeAt(level) / EM;
	return {
		lines: shaped.positionedLines.length,
		left: scale * Math.min(...boxes.map((box) => box.left)),
		top: scale * Math.min(...boxes.map((box) => box.top)),
		right: scale * Math.max(...boxes.map((box) => box.right)),
		bottom: scale * Math.max(...boxes.map((box) => box.bottom))
	};
}

// --- The country as it lies on the screen, with the point of its name in the middle ---

const EARTH_RADIUS_KM = 6371;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/**
 * The height of the map in the lowest window that counts, in pixels. The camera of MapLibre is 1.5
 * times as far away. The nearer it is, the smaller looks what lies away from the middle, so in every
 * higher window a country is seen slightly larger.
 */
const LOWEST_MAP = 320;

/** The radius of the globe in pixels, at a level that counts at this latitude. */
function globeRadius(level: number, latitude: number): number {
	return (512 * 2 ** level) / (2 * Math.PI * Math.cos(radians(latitude)));
}

/** A place on a globe with the radius 1, as seen from above the middle of the view. */
interface Place {
	readonly east: number;
	readonly north: number;
	/** How much farther from the camera than the middle. */
	readonly depth: number;
}

function placeOn([lng, lat]: Corner, middle: Corner): Place {
	const [turn, latitude, own] = [radians(lng - middle[0]), radians(lat), radians(middle[1])];
	const [up, out] = [Math.sin(latitude), Math.cos(latitude)];
	return {
		east: out * Math.sin(turn),
		north: up * Math.cos(own) - out * Math.sin(own) * Math.cos(turn),
		depth: 1 - up * Math.sin(own) - out * Math.cos(own) * Math.cos(turn)
	};
}

/** Pixels to the right of the middle and below it. */
type Pixels = readonly [x: number, y: number];

function toScreen({ east, north, depth }: Place, radius: number, mapHeight = LOWEST_MAP): Pixels {
	const camera = 1.5 * mapHeight;
	const scale = (radius * camera) / (camera + radius * depth);
	return [east * scale, -north * scale];
}

/** Where a place is on the screen when `middle` is in the middle. */
export function project(
	place: Corner,
	middle: Corner,
	level: number,
	mapHeight = LOWEST_MAP
): Pixels {
	return toScreen(placeOn(place, middle), globeRadius(level, middle[1]), mapHeight);
}

/**
 * The rings of an area. Long edges are cut into pieces of a degree, because on a globe they are curved.
 * No part of a country is so large that it reaches the hidden half of the globe.
 */
function ringsAround(middle: Corner, { rings }: Area): Place[][] {
	return rings.map((ring) =>
		ring.flatMap((to, i) => {
			const from = ring[i - 1] ?? to;
			const [east, north] = [to[0] - from[0], to[1] - from[1]];
			const pieces = Math.max(1, Math.ceil(Math.hypot(east, north)));
			return Array.from({ length: pieces }, (_, piece) => {
				const part = (piece + 1) / pieces;
				return placeOn([from[0] + east * part, from[1] + north * part], middle);
			});
		})
	);
}

/** Whether a straight line runs through a box, or touches it. */
function crosses([ax, ay]: Pixels, [bx, by]: Pixels, { left, top, right, bottom }: Box): boolean {
	if (Math.max(ax, bx) < left || Math.min(ax, bx) > right) return false;
	if (Math.max(ay, by) < top || Math.min(ay, by) > bottom) return false;
	// The line passes the box if all four corners lie on the same side of it.
	const side = (x: number, y: number) => Math.sign((bx - ax) * (y - ay) - (by - ay) * (x - ax));
	const sides = side(left, top) + side(right, top) + side(left, bottom) + side(right, bottom);
	return Math.abs(sides) < 4;
}

// --- From which level a name fits ---

/** The halo of the text, and what the measured size may differ from the drawn one, in pixels. */
const TEXT_MARGIN = 2;
/**
 * How far the drawn borders and coasts may lie from those of Natural Earth, in kilometres. In tiles of
 * the levels 5 to 8 coasts differ by up to 0.7, in all oceans. Borders differ by up to 4 around the
 * Alps, on Hispaniola and in Venezuela, but by up to 10 in the deserts of Arabia, where no name comes
 * near them. Other borders were not compared.
 */
const COAST_MARGIN = 1;
const BORDER_MARGIN = 4;

/** How far a name must stay away from the edge of its area, in pixels. */
export function marginAt(level: number, point: NamedPoint, { island }: Area): number {
	const pixelsPerKm = globeRadius(level, point.lat) / EARTH_RADIUS_KM;
	// A tile has 4096 steps on 512 pixels, and the point lies on the nearest one.
	const rounding = 2 ** (level - point.level) / 16;
	return TEXT_MARGIN + rounding + (island ? COAST_MARGIN : BORDER_MARGIN) * pixelsPerKm;
}

/** The levels to check, highest first: in steps of a half to 0, then in the same way below it. */
export function levelsToCheck(latitude: number): { normal: number[]; below: number[] } {
	const lowest = lowestZoom(0, latitude);
	const normal = Array.from({ length: 2 * HIGHEST_LEVEL + 1 }, (_, i) => HIGHEST_LEVEL - i / 2);
	const below = Array.from({ length: Math.ceil(-2 * lowest) }, (_, i) =>
		Math.max(lowest, -(i + 1) / 2)
	);
	return { normal, below };
}

/**
 * The lowest whole level from which the text of a name lies inside the area, there and at every higher
 * level, or `null` if it does not even at the closest one. 0 is only for a name that also fits at the
 * levels below 0 that can be reached with its point in the middle; otherwise it is 1.
 */
export function lowestFittingLevel(name: string, point: NamedPoint, area: Area): Level {
	const middle: Corner = [point.lng, point.lat];
	const rings = ringsAround(middle, area);

	// The point lies in the area and in the text. So the text lies in the area if no edge touches it.
	function fits(level: number, margin = marginAt(level, point, area)): boolean {
		const radius = globeRadius(level, point.lat);
		const text = measureText(name, level);
		const box = {
			left: text.left - margin,
			top: text.top - margin,
			right: text.right + margin,
			bottom: text.bottom + margin
		};
		return !rings.some((ring) => {
			const corners = ring.map((place) => toScreen(place, radius));
			return corners.some((to, i) => crosses(corners[i - 1] ?? to, to, box));
		});
	}

	const { normal, below } = levelsToCheck(point.lat);
	const tooLow = normal.findIndex((level) => !fits(level));
	// Without room for the margin it is in doubt whether the name fits. Then it comes last, at the
	// closest level: `null` is only for a name that is larger than its area even there.
	if (tooLow === 0) return fits(HIGHEST_LEVEL, 0) ? HIGHEST_LEVEL : null;
	if (tooLow > 0) return Math.ceil(normal[tooLow - 1] ?? HIGHEST_LEVEL);
	return below.every((level) => fits(level)) ? 0 : 1;
}

export async function readPoints(): Promise<Record<string, NamedPoint>> {
	return Bun.file(join(COUNTRIES, 'points.json')).json();
}

/** Without the countries whose point lies in no part of them, but in the sea. */
export async function readAreas(): Promise<Record<string, Area>> {
	const packed = await Bun.file(join(COUNTRIES, 'areas.json.gz')).bytes();
	return JSON.parse(new TextDecoder().decode(Bun.gunzipSync(packed)));
}

/** The contents of the file. */
export async function countryLevels(): Promise<string> {
	const [points, areas] = await Promise.all([readPoints(), readAreas()]);
	const lines = Object.entries(points)
		.toSorted(([a], [b]) => (a < b ? -1 : 1))
		.map(([code, point]) => {
			const area = areas[code];
			const level = (lang: Lang) =>
				area ? lowestFittingLevel(point[`name:${lang}`], point, area) : null;
			return `\t"${code}": { "en": ${level('en')}, "ru": ${level('ru')} }`;
		});
	return `{\n${lines.join(',\n')}\n}\n`;
}

if (import.meta.main) {
	const text = await countryLevels();
	await Bun.write(LEVELS_FILE, text);
	console.log(`${LEVELS_FILE}: ${Object.keys(JSON.parse(text)).length} countries`);
}
