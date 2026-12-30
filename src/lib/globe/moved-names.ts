// The map tiles have the names of some countries at bad places, for example in the sea. A better place
// is in country-levels.json, see scripts/country-levels.ts. There the name is written into the tile, on
// its way from the server to MapLibre, and the layer `places` leaves out the one at the old place. So
// for the map it is a name like all others, with the same look, language and order of importance.
//
// Not a source and a layer of their own for the moved names: MapLibre gives all names of one layer room
// before those of the next one, and Fiji would hide its capital.
import type {
	AddProtocolAction,
	addProtocol,
	AJAXError,
	RequestParameters,
	ResourceType
} from 'maplibre-gl';
import countryLevels from './country-levels.json';
import { FieldReader, writeField, writeNumbers } from './protobuf';

/** From which level the name of a country fits into it, in each language; `null` if at none. */
export interface CountryName {
	readonly en: number | null;
	readonly ru: number | null;
	/** Only if the name is not at the place that the tiles give it. */
	readonly moved?: {
		readonly lng: number;
		readonly lat: number;
		/** The importance of the country in the tiles, from 1 to 6. */
		readonly rank: number;
		readonly 'name:en': string;
		readonly 'name:ru': string;
	};
}

interface TileId {
	readonly z: number;
	readonly x: number;
	readonly y: number;
}

const moved = Object.entries<CountryName>(countryLevels).flatMap(([code, { moved: to }]) => {
	if (!to) return [];
	const { lng, lat, ...properties } = to;
	return [
		{
			// From the left and the upper edge of the map, as parts of its size.
			across: (lng + 180) / 360,
			down: 0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI),
			properties: { class: 'country', iso_a2: code, ...properties, moved: 1 }
		}
	];
});
type MovedName = (typeof moved)[number];

/** `iso_a2` of the countries whose names are not where the tiles have them. */
export const MOVED_COUNTRIES: readonly string[] = moved.map((name) => name.properties.iso_a2);

/** The names that move into a tile. Like others they are there from the level before their rank on. */
function namesIn({ z, x, y }: TileId): MovedName[] {
	return moved.filter(
		({ across, down, properties }) =>
			properties.rank <= z + 1 &&
			Math.floor(across * 2 ** z) === x &&
			Math.floor(down * 2 ** z) === y
	);
}

/** The numbers of the fields in a vector tile: https://github.com/mapbox/vector-tile-spec, 2.1. */
const TILE = { layer: 3 };
const LAYER = { name: 1, feature: 2, key: 3, value: 4, extent: 5, version: 15 };
const FEATURE = { tags: 2, type: 3, geometry: 4 };
const VALUE = { text: 1, number: 5 };
const POINT = 1;
/** One step to a place. */
const MOVE_TO = 9;

const NEW_LAYER = [
	...writeField(LAYER.name, 'place'),
	...writeField(LAYER.extent, 4096),
	...writeField(LAYER.version, 2)
];

function isPlaces(layer: Uint8Array): boolean {
	const field = new FieldReader(layer);
	while (field.next()) {
		if (field.number === LAYER.name) return new TextDecoder().decode(field.bytes) === 'place';
	}
	return false;
}

/** What has to be added to a layer `place` so that it has these names. */
function fieldsFor(names: readonly MovedName[], { z, x, y }: TileId, layer: Uint8Array): number[] {
	// A property is a pair of numbers: which key and which value of the layer. The new ones come last.
	let [key, value, extent] = [0, 0, 4096];
	const field = new FieldReader(layer);
	while (field.next()) {
		if (field.number === LAYER.key) key++;
		else if (field.number === LAYER.value) value++;
		else if (field.number === LAYER.extent) extent = field.value;
	}

	return names.flatMap(({ across, down, properties }) => {
		const entries = Object.entries(properties);
		const tags = entries.flatMap(() => [key++, value++]);
		const place = [across * 2 ** z - x, down * 2 ** z - y].map((part) =>
			Math.min(Math.round(part * extent), extent - 1)
		);
		return [
			...entries.flatMap(([name, content]) => [
				...writeField(LAYER.key, name),
				...writeField(
					LAYER.value,
					writeField(typeof content === 'string' ? VALUE.text : VALUE.number, content)
				)
			]),
			...writeField(LAYER.feature, [
				...writeField(FEATURE.tags, writeNumbers(tags)),
				...writeField(FEATURE.type, POINT),
				// Twice the steps, because odd numbers are negative ones.
				...writeField(FEATURE.geometry, writeNumbers([MOVE_TO, ...place.map((step) => 2 * step)]))
			])
		];
	});
}

/** Writes the moved names into a vector tile. A broken tile stays as it is: MapLibre reports it. */
export function withMovedNames(tile: Uint8Array<ArrayBuffer>, id: TileId): Uint8Array<ArrayBuffer> {
	const names = namesIn(id);
	if (names.length === 0) return tile;
	try {
		let [start, end] = [tile.length, tile.length];
		let layer: Uint8Array = Uint8Array.from(NEW_LAYER);
		const field = new FieldReader(tile);
		while (field.next()) {
			if (field.number !== TILE.layer || !isPlaces(field.bytes)) continue;
			({ start, end, bytes: layer } = field);
		}
		const added = Uint8Array.from(fieldsFor(names, id, layer));
		const head = writeNumbers([TILE.layer * 8 + 2, layer.length + added.length]);
		const parts = [tile.subarray(0, start), head, layer, added, tile.subarray(end)];
		const whole = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
		let at = 0;
		for (const part of parts) {
			whole.set(part, at);
			at += part.length;
		}
		return whole;
	} catch {
		return tile;
	}
}

/** The start of the addresses that MapLibre has to load with `loadTile` below. */
const PROTOCOL = 'moved-names';

/** Which tile an address asks for: it has the three numbers in a row, as with OpenFreeMap. */
function tileAt(address: string): TileId | undefined {
	const [, z, x, y] = /\/(\d+)\/(\d+)\/(\d+)(?=[.@?]|$)/.exec(address) ?? [];
	return y === undefined ? undefined : { z: Number(z), x: Number(x), y: Number(y) };
}

/** For `transformRequest` of the map. Only tiles that get a name take the way through this file. */
export function requestTile(address: string, type?: ResourceType): RequestParameters | undefined {
	const id = type === 'Tile' ? tileAt(address) : undefined;
	return id && namesIn(id).length > 0 ? { url: `${PROTOCOL}://${address}` } : undefined;
}

/** Makes MapLibre load the tiles of `requestTile`. Errors are those of MapLibre itself. */
export function addMovedNames(maplibre: {
	readonly addProtocol: typeof addProtocol;
	readonly AJAXError: typeof AJAXError;
}): void {
	const loadTile: AddProtocolAction = async ({ url, headers }, { signal }) => {
		const address = url.slice(`${PROTOCOL}://`.length);
		const answer = await fetch(address, { headers, signal }).catch((error: unknown) => {
			if (signal.aborted) throw error;
			throw new maplibre.AJAXError(0, String(error), address, new Blob());
		});
		if (!answer.ok) {
			throw new maplibre.AJAXError(answer.status, answer.statusText, address, await answer.blob());
		}
		const tile = new Uint8Array(await answer.arrayBuffer());
		const id = tileAt(address);
		return { data: (id ? withMovedNames(tile, id) : tile).buffer };
	};
	maplibre.addProtocol(PROTOCOL, loadTile);
}
