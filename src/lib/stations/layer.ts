import type { Map as GlobeMap } from 'maplibre-gl';
import { LABEL_LAYERS } from '../globe/style';
import type { Station } from '../network/types';
import { temperatureColour } from './temperature';

/** The name of the source and of the layer. */
export const STATIONS = 'stations';

/**
 * Draws every station as a glowing point below the names of the map. Call it once for a map.
 *
 * A point carries only what its look needs. The returned map has the whole station by the property
 * `station` of a point, for what `queryRenderedFeatures` finds. Ask that at a point: for a large
 * box MapLibre also returns points that the globe hides.
 */
export function addStations(
	map: Pick<GlobeMap, 'addSource' | 'addLayer'>,
	stations: readonly Station[]
): ReadonlyMap<string, Station> {
	map.addSource(STATIONS, {
		type: 'geojson',
		data: {
			type: 'FeatureCollection',
			features: stations.map(({ station, lon, lat, temperature }) => ({
				type: 'Feature',
				geometry: { type: 'Point', coordinates: [lon, lat] },
				properties: temperature === undefined ? { station } : { station, temperature }
			}))
		},
		// How far tiles overlap, in pixels. The usual 128 are for lines and names; with 0 a point
		// that is rounded onto the edge of a tile would be lost.
		buffer: 1
	});
	map.addLayer(
		{
			id: STATIONS,
			type: 'circle',
			source: STATIONS,
			layout: {
				// Grey below the colours. Only two values, because each is a draw call of its own.
				'circle-sort-key': ['case', ['has', 'temperature'], 1, 0]
			},
			paint: {
				'circle-color': temperatureColour,
				'circle-radius': ['interpolate', ['linear'], ['zoom'], 0, 2, 2, 3, 5, 5, 12, 12],
				// The glow: bright in the middle, gone at the edge. One circle, not a second one around it.
				'circle-blur': 1
			}
		},
		LABEL_LAYERS[0]
	);
	return new Map(stations.map((station) => [station.station, station]));
}
