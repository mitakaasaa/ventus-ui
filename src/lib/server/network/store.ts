import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { gzip as gzipCallback } from 'node:zlib';
import { readNetwork as readFromBackend, type ReadNetworkOptions } from './read-network';

const gzip = promisify(gzipCallback);

/** From the start of one pass to the start of the next. */
const INTERVAL_MS = 2 * 60_000;

/** The network of one complete pass, ready to be sent. */
export type NetworkAnswer = {
	/** Weak, because both forms of the body have the same one. */
	readonly etag: string;
	readonly json: Uint8Array<ArrayBuffer>;
	readonly gzip: Uint8Array<ArrayBuffer>;
};

export type NetworkLoopOptions = Pick<ReadNetworkOptions, 'baseUrl' | 'fetch'> & {
	readNetwork?: typeof readFromBackend;
	/** Milliseconds from any fixed moment. Never goes back, unlike the time of day. */
	now?: () => number;
	/** Resolves after `ms` or as soon as `signal` aborts. Never rejects. */
	wait?: (ms: number, signal: AbortSignal) => Promise<void>;
};

type NetworkLoop = { readonly answer: NetworkAnswer | undefined; stop(): void };

/**
 * The loop of this process. Not a variable of the module: the development server loads the module
 * again after a change, and the loop with its network has to outlive that.
 */
const LOOP = Symbol.for('ventus-ui.network-loop');
const shared = globalThis as { [LOOP]?: NetworkLoop };

/** Sent by adapter-node after the last connection. A running loop would keep the process alive. */
const SHUTDOWN = 'sveltekit:shutdown';

/** The last complete network, or undefined before the first complete pass. */
export function networkAnswer(): NetworkAnswer | undefined {
	return shared[LOOP]?.answer;
}

/**
 * Reads the network now and then every 2 minutes, until `stopNetworkLoop` or the end of the
 * server. Does nothing if the loop already runs: changes to this file need a restart of the
 * development server.
 */
export function startNetworkLoop(options: NetworkLoopOptions): void {
	if (shared[LOOP]) return;
	shared[LOOP] = createLoop(options);
	process.once(SHUTDOWN, stopNetworkLoop);
}

/** Ends the loop and a pass that is under way, and forgets the network. */
export function stopNetworkLoop(): void {
	shared[LOOP]?.stop();
	delete shared[LOOP];
	process.off(SHUTDOWN, stopNetworkLoop);
}

function createLoop({
	baseUrl,
	fetch = (url, init) => globalThis.fetch(url, init),
	readNetwork = readFromBackend,
	now = () => performance.now(),
	wait = waitFor
}: NetworkLoopOptions): NetworkLoop {
	const stopped = new AbortController();
	let answer: NetworkAnswer | undefined;

	async function pass(startedAt: number): Promise<void> {
		let requests = 0;
		const seconds = () => `${((now() - startedAt) / 1000).toFixed(1)} s`;
		try {
			const { network, skippedStations, skippedMeasurements, droppedFields } = await readNetwork({
				baseUrl,
				signal: stopped.signal,
				fetch: (url, init) => {
					requests++;
					return fetch(url, init);
				}
			});
			const json = new TextEncoder().encode(JSON.stringify(network));
			const packed = new Uint8Array(await gzip(json, { level: 9 }));
			if (stopped.signal.aborted) return;
			answer = { etag: `W/"${network.read_at}"`, json, gzip: packed };
			console.log(
				`network: read in ${seconds()}, ${requests} requests, ${network.stations.length} stations, ` +
					`${skippedStations} stations skipped, ${skippedMeasurements} measurements skipped, ` +
					`${droppedFields} fields dropped, ${packed.length} bytes compressed`
			);
		} catch (error) {
			if (stopped.signal.aborted) return;
			const reason = error instanceof Error ? error.message : String(error);
			console.error(`network: pass failed after ${seconds()}, ${requests} requests: ${reason}`);
		}
	}

	async function run(): Promise<void> {
		while (!stopped.signal.aborted) {
			const startedAt = now();
			await pass(startedAt);
			await wait(Math.max(0, startedAt + INTERVAL_MS - now()), stopped.signal);
		}
	}

	void run();
	return {
		get answer() {
			return answer;
		},
		stop: () => stopped.abort()
	};
}

async function waitFor(ms: number, signal: AbortSignal): Promise<void> {
	// Rejects only when it is aborted.
	await sleep(ms, undefined, { signal }).catch(() => {});
}
