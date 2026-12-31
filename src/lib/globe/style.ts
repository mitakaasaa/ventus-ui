import type {
	ExpressionSpecification,
	FilterSpecification,
	FontFacesSpecification,
	Map as GlobeMap,
	StyleSpecification
} from 'maplibre-gl';
import type { Lang } from '../i18n';
import { MAX_ZOOM } from './view';
import { MOVED_COUNTRIES } from './moved-names';

export interface GlobeColours {
	readonly land: string;
	readonly sea: string;
	readonly coast: string;
	readonly border: string;
	readonly continent: string;
	readonly country: string;
	readonly city: string;
}

interface GlobeStyleOptions {
	readonly colours: GlobeColours;
	/** The files of the families Onest and Tektur. */
	readonly fonts: FontFacesSpecification;
	readonly lang: Lang;
	/** Address of a TileJSON in the OpenMapTiles schema. */
	readonly tilesUrl: string;
}

/** The layers with names, lowest first. Data is drawn below the first one, so that names stay readable. */
export const LABEL_LAYERS = ['places', 'continents'] as const;

/** The source with the detailed map. */
export const TILES = 'tiles';

/** Higher levels only add details that are not drawn here. */
export const TILES_MAX_ZOOM = 10;

/** The source and the layer with the outlines that stand in for the detailed map. */
const OUTLINES = 'outlines';

// The tiles also name Eurasia, Afro-Eurasia, the Americas and Oceania, which would hide these.
const CONTINENTS = [
	'Africa',
	'Antarctica',
	'Asia',
	'Australia',
	'Europe',
	'North America',
	'South America'
];

const isCountry: ExpressionSpecification = ['==', ['get', 'class'], 'country'];
const isCity: ExpressionSpecification = ['in', ['get', 'class'], ['literal', ['city', 'town']]];

/** A country's name where it belongs. The tiles also have the moved names at their old places. */
const isCountryInPlace: ExpressionSpecification = [
	'all',
	isCountry,
	['any', ['has', 'moved'], ['!', ['in', ['get', 'iso_a2'], ['literal', [...MOVED_COUNTRIES]]]]]
];

// Borders at sea are left out.
const isBorder: FilterSpecification = [
	'all',
	['==', ['get', 'admin_level'], 2],
	['!=', ['get', 'maritime'], 1]
];

function nameIn(lang: Lang): ExpressionSpecification {
	return lang === 'ru'
		? ['coalesce', ['get', 'name:ru'], ['get', 'name'], ['get', 'name:en']]
		: ['coalesce', ['get', 'name:en'], ['get', 'name']];
}

/** Changes the language of the names. The map keeps its style, also what others have added to it. */
export function setLabelLanguage(map: Pick<GlobeMap, 'setLayoutProperty'>, lang: Lang): void {
	for (const layer of LABEL_LAYERS) map.setLayoutProperty(layer, 'text-field', nameIn(lang));
}

/** The names of continents help from afar. Closer, they would compete with those of countries. */
export function showContinents(map: Pick<GlobeMap, 'setLayoutProperty'>, visible: boolean): void {
	map.setLayoutProperty('continents', 'visibility', visible ? 'visible' : 'none');
}

/**
 * Draws coasts and borders from a file of our own, below all data. Without tiles nobody knows where
 * the sea is, so the whole globe gets its colour: then it stands out from the black page, and the
 * layer `false-coasts` does not stand out from it.
 */
export function showOutlines(
	map: Pick<GlobeMap, 'addSource' | 'addLayer' | 'setPaintProperty'>,
	colours: GlobeColours,
	outlinesUrl: string
): void {
	const kind: ExpressionSpecification = ['get', 'kind'];
	map.setPaintProperty('land', 'background-color', colours.sea);
	// The lines are coarse: higher levels would only cut them into more tiles.
	map.addSource(OUTLINES, { type: 'geojson', data: outlinesUrl, maxzoom: 5 });
	map.addLayer(
		{
			id: OUTLINES,
			type: 'line',
			source: OUTLINES,
			paint: {
				'line-color': ['case', ['==', kind, 'coast'], colours.coast, colours.border],
				'line-width': ['interpolate', ['linear'], ['zoom'], 0, 0.8, 4, 1.4],
				// A disputed border is weaker, as on the detailed map.
				'line-opacity': ['case', ['==', kind, 'disputed'], 0.5, 1]
			}
		},
		'border-glow'
	);
}

