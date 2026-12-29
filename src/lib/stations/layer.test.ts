import {
	createExpression,
	validateStyleMin,
	type LayerSpecification,
	type SourceSpecification
} from '@maplibre/maplibre-gl-style-spec';
import type { Map as GlobeMap } from 'maplibre-gl';
import { expect, test, vi } from 'vitest';
import type { Station } from '../network/types';
import { addStations } from './layer';

const base = { source: 'dmi', lat: 55.6, lon: 12.6, status: 'ok' } as const;
const stations: Station[] = [
	{ ...base, station: 'dmi-1', name: 'Warm', temperature: 21.5, wind_speed: 3 },
	{ ...base, station: 'dmi-2', name: 'Zero', temperature: 0 },
	{ ...base, station: 'dmi-3', name: 'None', lat: -72, lon: -179.5 }
];

function add(list: readonly Station[]) {
	const map = {
		addSource: vi.fn<GlobeMap['addSource']>(),
		addLayer: vi.fn<GlobeMap['addLayer']>()
	};
	const byId = addStations(map, list);
	const [sourceId, source] = map.addSource.mock.calls[0] ?? [];
	const [layer, below] = map.addLayer.mock.calls[0] ?? [];
	return { map, byId, sourceId, source, layer: layer as LayerSpecification, below };
}

test('gives the map one point for each station, with only what is drawn', () => {
	const { map, source } = add(stations);

	expect(map.addSource).toHaveBeenCalledOnce();
	expect(source).toMatchObject({
		type: 'geojson',
		data: {
			type: 'FeatureCollection',
			features: [
				{
					type: 'Feature',
					geometry: { type: 'Point', coordinates: [12.6, 55.6] },
					properties: { station: 'dmi-1', temperature: 21.5 }
				},
				{
					type: 'Feature',
					geometry: { type: 'Point', coordinates: [12.6, 55.6] },
					properties: { station: 'dmi-2', temperature: 0 }
				},
				{
					type: 'Feature',
					geometry: { type: 'Point', coordinates: [-179.5, -72] },
					properties: { station: 'dmi-3' }
				}
			]
		}
	});
	expect(source).not.toHaveProperty('cluster');
});

test('source and layer are valid, and the layer lies below the names', () => {
	const { map, sourceId, source, layer, below } = add(stations);

	expect(
		validateStyleMin({
			version: 8,
			sources: { [String(sourceId)]: source as SourceSpecification },
			layers: [layer]
		})
	).toEqual([]);
	expect(map.addLayer).toHaveBeenCalledOnce();
	expect(layer).toMatchObject({ source: sourceId });
	expect(below).toBe('places');
});

test('stations without a temperature are drawn first, so below the others', () => {
	const { layer } = add(stations);
	const layout = layer.layout as Record<string, unknown>;
	const key = createExpression(layout['circle-sort-key'], 'circle-sort-key');
	if (key.result === 'error') throw new Error(String(key.value));
	const order = (properties: object) =>
		key.value.evaluate({ zoom: 2 }, { type: 'Point', properties: { ...properties } }) as number;

	expect(order({ station: 'dmi-3' })).toBeLessThan(order({ temperature: 0 }));
	expect(order({ temperature: -40 })).toBe(order({ temperature: 30 }));
});

test('gives back the whole station for the id of a point', () => {
	const { byId } = add(stations);

	expect(byId.size).toBe(3);
	expect(byId.get('dmi-2')).toBe(stations[1]);
	expect(byId.get('dmi-4')).toBeUndefined();
});

test('a network without stations is an empty source', () => {
	const { source, byId } = add([]);

	expect(source).toMatchObject({ data: { features: [] } });
	expect(byId.size).toBe(0);
});
