// Writes src/lib/globe/country-levels.json: from which zoom level the name of each country fits inside
// its borders and coasts, in English and Russian, and a better place for the names that the map tiles
// place badly, for example in the sea. Run `bun run country-levels` again after a change of the size,
// the font or the line breaks of the names in src/lib/globe/style.ts, or of the saved countries. It
// needs no network: tests/fixtures/countries/README.md says where the areas and the points come from.
// The style that it reads imports the file that it writes, so the old one must be there.
import { join } from 'node:path';
import { createExpression } from '@maplibre/maplibre-gl-style-spec';
import { create } from 'fontkit';
import type { CountryName } from '../src/lib/globe/moved-names.ts';
import { globeStyle, TILES_MAX_ZOOM } from '../src/lib/globe/style.ts';
import { lowestZoom } from '../src/lib/globe/view.ts';
import type { Lang } from '../src/lib/i18n/index.ts';

const ROOT = join(import.meta.dirname, '..');
const COUNTRIES = join(ROOT, 'tests/fixtures/countries');
export const LEVELS_FILE = join(ROOT, 'src/lib/globe/country-levels.json');

/** The globe cannot be zoomed closer. */
export const HIGHEST_LEVEL = 12;

export type Corner = readonly [lng: number, lat: number];

/** One part of a country, such as its mainland or an island. */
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
	/** The importance of the country in the tiles, from 1 to 6. */
	readonly rank: number;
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

/** A place as an arrow of the length 1 from the middle of the globe. */
interface Arrow {
	readonly x: number;
	readonly y: number;
	readonly z: number;
}

function arrowTo([lng, lat]: Corner): Arrow {
	const out = Math.cos(radians(lat));
	return {
		x: out * Math.cos(radians(lng)),
		y: out * Math.sin(radians(lng)),
		z: Math.sin(radians(lat))
	};
}

const product = (a: Arrow, b: Arrow) => a.x * b.x + a.y * b.y + a.z * b.z;

/** What points to the right, up and towards the camera when a place is in the middle of the view. */
interface View {
	readonly right: Arrow;
	readonly up: Arrow;
	readonly out: Arrow;
}

function viewOf([lng, lat]: Corner): View {
	// A quarter turn to the east on the equator, and one to the north, if need be over the pole.
	return { right: arrowTo([lng + 90, 0]), up: arrowTo([lng, lat + 90]), out: arrowTo([lng, lat]) };
}

/** In pixels, `x` to the right of the middle of the view and `y` below it. */
interface Pixels {
	readonly x: number;
	readonly y: number;
}

function toScreen(place: Arrow, view: View, radius: number, mapHeight = LOWEST_MAP): Pixels {
	const camera = 1.5 * mapHeight;
	// The farther a place is from the camera than the middle, the smaller it looks.
	const depth = radius * (1 - product(place, view.out));
	const scale = (radius * camera) / (camera + depth);
	return { x: product(place, view.right) * scale, y: -product(place, view.up) * scale };
}

/** Where a place is on the screen when `middle` is in the middle. */
export function project(
	place: Corner,
	middle: Corner,
	level: number,
	mapHeight = LOWEST_MAP
): Pixels {
	return toScreen(arrowTo(place), viewOf(middle), globeRadius(level, middle[1]), mapHeight);
}

/** A piece of the border or coast of an area. */
interface Edge {
	readonly from: Arrow;
	readonly to: Arrow;
}

/**
 * The edges of an area. Long ones are cut into pieces of a degree, because on a globe they are curved.
 * No part of a country is so large that it reaches the hidden half of the globe.
 */
function edgesOf({ rings }: Area): Edge[] {
	return rings.flatMap((ring) =>
		ring.slice(1).flatMap(([lng, lat], i) => {
			const [startLng, startLat] = ring[i] ?? [lng, lat];
			const [east, north] = [lng - startLng, lat - startLat];
			const pieces = Math.max(1, Math.ceil(Math.hypot(east, north)));
			const arrowAt = (part: number) => arrowTo([startLng + east * part, startLat + north * part]);
			return Array.from({ length: pieces }, (_, piece) => ({
				from: arrowAt(piece / pieces),
				to: arrowAt((piece + 1) / pieces)
			}));
		})
	);
}

