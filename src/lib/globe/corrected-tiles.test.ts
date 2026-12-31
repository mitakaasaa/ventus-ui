import type { AddProtocolAction } from 'maplibre-gl';
import { afterEach, expect, test, vi } from 'vitest';
import { savedTiles } from '../../../tests/saved-tiles';
import { addCorrections, requestTile } from './corrected-tiles';
import { withMovedNames } from './moved-names';
import { withoutSlits } from './sea-slits';
import type { TileId } from './vector-tile';

const addressOf = ({ z, x, y }: TileId) => `https://tiles.test/v1/${z}/${x}/${y}.pbf`;

afterEach(() => vi.unstubAllGlobals());

const withName = { z: 0, x: 0, y: 0 };
/** In the Pacific, west of South America. */
const withNothing = { z: 5, x: 5, y: 20 };

/** On the cut of the sea at 180°, without a name. */
const withCut = { z: 5, x: 0, y: 20 };

test('only tiles that may be corrected are loaded in a different way', () => {
	for (const id of [withName, withCut]) {
		expect(requestTile(addressOf(id), 'Tile')).toEqual({ url: `corrected://${addressOf(id)}` });
	}
	expect(requestTile(addressOf(withNothing), 'Tile')).toBeUndefined();
	expect(requestTile(addressOf(withName), 'Source')).toBeUndefined();
	expect(requestTile('https://tiles.test/planet', 'Tile')).toBeUndefined();
});

test.each([
	'https://tiles.openfreemap.org/planet/20261227_080001_pt/0/0/0.pbf',
	'https://tiles.test/0/0/0',
	'https://tiles.test/0/0/0@2x.mvt?key=1/2/3',
	'http://127.0.0.1:3000/5/20/0/0/0.pbf'
])('the tile is read from the address %s', (address) => {
	expect(requestTile(address, 'Tile')).toBeDefined();
});

class AJAXError extends Error {
	constructor(
		readonly status: number,
		readonly statusText: string,
		readonly url: string,
		readonly body: Blob
	) {
		super(statusText);
	}
}

/** Loads a tile as MapLibre does it, with this answer of the server. */
function load(answer: () => Promise<Response>, abort = new AbortController()) {
	const fetching = vi.fn<(address: string, options: RequestInit) => Promise<Response>>(answer);
	vi.stubGlobal('fetch', fetching);
	const protocols = new Map<string, AddProtocolAction>();
	addCorrections({
		addProtocol: (name, action) => void protocols.set(name, action),
		AJAXError
	});
	const { url } = requestTile(addressOf(withName), 'Tile') ?? { url: '' };
	const action = protocols.get(url.slice(0, url.indexOf('://')));
	if (!action) throw new Error('nobody loads this address');
	return { loaded: action({ url, headers: { Accept: 'x' } }, abort), fetching };
}

test('a tile comes from its own address, with the moved names and without slits', async () => {
	const whole = savedTiles().find(({ z }) => z === 0);
	if (!whole) throw new Error('no tile of the whole world');
	const { loaded, fetching } = load(() => Promise.resolve(new Response(whole.bytes)));

	const { data } = await loaded;

	expect(fetching).toHaveBeenCalledOnce();
	expect(fetching.mock.calls[0]).toMatchObject([addressOf(withName), { headers: { Accept: 'x' } }]);
	expect(new Uint8Array(data as ArrayBuffer)).toEqual(
		withoutSlits(withMovedNames(whole.bytes, whole), whole)
	);
	expect(withMovedNames(whole.bytes, whole)).not.toBe(whole.bytes);
	expect(withoutSlits(whole.bytes, whole)).not.toBe(whole.bytes);
});

test('a tile that the server does not have fails with its status, as without corrections', async () => {
	const { loaded } = load(() => Promise.resolve(new Response('', { status: 404 })));

	await expect(loaded).rejects.toMatchObject({ status: 404, url: addressOf(withName) });
	await expect(loaded).rejects.toBeInstanceOf(AJAXError);
});

test('a server that cannot be reached is an error with the status 0', async () => {
	const { loaded } = load(() => Promise.reject(new TypeError('NetworkError')));

	await expect(loaded).rejects.toMatchObject({ status: 0, url: addressOf(withName) });
});

test('a request that is not needed any more is cancelled, which is no error of the server', async () => {
	const abort = new AbortController();
	const { loaded, fetching } = load(
		() =>
			new Promise((_, reject) => {
				abort.signal.addEventListener('abort', () => reject(abort.signal.reason as Error));
			}),
		abort
	);

	abort.abort();

	await expect(loaded).rejects.toMatchObject({ name: 'AbortError' });
	expect(fetching.mock.calls[0]?.[1].signal).toBe(abort.signal);
});
