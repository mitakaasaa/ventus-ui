// Starts `bun run offline` for a test, as from a shell whose environment names other servers.
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { onTestFinished } from 'vitest';
import { shellEnvironment } from './environment.ts';
import { processesWith, type RunningProcess } from './processes.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export interface Offline {
	/** The address of the site. */
	readonly url: string;
	/** The address of its TileJSON. */
	readonly tilesUrl: string;
	/** What the command has printed so far. */
	readonly output: string;
	/** What its processes have asked servers other than 127.0.0.1 for. Nothing of it gets out. */
	readonly escaped: readonly string[];
	/** `Ctrl+C` reaches all processes of the terminal, `SIGTERM` only the command itself. */
	end(how: 'Ctrl+C' | 'SIGTERM'): Promise<unknown>;
	/** The processes that belong to it at this moment. */
	processes(): Promise<RunningProcess[]>;
}

export async function startOffline(...args: string[]): Promise<Offline> {
	const escaped: string[] = [];
	// Bun sends every request through it that is not for 127.0.0.1.
	const proxy = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		fetch(request) {
			escaped.push(request.url);
			return new Response(null, { status: 502 });
		}
	});
	onTestFinished(() => proxy.stop(true));

	const mark = crypto.randomUUID();
	const child = Bun.spawn([process.execPath, 'run', 'offline', ...args], {
		cwd: ROOT,
		env: shellEnvironment({
			VENTUS_TEST_RUN: mark,
			VENTUS_METEO_URL: 'https://meteo.example',
			PUBLIC_TILES_URL: 'https://tiles.example/planet',
			HTTP_PROXY: proxy.url.origin,
			HTTPS_PROXY: proxy.url.origin
		}),
		// A process group of its own, like that of a command in a terminal.
		detached: true,
		stdio: ['ignore', 'pipe', 'pipe']
	});
	onTestFinished(async () => {
		for (const { id } of await processesWith(mark)) process.kill(id, 'SIGKILL');
	});

	let output = '';
	const { promise: ready, resolve, reject } = Promise.withResolvers<string>();
	async function read(stream: ReadableStream<Uint8Array>): Promise<void> {
		const decoder = new TextDecoder();
		for await (const chunk of stream) {
			output += stripVTControlCharacters(decoder.decode(chunk, { stream: true }));
			const url = /Local: +(http:\S+?)\/\s/.exec(output)?.[1];
			if (url) resolve(url);
		}
	}
	void Promise.all([read(child.stdout), read(child.stderr)]).then(() =>
		reject(new Error(`the site did not start:\n${output}`))
	);

	const url = await ready;
	return {
		url,
		tilesUrl: /map tiles from (\S+)/.exec(output)?.[1] ?? '',
		get output() {
			return output;
		},
		escaped,
		end(how) {
			if (how === 'Ctrl+C') process.kill(-child.pid, 'SIGINT');
			else child.kill('SIGTERM');
			return child.exited;
		},
		processes: () => processesWith(mark)
	};
}
