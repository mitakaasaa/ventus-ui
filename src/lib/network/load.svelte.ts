import { resolve } from '$app/paths';
import type { Network } from './types';

export type NetworkState =
	| { readonly kind: 'loading' }
	/** Our server has no data yet. It is asked again without anybody doing anything. */
	| { readonly kind: 'waiting' }
	| { readonly kind: 'ready'; readonly network: Network }
	| { readonly kind: 'failed' };

/** For one answer, until all of it is here. */
const TIMEOUT_MS = 30_000;
/** For a 503 that does not say in seconds when to ask again. */
const USUAL_WAIT_S = 5;

/** Loads all stations with their measurements from our server, once. */
export class NetworkLoader {
	#state = $state.raw<NetworkState>({ kind: 'loading' });
	#attempt = new AbortController();

	get state(): NetworkState {
		return this.#state;
	}

	/** Loads from the beginning. A loading that is under way is given up. */
	start(): void {
		this.stop();
		this.#attempt = new AbortController();
		this.#state = { kind: 'loading' };
		void this.#load(this.#attempt.signal);
	}

	/** Gives up a loading that is under way. */
	stop(): void {
		this.#attempt.abort();
	}

	/** Never rejects. Changes nothing any more as soon as `stopped` aborts. */
	async #load(stopped: AbortSignal): Promise<void> {
		try {
			for (;;) {
				const response = await fetch(resolve('/api/network'), {
					signal: AbortSignal.any([stopped, AbortSignal.timeout(TIMEOUT_MS)])
				});
				stopped.throwIfAborted();
				if (response.status !== 503) {
					const network = await readNetwork(response);
					stopped.throwIfAborted();
					this.#state = { kind: 'ready', network };
					return;
				}
				this.#state = { kind: 'waiting' };
				await pause(secondsToWait(response), stopped);
			}
		} catch (error) {
			if (stopped.aborted) return;
			console.error(error);
			this.#state = { kind: 'failed' };
		}
	}
}

async function readNetwork(response: Response): Promise<Network> {
	if (!response.ok) throw new Error(`/api/network answered with status ${response.status}`);
	const network: unknown = await response.json();
	if (!isNetwork(network)) throw new Error('/api/network answered with something else');
	return network;
}

/** Only the outer form: our server has checked every station. */
function isNetwork(value: unknown): value is Network {
	if (typeof value !== 'object' || value === null) return false;
	const { read_at, sources, stations } = value as Partial<Record<keyof Network, unknown>>;
	return (
		typeof read_at === 'string' &&
		!Number.isNaN(Date.parse(read_at)) &&
		typeof sources === 'object' &&
		sources !== null &&
		Array.isArray(stations)
	);
}

function secondsToWait(response: Response): number {
	const header = response.headers.get('retry-after') ?? '';
	return /^\d{1,4}$/.test(header) ? Number(header) : USUAL_WAIT_S;
}

/** Rejects as soon as `stopped` aborts. */
function pause(seconds: number, stopped: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		const stop = () => {
			clearTimeout(timer);
			reject(stopped.reason);
		};
		const timer = setTimeout(() => {
			stopped.removeEventListener('abort', stop);
			resolve();
		}, seconds * 1000);
		stopped.addEventListener('abort', stop);
	});
}
