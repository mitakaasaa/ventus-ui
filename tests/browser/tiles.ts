// Stands in for OpenFreeMap: the saved tiles as answers for `site.open(path, { answers })`, or from a
// server on this computer.
import { readdir } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PageOptions } from './site.ts';

const FIXTURES = fileURLToPath(new URL('../fixtures/tiles/', import.meta.url));
const SERVER = 'https://tiles.openfreemap.org';

/** The address of the TileJSON, which the map asks for first. */
export const TILES_URL = `${SERVER}/planet`;

type Answers = NonNullable<PageOptions['answers']>;

async function readSaved(file: string): Promise<Uint8Array<ArrayBuffer>> {
	return Bun.gunzipSync(await Bun.file(FIXTURES + file).bytes());
}

interface SavedTilesOptions {
	/** Also the tiles of levels 3 to 10 in `near/`, for looking at a few places from nearby. */
	readonly near?: boolean;
}

interface SavedMap {
	/** `sparse` makes MapLibre enlarge a tile of a lower level where one is not saved. */
	readonly tileJson: { readonly tiles: readonly [string]; readonly sparse: true };
	readonly tiles: readonly { readonly path: string; readonly body: Uint8Array<ArrayBuffer> }[];
}

/** The saved files. The path of a tile is `{z}/{x}/{y}`. */
async function readSavedMap({ near = false }: SavedTilesOptions): Promise<SavedMap> {
	const tileJson = JSON.parse(new TextDecoder().decode(await readSaved('planet.json.gz'))) as {
		tiles: [string];
	};
	const folders = near ? ['', 'near/'] : [''];
	const files = await Promise.all(
		folders.map(async (folder) => (await readdir(FIXTURES + folder)).map((name) => folder + name))
	);
	const tiles = await Promise.all(
		files
			.flat()
			.filter((file) => file.endsWith('.pbf.gz'))
			.map(async (file) => ({
				path: basename(file, '.pbf.gz').replaceAll('-', '/'),
				body: await readSaved(file)
			}))
	);
	return { tileJson: { ...tileJson, sparse: true }, tiles };
}

export async function savedTiles(options: SavedTilesOptions = {}): Promise<Answers> {
	const { tileJson, tiles } = await readSavedMap(options);
	const [address] = tileJson.tiles;
	return [
		[TILES_URL, { body: JSON.stringify(tileJson) }],
		...tiles.map(({ path, body }) => [address.replace('{z}/{x}/{y}', path), { body }] as const),
		[/^https:\/\/tiles\.openfreemap\.org\/planet\/.+\.pbf$/, { status: 404 }]
	];
}

/**
 * Serves all saved tiles on a free port of 127.0.0.1, each at its own address, and 404 for others.
 * `url` is the address of the TileJSON.
 */
export async function serveSavedTiles(): Promise<{ readonly url: string; stop(): Promise<void> }> {
	const { tileJson, tiles } = await readSavedMap({ near: true });
	const bodies = new Map(tiles.map(({ path, body }) => [`/${path}.pbf`, body]));
	// The next server on this port may have other tiles.
	const headers = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
	const server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		fetch(request) {
			const { origin, pathname } = new URL(request.url);
			if (pathname === '/planet') {
				return Response.json({ ...tileJson, tiles: [`${origin}/{z}/{x}/{y}.pbf`] }, { headers });
			}
			const body = bodies.get(pathname);
			if (!body) return new Response(null, { status: 404, headers });
			return new Response(body, {
				headers: { ...headers, 'content-type': 'application/vnd.mapbox-vector-tile' }
			});
		}
	});
	return { url: `${server.url.origin}/planet`, stop: () => server.stop(true) };
}

/** What the tile server does with a tile. The TileJSON always answers. */
export type TileBehaviour =
	| 'answer'
	/** Takes the request and never answers it. */
	| 'silent'
	/** Breaks the connection off after the first 40 kB. */
	| 'cut'
	/** Sends 40 kB, then nothing more. */
	| 'stalled'
	/** Sends 8 kB every 100 ms: about 3 seconds for a tile. */
	| 'slow';

export interface TileServer {
	/** The address of the TileJSON. */
	readonly url: string;
	/** The paths of all requests so far, in order. */
	readonly requests: readonly string[];
	/** Counts from the next request on. */
	behaviour: TileBehaviour;
	stop(): Promise<void>;
}

/**
 * A real server on 127.0.0.1, for what the interception of requests hides: the cache of the browser,
 * and answers that break off. Every tile has the same saved content.
 */
export async function startTileServer(behaviour: TileBehaviour): Promise<TileServer> {
	const tile = await readSaved('1-1-0.pbf.gz');
	const requests: string[] = [];

	async function sendTile(response: ServerResponse): Promise<void> {
		const now = tileServer.behaviour;
		if (now === 'silent') return;
		response.writeHead(200, {
			'access-control-allow-origin': '*',
			'cache-control': 'public, max-age=315360000',
			'content-length': tile.length,
			'content-type': 'application/vnd.mapbox-vector-tile'
		});
		switch (now) {
			case 'answer':
				response.end(tile);
				return;
			case 'cut':
				response.write(tile.subarray(0, 40_000), () => response.destroy());
				return;
			case 'stalled':
				response.write(tile.subarray(0, 40_000));
				return;
			case 'slow':
				for (let at = 0; at < tile.length && !response.destroyed; at += 8_000) {
					response.write(tile.subarray(at, at + 8_000));
					await Bun.sleep(100);
				}
				response.end();
				return;
			default:
				now satisfies never;
		}
	}

	const server = createServer((request, response) => {
		const path = request.url ?? '';
		requests.push(path);
		if (path !== '/planet') {
			void sendTile(response);
			return;
		}
		response.writeHead(200, {
			'access-control-allow-origin': '*',
			'cache-control': 'public, max-age=86400',
			'content-type': 'application/json'
		});
		response.end(JSON.stringify({ tiles: [`${origin}/{z}/{x}/{y}.pbf`], minzoom: 0, maxzoom: 14 }));
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

	const tileServer: TileServer = {
		url: `${origin}/planet`,
		requests,
		behaviour,
		stop: () =>
			new Promise((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			})
	};
	return tileServer;
}