/** Undoes `showOutlines`. */
export function hideOutlines(
	map: Pick<GlobeMap, 'removeSource' | 'removeLayer' | 'setPaintProperty'>,
	colours: GlobeColours
): void {
	map.removeLayer(OUTLINES);
	map.removeSource(OUTLINES);
	map.setPaintProperty('land', 'background-color', colours.land);
}

/**
 * Loads the detailed map anew, from its TileJSON on. This needs a new source: in the old one MapLibre
 * keeps waiting for tiles without an answer, also after `setUrl`. Every layer stays in its place.
 */
export function renewTiles(
	map: Pick<GlobeMap, 'getStyle' | 'addSource' | 'addLayer' | 'removeSource' | 'removeLayer'>
): void {
	const { layers, sources } = map.getStyle();
	const source = sources[TILES];
	if (!source) return;
	const isOfTiles = (layer: (typeof layers)[number]) => 'source' in layer && layer.source === TILES;

	for (const layer of layers) if (isOfTiles(layer)) map.removeLayer(layer.id);
	map.removeSource(TILES);
	map.addSource(TILES, source);
	// From the top down, so that the next higher layer is always there already.
	for (const [index, layer] of [...layers.entries()].toReversed()) {
		if (isOfTiles(layer)) map.addLayer(layer, layers[index + 1]?.id);
	}
}

/**
 * From which latitude to which the sea meets 180° between Fiji and Antarctica, by the first level of
 * the tiles that it holds for. Only there do tiles have a coast by mistake: the polygon of the sea has
 * a slit in those of levels 0 and 1. The tiles take their coasts from other sources at higher levels.
 * These are the coasts of the saved tiles in tests/fixtures/tiles, rounded towards the sea.
 */
const SEA_BELOW_FIJI = [
	// 1-0-1 and 1-1-1: 16.552° and 84.714° S. As in Natural Earth 5.1.2, 1:110 million.
	{ from: 0, north: -16.56, south: -84.7 },
	// 2-0-3, 3-0-4, 4-0-15, 5-0-17 and 5-0-31: 16.965° and 84.352° S. As in Natural Earth, 1:50 and
	// 1:10 million.
	{ from: 2, north: -16.97, south: -84.34 },
	// 7-0-70: 16.967° S. 6-0-54: 77.703° S, the edge of the Ross Ice Shelf, which is land from here on.
	// As in OpenStreetMap, way 1015000999.
	{ from: 6, north: -16.97, south: -77.7 }
] as const;

/**
 * Strips of sea along 180° for one level of the tiles. They are a quarter of a pixel wide on each
 * side, and end as far from the coasts, so that they touch no land; this doubles until the next level.
 * Where they look narrower, near the edge of the globe and the south pole, their outlines cover: these
 * always have the width of a coast. An outline is half transparent at its sides, so one lets coast
 * through where 180° runs between two pixels: with 3 outlines on each other some 5% of it was seen
 * near Antarctica, with 5 at most 3%.
 *
 * Above level 1 this is for tiles of level 1 that are enlarged until better ones are there. Their slit
 * is up to 0.04° east of 180°. The strip covers that too: the nearest land in the east is Scott Island,
 * 0.08° away in OpenStreetMap.
 */
function dateLine(level: number) {
	const width = (0.25 * 360) / (512 * 2 ** level);
	/** The same distance to the north or south. */
	const height = (latitude: number) => width * Math.cos((latitude * Math.PI) / 180);
	const sea = SEA_BELOW_FIJI.findLast(({ from }) => from <= level) ?? SEA_BELOW_FIJI[0];
	const north = sea.north - height(sea.north);
	const south = sea.south + height(sea.south);
	const strip = (west: number, east: number) => [
		[
			[west, south],
			[east, south],
			[east, north],
			[west, north],
			[west, south]
		]
	];
	// One for each side: at level 0 MapLibre leaves out what crosses 180°.
	const strips = [strip(180 - width, 180), strip(-180, -180 + Math.max(width, 0.05))];
	return {
		type: 'Feature' as const,
		properties: { level },
		geometry: {
			type: 'MultiPolygon' as const,
			coordinates: Array.from({ length: 5 }, () => strips).flat()
		}
	};
}

