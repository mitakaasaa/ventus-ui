import type { ErrorEvent, Map as GlobeMap, MapSourceDataEvent } from 'maplibre-gl';
import { renewTiles, TILES, TILES_MAX_ZOOM } from './style';

/** In milliseconds. Only time in which the tab is visible counts. */
export interface TileWaits {
	/** After this time without an answer the map counts as missing. */
	readonly answer: number;
	/** The time between two attempts to get a missing map. */
	readonly retry: number;
}

const WAITS: TileWaits = { answer: 10_000, retry: 60_000 };

/** What MapLibre adds to an error of a source. */
interface SourceError extends ErrorEvent {
	readonly sourceId?: string;
	/** Not given if the TileJSON failed. */
	readonly tile?: object;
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

interface TileJson {
	readonly tiles: string[];
	readonly minzoom?: number;
	readonly scheme?: string;
}

function isTileJson(value: unknown): value is TileJson {
	if (typeof value !== 'object' || value === null || !('tiles' in value)) return false;
	const { tiles } = value;
	return Array.isArray(tiles) && tiles.length > 0 && tiles.every((t) => typeof t === 'string');
}

/** The start of a layer in a vector tile: field 3, with its length in front. */
const LAYER_TAG = (3 << 3) | 2;

/**
 * Whether these bytes are a vector tile with all its layers. Over HTTP/1.1 Firefox also reports an
 * answer as complete whose connection broke off in the middle.
 */
export function isWholeTile(bytes: Uint8Array): boolean {
	let at = 0;
	/** The next number of the protobuf format, or `NaN` if the bytes end before it does. */
	function readNumber(): number {
		let value = 0;
		for (let factor = 1; ; factor *= 128) {
			const byte = bytes[at++];
			if (byte === undefined) return NaN;
			value += (byte % 128) * factor;
			if (byte < 128) return value;
		}
	}
	while (at < bytes.length) {
		if (readNumber() !== LAYER_TAG) return false;
		// Not `at += readNumber()`, which would add to the place before the number.
		const length = readNumber();
		at += length;
	}
	return at > 0 && at === bytes.length;
}

/**
 * Reads an answer to its end. Fails if no more bytes come for `answerWait`; a slow connection may
 * take as long as it needs.
 *
 * Not from the cache: a saved answer says nothing about the server, and Firefox would hold the
 * request back as long as the map waits for the same address. The new answer is saved for the map.
 */
async function load(address: string, answerWait: number, signal: AbortSignal): Promise<Uint8Array> {
	const silence = new AbortController();
	const giveUp = () => silence.abort(new Error(`${address}: no answer`));
	let timer = setTimeout(giveUp, answerWait);
	try {
		const answer = await fetch(address, {
			cache: 'reload',
			signal: AbortSignal.any([signal, silence.signal])
		});
		if (!answer.ok || !answer.body) throw new Error(`${address}: status ${answer.status}`);
		const reader = answer.body.getReader();
		const chunks: Uint8Array<ArrayBuffer>[] = [];
		for (;;) {
			clearTimeout(timer);
			timer = setTimeout(giveUp, answerWait);
			const { done, value } = await reader.read();
			if (done) return new Uint8Array(await new Blob(chunks).arrayBuffer());
			chunks.push(value);
		}
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Whether the server has the TileJSON and at least one of the tiles in view. Asks without the map,
 * which would draw frames even if the answer is an error.
 */
async function deliversTiles(
	map: GlobeMap,
	url: string,
	answerWait: number,
	signal: AbortSignal
): Promise<boolean> {
	const enough = new AbortController();
	const get = (address: string) =>
		load(address, answerWait, AbortSignal.any([signal, enough.signal]));
	async function getTile(address: string): Promise<void> {
		if (!isWholeTile(await get(address))) throw new Error(`${address}: not a whole tile`);
	}

	try {
		const tileJson: unknown = JSON.parse(new TextDecoder().decode(await get(url)));
		if (!isTileJson(tileJson)) return false;
		const { tiles, minzoom, scheme } = tileJson;
		const inView = map.coveringTiles({ tileSize: 512, minzoom, maxzoom: TILES_MAX_ZOOM });
		await Promise.any(
			inView.map(({ canonical }) => getTile(canonical.url(tiles, map.getPixelRatio(), scheme)))
		);
		return true;
	} catch {
		return false;
	} finally {
		enough.abort();
	}
}

/**
 * Watches whether the first tiles arrive. `onchange(true)` says that the map is missing; then the
 * server is asked again and again, and the map only loads its tiles anew when they can be had.
 * `onchange(false)` says that tiles came after all. A tile that fails after the first one has
 * arrived changes nothing.
 *
 * MapLibre never asks again for a tile in view that has failed or gets no answer. So once the server
 * works, tiles left over from before have to be loaded anew, or they would stay empty.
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
	/** `leftovers`: tiles arrive again, but some from before are still without an answer. */
	let phase: 'first' | 'missing' | 'leftovers' = 'first';
	/** The tiles on their way; in the phase `leftovers` only those from before it. */
	const waiting = new Set<object>();
	/** Whether tiles have failed since they were last loaded anew. */
	let failed = false;
	/** Prevents that a tile that fails every time makes the others load again and again. */
	let renewed = false;
	let attempt = new AbortController();
	let cancelTimer = afterVisibleTime(answerWait, reportMissing);

	function reportMissing(): void {
		if (phase === 'missing') return;
		phase = 'missing';
		attempt = new AbortController();
		cancelTimer();
		cancelTimer = afterVisibleTime(retryWait, tryAgain);
		onchange(true);
	}

	/**
	 * Over an HTTP/1.1 tile server, if tiles hang and the globe is moved, the map's hanging requests
	 * hold all connections of the browser and the map comes back only after a reload. A tile server
	 * with HTTP/2 does not have this. Accepted by the product owner on 2026-12-29.
	 */
	async function tryAgain(): Promise<void> {
		renewed = false;
		const { signal } = attempt;
		const delivers = await deliversTiles(map, url, answerWait, signal);
		if (signal.aborted) return;
		// The person may have moved the globe meanwhile, and the arrival of a tile have done it.
		if (delivers && !renewed) renew();
		cancelTimer = afterVisibleTime(retryWait, tryAgain);
	}

	function renew(): void {
		renewed = true;
		failed = false;
		renewTiles(map);
		waiting.clear();
	}

	function noteArrival(): void {
		if (phase === 'leftovers') {
			if (waiting.size === 0) end();
			return;
		}
		if (phase === 'missing') {
			if (failed && !renewed) {
				// The outlines stay until the first of the new tiles is there.
				renew();
				return;
			}
			attempt.abort();
			cancelTimer();
			onchange(false);
			if (waiting.size > 0 && !renewed) {
				// Perhaps they are only slow.
				phase = 'leftovers';
				cancelTimer = afterVisibleTime(answerWait, () => {
					reportMissing();
					renew();
				});
				return;
			}
		}
		end();
	}

	function noteFailure(ofAll: boolean): void {
		failed = true;
		if (!ofAll || phase === 'leftovers') return;
		renewed = false;
		reportMissing();
	}

	function noteRequest({ sourceId, tile }: MapSourceDataEvent): void {
		if (sourceId === TILES && tile && phase !== 'leftovers') waiting.add(tile);
	}

	function noteAbort({ tile }: MapSourceDataEvent): void {
		if (!tile) return;
		waiting.delete(tile);
		if (phase === 'leftovers' && waiting.size === 0) end();
	}

	function noteTile({ sourceId, tile }: MapSourceDataEvent): void {
		if (sourceId !== TILES || !tile) return;
		// A tile that the server does not have (404) also counts as loaded, but has no features.
		if (tile.latestFeatureIndex) {
			waiting.delete(tile);
			noteArrival();
		} else noteMissingTile(tile);
	}

	function noteError({ sourceId, tile }: SourceError): void {
		if (sourceId !== TILES) return;
		if (tile) noteMissingTile(tile);
		else noteFailure(true);
	}

	function noteMissingTile(tile: object): void {
		// A leftover that fails is still to be loaded anew.
		if (phase !== 'leftovers') waiting.delete(tile);
		// One failed tile says nothing while others are on their way.
		noteFailure(map.isSourceLoaded(TILES));
	}

	function end(): void {
		attempt.abort();
		cancelTimer();
		map.off('sourcedataloading', noteRequest);
		map.off('sourcedataabort', noteAbort);
		map.off('sourcedata', noteTile);
		map.off('error', noteError);
	}

	map.on('sourcedataloading', noteRequest);
	map.on('sourcedataabort', noteAbort);
	map.on('sourcedata', noteTile);
	map.on('error', noteError);
	return end;
}
