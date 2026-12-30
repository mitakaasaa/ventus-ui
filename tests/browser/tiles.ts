// Stands in for OpenFreeMap: the saved tiles as answers for `site.open(path, { answers })`.
import { readdir } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import type { PageOptions } from './site.ts';

const FIXTURES = fileURLToPath(new URL('../fixtures/tiles/', import.meta.url));
const SERVER = 'https://tiles.openfreemap.org';

/** The address of the TileJSON, which the map asks for first. */
export const TILES_URL = `${SERVER}/planet`;

type Answers = NonNullable<PageOptions['answers']>;

async function readSaved(file: string): Promise<Uint8Array> {
	return Bun.gunzipSync(await Bun.file(FIXTURES + file).bytes());
}

export async function savedTiles(): Promise<Answers> {
	const tileJson = JSON.parse(new TextDecoder().decode(await readSaved('planet.json.gz'))) as {
		tiles: [string];
	};
	const [address] = tileJson.tiles;
	const files = (await readdir(FIXTURES)).filter((name) => name.endsWith('.pbf.gz'));
	const tiles = await Promise.all(
		files.map(async (file) => {
			const [z = '', x = '', y = ''] = file.replace('.pbf.gz', '').split('-');
			const url = address.replace('{z}', z).replace('{x}', x).replace('{y}', y);
			return [url, { body: await readSaved(file) }] as const;
		})
	);
	return [
		// `sparse` makes MapLibre enlarge a tile of a lower level where one is not saved.
		[TILES_URL, { body: JSON.stringify({ ...tileJson, sparse: true }) }],
		...tiles,
		[/^https:\/\/tiles\.openfreemap\.org\/planet\/.+\.pbf$/, { status: 404 }]
	];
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