/** Black land in a nearly black sea, with thin lines of light. Every layer costs drawing time. */
export function globeStyle({
	colours,
	fonts,
	lang,
	tilesUrl
}: GlobeStyleOptions): StyleSpecification {
	const names = { type: 'symbol', source: TILES, 'source-layer': 'place' } as const;
	const halo = { 'text-halo-color': colours.land, 'text-halo-width': 1.5 };
	const borders = { type: 'line', source: TILES, 'source-layer': 'boundary' } as const;

	return {
		version: 8,
		projection: { type: 'globe' },
		// Changes of the style appear at once instead of being drawn over many frames.
		transition: { duration: 0 },
		// Without an address for `glyphs` no font comes from others.
		'font-faces': fonts,
		sources: {
			[TILES]: { type: 'vector', url: tilesUrl, maxzoom: TILES_MAX_ZOOM },
			'false-coasts': {
				type: 'geojson',
				// Else the strips, less than a pixel wide, could be simplified away.
				tolerance: 0,
				data: {
					type: 'FeatureCollection',
					features: [
						{
							type: 'Feature',
							properties: {},
							geometry: {
								type: 'Polygon',
								coordinates: [
									[
										[-180, 84.5],
										[180, 84.5],
										[180, 90],
										[-180, 90],
										[-180, 84.5]
									]
								]
							}
						},
						...Array.from({ length: MAX_ZOOM + 1 }, (_, level) => dateLine(level))
					]
				}
			}
		},
		layers: [
			{ id: 'land', type: 'background', paint: { 'background-color': colours.land } },
			{
				id: 'sea',
				type: 'fill',
				source: TILES,
				'source-layer': 'water',
				paint: { 'fill-color': colours.sea, 'fill-outline-color': colours.coast }
			},
			{
				// Covers coasts that do not exist. The tiles end at 85° north, where the sea would get one,
				// and at 180° the polygon of the sea has a slit from Fiji to Antarctica.
				id: 'false-coasts',
				type: 'fill',
				source: 'false-coasts',
				filter: ['any', ['!', ['has', 'level']], ['==', ['get', 'level'], ['zoom']]],
				paint: { 'fill-color': colours.sea }
			},
			{
				...borders,
				id: 'border-glow',
				filter: isBorder,
				paint: {
					'line-color': colours.border,
					'line-width': ['interpolate', ['linear'], ['zoom'], 0, 4, 4, 9],
					'line-blur': ['interpolate', ['linear'], ['zoom'], 0, 4, 4, 9],
					'line-opacity': 0.55
				}
			},
			{
				...borders,
				id: 'borders',
				filter: isBorder,
				paint: {
					'line-color': colours.border,
					'line-width': ['interpolate', ['linear'], ['zoom'], 0, 0.8, 4, 1.4],
					// A disputed border is weaker.
					'line-opacity': ['case', ['==', ['get', 'disputed'], 1], 0.5, 1]
				}
			},
			{
				...names,
				id: 'places',
				filter: [
					'step',
					['zoom'],
					isCountryInPlace,
					3,
					['any', isCountryInPlace, isCity],
					7,
					isCity
				],
				layout: {
					'text-field': nameIn(lang),
					'text-font': ['Onest'],
					'text-size': [
						'interpolate',
						['linear'],
						['zoom'],
						1,
						12,
						6,
						['case', isCountry, 18, ['<=', ['get', 'rank'], 4], 15, 13]
					],
					'text-max-width': 7,
					'text-padding': 5,
					// If there is no room for all: countries first, but Rome before Vatican City.
					'symbol-sort-key': ['+', ['get', 'rank'], ['case', isCountry, 0, 1.5]]
				},
				paint: { ...halo, 'text-color': ['case', isCountry, colours.country, colours.city] }
			},
			{
				...names,
				id: 'continents',
				filter: [
					'all',
					['==', ['get', 'class'], 'continent'],
					['in', ['get', 'name:en'], ['literal', CONTINENTS]]
				],
				layout: {
					'text-field': nameIn(lang),
					'text-font': ['Tektur'],
					'text-size': ['interpolate', ['linear'], ['zoom'], 0, 14, 3, 24],
					'text-letter-spacing': 0.08,
					'text-max-width': 7
				},
				paint: { ...halo, 'text-color': colours.continent }
			}
		]
	};
}
