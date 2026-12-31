// The tiles in tests/fixtures/tiles for the unit tests. The browser tests have tests/browser/tiles.ts.
import { readdirSync, readFileSync } from 'node:fs';

export interface SavedTile {
	readonly z: number;
	readonly x: number;
	readonly y: number;
	readonly bytes: Uint8Array<ArrayBuffer>;
}

const FIXTURES = new URL('./fixtures/tiles/', import.meta.url);

export function savedTiles(): SavedTile[] {
	return ['./', 'near/'].flatMap((folder) =>
		readdirSync(new URL(folder, FIXTURES))
			.filter((file) => file.endsWith('.pbf.gz'))
			.map((file) => {
				const [z = NaN, x = NaN, y = NaN] = file.split(/[-.]/).map(Number);
				return { z, x, y, bytes: Bun.gunzipSync(readFileSync(new URL(folder + file, FIXTURES))) };
			})
	);
}
