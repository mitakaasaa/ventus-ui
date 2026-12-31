// What the files share that change the map tiles on their way from the server to MapLibre.
// The format: https://github.com/mapbox/vector-tile-spec, 2.1.
import { FieldReader } from './protobuf';

export interface TileId {
	readonly z: number;
	readonly x: number;
	readonly y: number;
}

/** The numbers of the fields. */
export const TILE = { layer: 3 };
export const LAYER = { name: 1, feature: 2, key: 3, value: 4, extent: 5, version: 15 };
export const FEATURE = { tags: 2, type: 3, geometry: 4 };

/** Whether a layer has this name. */
export function isLayer(name: string, layer: Uint8Array): boolean {
	const field = new FieldReader(layer);
	while (field.next()) {
		if (field.number === LAYER.name) return new TextDecoder().decode(field.bytes) === name;
	}
	return false;
}