/** The same area without the corners that are nearer than `detail` to the one before, in degrees. */
function coarser({ island, rings }: Area, detail: number): Area {
	const isFar = (a: Corner, b: Corner) => Math.hypot(a[0] - b[0], a[1] - b[1]) >= detail;
	return {
		island,
		rings: rings.map((ring) => {
			let last: Corner | undefined;
			return ring.filter((corner, i) => {
				if (last && i < ring.length - 1 && !isFar(corner, last)) return false;
				last = corner;
				return true;
			});
		})
	};
}

/** How far a line stays away from a box at least, sideways, up or down. Quickly calculated. */
function leastGap(a: Pixels, b: Pixels, box: Box): number {
	return Math.max(
		box.left - Math.max(a.x, b.x),
		Math.min(a.x, b.x) - box.right,
		box.top - Math.max(a.y, b.y),
		Math.min(a.y, b.y) - box.bottom
	);
}

/** How far it really does. Negative: how far it reaches into the box. */
function gapTo(a: Pixels, b: Pixels, box: Box): number {
	// How far the start of the line lies beyond each side of the box, and how that changes to its end.
	const sides = [
		[box.left - a.x, a.x - b.x],
		[a.x - box.right, b.x - a.x],
		[box.top - a.y, a.y - b.y],
		[a.y - box.bottom, b.y - a.y]
	] as const;
	const gapAt = (part: number) =>
		Math.max(...sides.map(([start, change]) => start + change * part));
	// The gap is least at an end of the line, or where another side becomes the farthest one.
	let least = Math.min(gapAt(0), gapAt(1));
	for (const [i, [start, change]] of sides.entries()) {
		for (const [otherStart, otherChange] of sides.slice(i + 1)) {
			const part = (otherStart - start) / (change - otherChange);
			if (part > 0 && part < 1) least = Math.min(least, gapAt(part));
		}
	}
	return least;
}

interface Gaps {
	/** How far the nearest edge stays away from the box. */
	readonly nearest: number;
	/** How far each edge does at least. */
	readonly atLeast: Float64Array;
}

/** How far edges stay away from a box around the middle of the view. */
function gapsAround(edges: readonly Edge[], view: View, radius: number, box: Box): Gaps {
	const atLeast = new Float64Array(edges.length);
	let least = Infinity;
	// Runs a hundred million times: with `entries()` the whole script takes almost twice as long.
	for (let i = 0; i < edges.length; i++) {
		const { from, to } = edges[i] as Edge;
		const gap = leastGap(toScreen(from, view, radius), toScreen(to, view, radius), box);
		atLeast[i] = gap;
		if (gap < least) least = gap;
	}
	// Few edges can be the nearest one. Only these are looked at closely, first the likeliest one.
	let nearest = Infinity;
	for (const limit of [least, Infinity]) {
		for (let i = 0; i < edges.length; i++) {
			const gap = atLeast[i] as number;
			if (gap > limit || gap >= nearest) continue;
			const { from, to } = edges[i] as Edge;
			const [a, b] = [toScreen(from, view, radius), toScreen(to, view, radius)];
			nearest = Math.min(nearest, gapTo(a, b, box));
		}
	}
	return { nearest, atLeast };
}

