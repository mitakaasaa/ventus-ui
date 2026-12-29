// Stands in for OpenFreeMap: the saved tiles as answers for `site.open(path, { answers })`.
import { readdir } from 'node:fs/promises';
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
