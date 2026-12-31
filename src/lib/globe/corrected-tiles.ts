// Lets some map tiles pass through our hands on their way from the server to MapLibre, to correct what is
// wrong in them.
import type {
	AddProtocolAction,
	addProtocol,
	AJAXError,
	RequestParameters,
	ResourceType
} from 'maplibre-gl';
import { hasMovedNames, withMovedNames } from './moved-names';
import { canHaveSlits, withoutSlits } from './sea-slits';
import type { TileId } from './vector-tile';

/** The start of the addresses that MapLibre has to load with `loadTile` below. */
const PROTOCOL = 'corrected';

/** Which tile an address asks for: it has the three numbers in a row, as with OpenFreeMap. */
function tileAt(address: string): TileId | undefined {
	const [, z, x, y] = /\/(\d+)\/(\d+)\/(\d+)(?=[.@?]|$)/.exec(address) ?? [];
	return y === undefined ? undefined : { z: Number(z), x: Number(x), y: Number(y) };
}

/** For `transformRequest` of the map. Only tiles that may need a correction take the way through this file. */
export function requestTile(address: string, type?: ResourceType): RequestParameters | undefined {
	const id = type === 'Tile' ? tileAt(address) : undefined;
	return id && (hasMovedNames(id) || canHaveSlits(id))
		? { url: `${PROTOCOL}://${address}` }
		: undefined;
}

/** Makes MapLibre load the tiles of `requestTile`. Errors are those of MapLibre itself. */
export function addCorrections(maplibre: {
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
		return { data: (id ? withoutSlits(withMovedNames(tile, id), id) : tile).buffer };
	};
	maplibre.addProtocol(PROTOCOL, loadTile);
}