/** Whether a place lies in an area, not in one of its holes. */
function contains({ rings }: Area, [lng, lat]: Corner): boolean {
	let isInside = false;
	for (const ring of rings) {
		let from = ring[0];
		for (const to of ring) {
			if (from && from[1] > lat !== to[1] > lat) {
				const crossing = from[0] + ((to[0] - from[0]) * (lat - from[1])) / (to[1] - from[1]);
				if (lng < crossing) isInside = !isInside;
			}
			from = to;
		}
	}
	return isInside;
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
export function marginAt(
	level: number,
	point: Pick<NamedPoint, 'lat' | 'level'>,
	{ island }: Area
): number {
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
export function lowestFittingLevel(
	name: string,
	point: Pick<NamedPoint, 'lng' | 'lat' | 'level'>,
	area: Area
): Level {
	const view = viewOf([point.lng, point.lat]);
	const edges = edgesOf(area);

	// The point lies in the area and in the text. So the text lies in the area if no edge touches it.
	function fits(level: number, margin = marginAt(level, point, area)): boolean {
		const radius = globeRadius(level, point.lat);
		return gapsAround(edges, view, radius, measureText(name, level)).nearest > margin;
	}

	const { normal, below } = levelsToCheck(point.lat);
	const tooLow = normal.findIndex((level) => !fits(level));
	// Without room for the margin it is in doubt whether the name fits. Then it comes last, at the
	// closest level: `null` is only for a name that is larger than its area even there.
	if (tooLow === 0) return fits(HIGHEST_LEVEL, 0) ? HIGHEST_LEVEL : null;
	if (tooLow > 0) return Math.ceil(normal[tooLow - 1] ?? HIGHEST_LEVEL);
	return below.every((level) => fits(level)) ? 0 : 1;
}

// --- The place where a name fits at the lowest level ---

/** Moved names are written into the tiles of all levels, see src/lib/globe/moved-names.ts. */
const MOVED_LEVEL = TILES_MAX_ZOOM;

/** A text that shall fit from a level on. */
interface Wish {
	readonly name: string;
	readonly level: number;
	readonly box: Box;
	/** Without the margin, see `lowestFittingLevel`. */
	readonly inDoubt: boolean;
}

function wishFor(name: string, level: number, inDoubt = false): Wish {
	return { name, level, box: measureText(name, level), inDoubt };
}

/** Places are told apart in steps of so many pixels, far less than the margin. */
const PLACE_STEP = 0.25;

/** A field on the map, in degrees, with the distance from its middle to its sides. */
interface Field {
	readonly middle: Corner;
	readonly wide: number;
	readonly high: number;
}

/** What is known about a text that may be anywhere in a field. */
interface Known {
	/** The edges of the area that can be the nearest ones. */
	readonly edges: readonly Edge[];
	/** Whether the text lies in the area at all these places. */
	readonly isInside: boolean;
}

/** What is seen of a text in the middle of a field. */
interface Look {
	/** How many pixels there are more than needed. Negative: how many are missing. */
	readonly room: number;
	/** By how many pixels this may differ at the other places of the field. */
	readonly change: number;
	/** What is known about the whole field from this. */
	learn(): Known;
}

function lookAt(
	{ middle, wide, high }: Field,
	{ level: whole, box, inDoubt }: Wish,
	area: Area,
	known: Known
): Look {
	const [, lat] = middle;
	// A name that fits at the lowest level that can be reached fits at 0 too.
	const levelAt = (latitude: number) => (whole === 0 ? lowestZoom(0, latitude) : whole);
	const radius = globeRadius(levelAt(lat), lat);
	const { nearest, atLeast } = gapsAround(known.edges, viewOf(middle), radius, box);
	const margin = inDoubt ? 0 : marginAt(levelAt(lat), { lat, level: MOVED_LEVEL }, area);
	// If no edge is near, the text lies outside or inside as a whole. From outside, an edge has to come
	// at least from the side of the text to its point.
	const isClear = nearest > margin;
	const isInside = isClear && (known.isInside || contains(area, middle));
	const outside = Math.max(box.left, -box.right, box.top, -box.bottom);

	// The gap to an edge changes on the way to another place of the field: by the way itself, and by how
	// much the globe turns, bends and enlarges the area on it.
	const [toEquator, toPole] = [
		Math.max(Math.abs(lat) - high, 0),
		Math.min(Math.abs(lat) + high, 89)
	];
	const way = Math.max(radians(wide) * Math.cos(radians(toEquator)), radians(high));
	const largest = globeRadius(levelAt(toPole), toPole);
	const size = Math.hypot(Math.max(-box.left, box.right), Math.max(-box.top, box.bottom));
	const reach = (size + Math.abs(nearest)) / largest;
	const change = largest * way * (1 + 2 * reach * Math.tan(radians(toPole)) + 2 * reach ** 2);
	return {
		room: (isClear && !isInside ? outside : nearest) - margin,
		change,
		learn: () => ({
			edges: known.edges.filter((_, i) => (atLeast[i] ?? 0) <= nearest + 2 * change),
			isInside: isInside && nearest > change
		})
	};
}

/** Cuts a field into columns and rows. */
function cut({ middle: [lng, lat], wide, high }: Field, columns: number, rows: number): Field[] {
	return Array.from({ length: columns * rows }, (_, i) => ({
		middle: [
			lng + wide * ((2 * (i % columns) + 1) / columns - 1),
			lat + high * ((2 * Math.floor(i / columns) + 1) / rows - 1)
		] as const,
		wide: wide / columns,
		high: high / rows
	}));
}

/**
 * The place of an area with the most room around these texts, or the first one found with enough room.
 * `undefined` if they fit nowhere.
 *
 * Starts with fields of about the same width and height that cover the area. A field that cannot have a
 * better place than the best one so far is left out, the others are quartered, until the steps are too
 * small to matter.
 */
function findPlace(
	area: Area,
	wishes: readonly Wish[],
	wanted: 'roomiest' | 'any'
): Corner | undefined {
	const [edge = []] = area.rings;
	const [lngs, lats] = [edge.map(([lng]) => lng), edge.map(([, lat]) => lat)];
	const [west, east] = [Math.min(...lngs), Math.max(...lngs)];
	const [south, north] = [Math.min(...lats), Math.max(...lats)];
	const texts = wishes.map((wish) => ({
		wish,
		area: coarser(area, (PLACE_STEP * 360) / 512 / 2 ** wish.level)
	}));

	let best: { readonly place: Corner; readonly room: number } | undefined;
	const whole = {
		middle: [(west + east) / 2, (south + north) / 2],
		wide: (east - west) / 2,
		high: (north - south) / 2
	} as const;
	const ratio = (whole.wide * Math.cos(radians(whole.middle[1]))) / whole.high;
	const known = texts.map((text) => ({ edges: edgesOf(text.area), isInside: false }));
	let fields: { readonly field: Field; readonly known: readonly Known[] }[] = cut(
		whole,
		Math.max(1, Math.round(ratio)),
		Math.max(1, Math.round(1 / ratio))
	).map((field) => ({ field, known }));
	while (fields.length > 0) {
		const seen = fields.map(({ field, known }) => ({
			field,
			looks: known.map((one, i) => {
				const { wish, area: outline } = texts[i] as (typeof texts)[number];
				return lookAt(field, wish, outline, one);
			})
		}));
		for (const { field, looks } of seen) {
			// The text with the least room counts.
			const room = Math.min(...looks.map((look) => look.room));
			if (room > (best?.room ?? 0)) best = { place: field.middle, room };
		}
		if (best && wanted === 'any') break;
		const enough = best ? best.room + PLACE_STEP : 0;
		fields = seen.flatMap(({ field, looks }) => {
			if (looks.some(({ room, change }) => room + change <= enough)) return [];
			if (looks.every(({ change }) => change < PLACE_STEP)) return [];
			const known = looks.map((look) => look.learn());
			return cut(field, 2, 2).map((quarter) => ({ field: quarter, known }));
		});
	}
	return best?.place;
}

/** The largest part of a country in which these texts fit has them. The parts are sorted by size. */
function roomiestPlace(parts: readonly Area[], wishes: readonly Wish[]): Corner | undefined {
	for (const part of parts) {
		const place = findPlace(part, wishes, 'roomiest');
		if (place) return place;
	}
	return undefined;
}

/** The lowest level from which a name fits anywhere in a country, or `undefined` if it does nowhere. */
function lowestWish(name: string, parts: readonly Area[]): Wish | undefined {
	const fits = (wish: Wish) => parts.some((part) => findPlace(part, [wish], 'any'));
	for (let level = 0; level <= HIGHEST_LEVEL; level++) {
		const wish = wishFor(name, level);
		if (fits(wish)) return wish;
	}
	const last = wishFor(name, HIGHEST_LEVEL, true);
	return fits(last) ? last : undefined;
}

/**
 * The place in a country where its name fits at the lowest level, in both languages, or `undefined` if
 * there is none. One place need not be the best for both, because the texts have different forms. Then
 * the levels rise as little as possible, first the Russian one.
 */
export function bestPlace(
	point: Pick<NamedPoint, 'name:en' | 'name:ru'>,
	parts: readonly Area[]
): Corner | undefined {
	const [en, ru] = [lowestWish(point['name:en'], parts), lowestWish(point['name:ru'], parts)];
	if (!en || !ru) {
		// A name that fits nowhere has no say.
		const only = en ?? ru;
		return only && roomiestPlace(parts, [only]);
	}

	for (let later = 0; later <= 2 * HIGHEST_LEVEL; later++) {
		for (let ofEnglish = 0; ofEnglish <= later; ofEnglish++) {
			const [enLevel, ruLevel] = [en.level + ofEnglish, ru.level + later - ofEnglish];
			if (Math.max(enLevel, ruLevel) > HIGHEST_LEVEL) continue;
			const place = roomiestPlace(parts, [
				wishFor(en.name, enLevel, en.inDoubt),
				wishFor(ru.name, ruLevel, ru.inDoubt)
			]);
			if (place) return place;
		}
	}
	return undefined;
}

/**
 * The point of the tiles stays if the name fits there at most one level later than at the best place, in
 * both languages. Otherwise the name moves to the best place.
 */
export function placeName(point: NamedPoint, parts: readonly Area[]): CountryName {
	function levelsAt(at: Pick<NamedPoint, 'lng' | 'lat' | 'level'>): Record<Lang, Level> {
		// Without a part the point lies in the sea, where no name fits.
		const part = parts.find((one) => contains(one, [at.lng, at.lat]));
		const level = (lang: Lang) => part && lowestFittingLevel(point[`name:${lang}`], at, part);
		return { en: level('en') ?? null, ru: level('ru') ?? null };
	}
	const isMuchLater = (given: Level, best: Level) =>
		best !== null && (given === null || given > best + 1);

	const given = levelsAt(point);
	const best = bestPlace(point, parts);
	if (!best) return given;
	// Finer than the tiles of the highest level, into which the name is written.
	const [lng, lat] = [Number(best[0].toFixed(5)), Number(best[1].toFixed(5))];
	const levels = levelsAt({ lng, lat, level: MOVED_LEVEL });
	if (!isMuchLater(given.en, levels.en) && !isMuchLater(given.ru, levels.ru)) return given;
	const { rank, 'name:en': en, 'name:ru': ru } = point;
	return { ...levels, moved: { lng, lat, rank, 'name:en': en, 'name:ru': ru } };
}

export async function readPoints(): Promise<Record<string, NamedPoint>> {
	return Bun.file(join(COUNTRIES, 'points.json')).json();
}

/** The parts of each country, the largest first. */
export async function readAreas(): Promise<Record<string, Area[]>> {
	const packed = await Bun.file(join(COUNTRIES, 'areas.json.gz')).bytes();
	return JSON.parse(new TextDecoder().decode(Bun.gunzipSync(packed)));
}

export async function placeAllNames(): Promise<Record<string, CountryName>> {
	const [points, areas] = await Promise.all([readPoints(), readAreas()]);
	return Object.fromEntries(
		Object.entries(points)
			.toSorted(([a], [b]) => (a < b ? -1 : 1))
			.map(([code, point]) => [code, placeName(point, areas[code] ?? [])])
	);
}

/** The contents of the file, with one line for each country. */
export function fileOf(names: Readonly<Record<string, CountryName>>): string {
	const lines = Object.entries(names).map(([code, name]) => {
		const spaced = JSON.stringify(name, null, 1).replaceAll(/\n */g, ' ');
		return `\t"${code}": ${spaced}`;
	});
	return `{\n${lines.join(',\n')}\n}\n`;
}

if (import.meta.main) {
	const names = await placeAllNames();
	await Bun.write(LEVELS_FILE, fileOf(names));
	const moved = Object.values(names).filter((name) => name.moved);
	console.log(
		`${LEVELS_FILE}: ${Object.keys(names).length} countries, ${moved.length} names moved`
	);
}
