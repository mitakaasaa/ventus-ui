import type {
	ExpressionSpecification,
	FilterSpecification,
	FontFacesSpecification,
	Map as GlobeMap,
	StyleSpecification
} from 'maplibre-gl';
import type { Lang } from '../i18n';
import { MAX_ZOOM } from './view';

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

type Range = readonly [north: number, south: number];

/**
 * Where there is sea at 180°, by the first level of the tiles that it holds for, rounded by up to
 * 0.02° towards the sea. The coasts of the tiles come from Natural Earth up to level 5 (1:110 million,
 * then 1:50 and 1:10 million) and from OpenStreetMap above, so the latitudes differ.
 *
 * Read from the tiles in tests/fixtures/tiles: levels 0 and 1, and all coasts of level 6 and higher
 * except Antarctica, from the tiles 7-0-*. No tile is saved for the others: levels 2 to 5 are from
 * `ne_50m_ocean` and `ne_10m_ocean` of Natural Earth 5.1.2, and the Ross Ice Shelf, which is land
 * from level 6 on, is from way 1015000999 of OpenStreetMap.
 */
const SEA_AT_DATE_LINE: readonly { readonly from: number; readonly ranges: readonly Range[] }[] = [
	{
		from: 0,
		ranges: [
			[85, 71.53],
			[70.83, 68.98],
			[64.97, -16.04],
			[-16.56, -84.7]
		]
	},
	{
		from: 2,
		ranges: [
			[85, 71.54],
			[70.99, 68.99],
			[65.06, -16.12],
			[-16.17, -16.44],
			[-16.54, -16.77],
			[-16.97, -84.34]
		]
	},
	{
		from: 6,
		ranges: [
			[85, 71.54],
			[70.97, 68.98],
			[65.03, -16.13],
			[-16.17, -16.48],
			[-16.53, -16.76],
			[-16.97, -77.7]
		]
	}
];

/**
 * Strips of sea along 180° for one level of the tiles. They are a quarter of a pixel wide on each
 * side, and end as far from the coasts, so that they touch no land; this doubles until the next level.
 * Where they look narrower, near the edge of the globe and the south pole, their outlines cover: these
 * always have the width of a coast. An outline is half transparent at its sides, so each strip is
 * there several times.
 *
 * A tile of level 1 that is enlarged until better ones are there has its false line up to 0.04° east
 * of 180°. From Fiji to Antarctica there is no land within 0.08°, so the strip covers that too.
 */
function dateLine(level: number) {
	const width = (0.25 * 360) / (512 * 2 ** level);
	const ranges = SEA_AT_DATE_LINE.findLast(({ from }) => from <= level)?.ranges ?? [];
	/** The same distance to the north or south. */
	const height = (latitude: number) => width * Math.cos((latitude * Math.PI) / 180);
	const strip = (west: number, east: number, [coastInNorth, coastInSouth]: Range) => {
		const [north, south] = [
			coastInNorth - height(coastInNorth),
			coastInSouth + height(coastInSouth)
		];
		return [
			[
				[west, south],
				[east, south],
				[east, north],
				[west, north],
				[west, south]
			]
		];
	};
	return {
		type: 'Feature' as const,
		properties: { level },
		geometry: {
			type: 'MultiPolygon' as const,
			// One for each side: at level 0 MapLibre leaves out what crosses 180°.
			coordinates: ranges.flatMap((range) => {
				const isSouth = range === ranges.at(-1);
				const strips = [
					strip(180 - width, 180, range),
					strip(-180, -180 + (isSouth ? Math.max(width, 0.05) : width), range)
				];
				return Array.from({ length: 3 }, () => strips).flat();
			})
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
				filter: ['step', ['zoom'], isCountry, 3, ['any', isCountry, isCity], 7, isCity],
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
				maxzoom: 3,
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
