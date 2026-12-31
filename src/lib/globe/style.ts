import type {
	ExpressionSpecification,
	FilterSpecification,
	FontFacesSpecification,
	Map as GlobeMap,
	StyleSpecification
} from 'maplibre-gl';
import type { Lang } from '../i18n';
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
 * layer `pole` does not stand out from it.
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
			pole: {
				type: 'geojson',
				data: {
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
				// The tiles end at 85° north, where the sea would get a coast. This covers it. Other coasts that
				// do not exist are taken out of the tiles themselves, see sea-slits.ts.
				id: 'pole',
				type: 'fill',
				source: 'pole',
				paint: { 'fill-color': colours.sea, 'fill-antialias': false }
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
