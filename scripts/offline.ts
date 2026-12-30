// Starts the development server with the fake backend and the saved map tiles of the browser tests, so
// that nothing asks the live services. Arguments go on to Vite.
import { fileURLToPath } from 'node:url';
import { savedNetwork, startFakeBackend } from '../tests/browser/fake-backend.ts';
import { serveSavedTiles } from '../tests/browser/tiles.ts';

const VITE = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url));

/** How long Vite may take to close, in milliseconds. */
const PATIENCE = 3_000;

// The two servers of this process end with it.
const backend = startFakeBackend(await savedNetwork());
const tiles = await serveSavedTiles();
console.log(`Offline: saved stations from ${backend.url}, saved map tiles from ${tiles.url}`);

const vite = Bun.spawn(
	[
		// Vite must not outlive this process, even if that is killed.
		...[process.execPath, '--bun', '--no-orphans', VITE, 'dev'],
		...['--host', '127.0.0.1'],
		// Its lock would allow only one copy in a worktree.
		'--bypass-lock',
		// Otherwise the line above would scroll away.
		...['--clearScreen', 'false'],
		// Of an option given twice Vite takes the last.
		...process.argv.slice(2)
	],
	{
		cwd: fileURLToPath(new URL('..', import.meta.url)),
		env: {
			...process.env,
			VENTUS_METEO_URL: backend.url,
			PUBLIC_TILES_URL: tiles.url,
			// A proxy of the environment cannot reach the servers of this computer.
			NO_PROXY: '127.0.0.1',
			no_proxy: '127.0.0.1'
		},
		stdio: ['inherit', 'inherit', 'inherit']
	}
);

let stopped = false;
function stop(): void {
	stopped = true;
	vite.kill();
	setTimeout(() => vite.kill('SIGKILL'), PATIENCE);
}
process.on('SIGINT', stop).on('SIGTERM', stop).on('SIGHUP', stop);

const code = await vite.exited;
process.exit(stopped ? 0 : code);
