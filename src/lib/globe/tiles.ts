import type {
	ErrorEvent,
	Map as GlobeMap,
	MapSourceDataEvent,
	VectorTileSource
} from 'maplibre-gl';
import { TILES } from './style';

/** In milliseconds. Only time in which the tab is visible counts. */
export interface TileWaits {
	/** After this time without an answer the map counts as missing. */
	readonly answer: number;
	/** The time between two attempts to get a missing map. */
	readonly retry: number;
}

const WAITS: TileWaits = { answer: 10_000, retry: 60_000 };

interface TilePlace {
	readonly x: number;
	readonly y: number;
	readonly z: number;
}

/** What MapLibre adds to an error of a source. */
interface SourceError extends ErrorEvent {
	readonly sourceId?: string;
	/** Not given if the TileJSON failed. */
	readonly tile?: { readonly tileID: { readonly canonical: TilePlace } };
}

/** Like `setTimeout`, but stands still while the tab is hidden. Returns a function that cancels it. */
function afterVisibleTime(delay: number, act: () => void): () => void {
	let left = delay;
	let startedAt = 0;
	let timer: ReturnType<typeof setTimeout> | undefined;

	function follow(): void {
		if (document.hidden) {
			if (timer === undefined) return;
			clearTimeout(timer);
			timer = undefined;
			left -= performance.now() - startedAt;
		} else if (timer === undefined) {
			startedAt = performance.now();
			timer = setTimeout(() => {
				cancel();
				act();
			}, left);
		}
	}
	function cancel(): void {
		clearTimeout(timer);
		document.removeEventListener('visibilitychange', follow);
	}

	document.addEventListener('visibilitychange', follow);
	follow();
	return cancel;
}

/**
 * Watches whether the first tiles arrive. `onchange(true)` says that the map is missing; then its
 * TileJSON is asked for again and again. `onchange(false)` says that tiles came after all. With the
 * first tile the watch ends, so a tile that fails later changes nothing.
 *
 * Call it when the style is loaded. Returns a function that ends the watch.
 */
export function watchTiles(
	map: GlobeMap,
	url: string,
	onchange: (missing: boolean) => void,
	waits: Partial<TileWaits> = {}
): () => void {
	const { answer: answerWait, retry: retryWait } = { ...WAITS, ...waits };
	const ended = new AbortController();
	let missing = false;
	/** The tiles that failed since the last attempt. */
	let failed: TilePlace[] = [];
	let cancelTimer = afterVisibleTime(answerWait, reportMissing);

	function reportMissing(): void {
		if (missing) return;
		missing = true;
		cancelTimer();
		cancelTimer = afterVisibleTime(retryWait, tryAgain);
		onchange(true);
	}

	/** Asks without the map, which would draw frames even if the attempt fails. */
	async function tryAgain(): Promise<void> {
		try {
			const answer = await fetch(url, {
				// A saved answer says nothing about the server.
				cache: 'no-store',
				signal: AbortSignal.any([ended.signal, AbortSignal.timeout(answerWait)])
			});
			await answer.arrayBuffer();
			if (answer.ok) loadAgain();
		} catch {
			// Still missing, as the page already says.
		}
		if (!ended.signal.aborted) cancelTimer = afterVisibleTime(retryWait, tryAgain);
	}

	function loadAgain(): void {
		// After `setUrl` MapLibre 6 waits for ever for tiles that have failed: it takes them for
		// being on their way. These it has to be told by name.
		if (failed.length > 0) map.refreshTiles(TILES, failed);
		else map.getSource<VectorTileSource>(TILES)?.setUrl(url);
		failed = [];
	}

	function noteTile(event: MapSourceDataEvent): void {
		if (event.sourceId !== TILES || !event.tile) return;
		// A tile that the server does not have (404) also counts as loaded, but has no features.
		if (event.tile.latestFeatureIndex) {
			end();
			if (missing) onchange(false);
		} else if (map.isSourceLoaded(TILES)) reportMissing();
	}

	function noteError(event: SourceError): void {
		if (event.sourceId !== TILES) return;
		if (event.tile) failed.push(event.tile.tileID.canonical);
		// One failed tile says nothing while others are on their way.
		if (!event.tile || map.isSourceLoaded(TILES)) reportMissing();
	}

	function end(): void {
		ended.abort();
		cancelTimer();
		map.off('sourcedata', noteTile);
		map.off('error', noteError);
	}

	map.on('sourcedata', noteTile);
	map.on('error', noteError);
	return end;
}
