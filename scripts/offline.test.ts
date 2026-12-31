import { readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, onTestFinished, test } from 'vitest';
import { startOffline, type Offline } from '../tests/browser/offline.ts';
import { savedTiles, serveSavedTiles } from '../tests/browser/tiles.ts';

const TILES = fileURLToPath(new URL('../tests/fixtures/tiles/', import.meta.url));

/** How many stations the site has. In development it reads them only after the first request. */
async function countStations({ url }: Offline): Promise<number> {
	const answer = await fetch(`${url}/api/network`);
	const network = (await answer.json()) as { stations?: unknown[] };
	return network.stations?.length ?? 0;
}

/** The servers of a copy: the site, the fake backend and the tiles. */
const serversOf = ({ output }: Offline) => [
	...new Set(output.match(/http:\/\/127\.0\.0\.1:\d+/g) ?? [])
];

async function isOpen(url: string): Promise<boolean> {
	return fetch(url).then(
		() => true,
		() => false
	);
}

test('two copies run at once with the saved network, and each ends without a trace', async () => {
	const [one, two] = await Promise.all([startOffline(), startOffline('--port', '6173')]);

	// The environment names other servers. A port that is taken is counted up by Vite.
	expect(Number(new URL(two.url).port)).toBeGreaterThanOrEqual(6173);
	for (const copy of [one, two]) {
		await expect.poll(() => countStations(copy), { timeout: 20_000 }).toBe(18_720);
		expect(copy.escaped).toEqual([]);
		expect(serversOf(copy)).toHaveLength(3);
	}
	expect(new Set([one, two].flatMap(serversOf)).size).toBe(6);
	expect((await one.processes()).length).toBeGreaterThan(0);

	await one.end('SIGTERM');
	await expect.poll(() => one.processes(), { timeout: 10_000 }).toEqual([]);
	expect(await Promise.all(serversOf(one).map(isOpen))).toEqual([false, false, false]);
	expect(await countStations(two)).toBe(18_720);

	await two.end('Ctrl+C');
	await expect.poll(() => two.processes(), { timeout: 10_000 }).toEqual([]);
	expect(await Promise.all(serversOf(two).map(isOpen))).toEqual([false, false, false]);
}, 60_000);

test('the tile server gives each saved tile at its own address, and 404 for others', async () => {
	const server = await serveSavedTiles();
	onTestFinished(() => server.stop());
	const saved = async (file: string) => Bun.gunzipSync(await Bun.file(TILES + file).bytes());

	const planet = await fetch(server.url);
	const { tiles, sparse } = (await planet.json()) as { tiles: string[]; sparse: boolean };
	const get = (tile: string) => fetch(String(tiles[0]).replace('{z}/{x}/{y}', tile));
	const [far, near, missing] = await Promise.all([get('1/0/1'), get('10/535/361'), get('5/1/1')]);

	expect(tiles).toEqual([`${new URL(server.url).origin}/{z}/{x}/{y}.pbf`]);
	expect(sparse).toBe(true);
	expect(await far.bytes()).toEqual(await saved('1-0-1.pbf.gz'));
	expect(await near.bytes()).toEqual(await saved('near/10-535-361.pbf.gz'));
	expect(missing.status).toBe(404);
	for (const answer of [planet, far, near, missing]) {
		expect(answer.headers.get('access-control-allow-origin')).toBe('*');
	}
});

test('the saved tiles from nearby are only among the answers if a test asks for them', async () => {
	const count = async (options?: { near: boolean }) =>
		(await savedTiles(options)).filter(
			([, answer]) => typeof answer === 'object' && 'body' in answer
		).length;

	// With the TileJSON.
	expect(await count()).toBe(7);
	expect(await count({ near: true })).toBe(7 + 31);
});

test('the tiles from nearby are small enough and all described', async () => {
	const files = await readdir(`${TILES}near`);
	const sizes = await Promise.all(
		files.map(async (file) => (await stat(`${TILES}near/${file}`)).size)
	);
	const readme = await Bun.file(`${TILES}README.md`).text();

	expect(files).toHaveLength(31);
	expect(sizes.reduce((sum, size) => sum + size)).toBeLessThanOrEqual(8_000_000);
	expect(files.filter((file) => !readme.includes(`\`${file}\``))).toEqual([]);
});
