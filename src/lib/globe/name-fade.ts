import type { Map as GlobeMap } from 'maplibre-gl';
import type { Flywheel } from './flywheel';
import { LABEL_LAYERS, TILES } from './style';

/** How long names take to disappear or to appear, in milliseconds. */
const FADE = 300;
/** A globe that will rest within this time is slow enough for names, in milliseconds. */
const SOON = 1000;
/** About one frame, in milliseconds. */
const FRAME = 16;

/** What the globe does, as far as it matters for the names. */
export type Turning = Pick<Flywheel, 'held' | 'turned' | 'driven' | 'restsIn'>;

/**
 * Lets the map look for room for names only while they are seen.
 *
 * MapLibre 6.23 does not draw names with an opacity of 0, but still places all of them in every frame,
 * see `_updatePlacement` in its `style.ts`. Hiding their layers would end that, but at each change it
 * calculates all tiles anew, and the names would come back late. So this leaves out the step. Only a tile
 * with names that are new goes through it once, because MapLibre cannot draw with one that never did. The
 * first frame in which names are seen again places them in full, because `fadeDuration` is 0.
 */
function placeOnlySeenNames({ style }: GlobeMap, areSeen: () => boolean): void {
	const place = style._updatePlacement;
	/** The names of tiles that were placed while they were away. */
	const placed = new WeakSet<object>();
	const hasNewNames = (): boolean => {
		const tiles = style.tileManagers[TILES];
		let isNew = false;
		for (const id of tiles?.getRenderableIds(true) ?? []) {
			for (const layer of LABEL_LAYERS.map((name) => style.getLayer(name))) {
				const names = layer && tiles?.getTileByID(id)?.getBucket(layer);
				if (!names || placed.has(names)) continue;
				placed.add(names);
				isNew = true;
			}
		}
		return isNew;
	};
	// The answer says whether the names need another frame.
	style._updatePlacement = (...given) =>
		areSeen() || hasNewNames() ? place.apply(style, given) : false;
}

interface NameFadeOptions {
	/** Whether names must disappear and appear without fading. */
	readonly reducedMotion: () => boolean;
}

/**
 * Hides the names while the globe turns quickly, by one opacity for all of them. Where they are, and
 * which of them are behind the globe, is still up to the map. To be started when the style is loaded.
 */
export class NameFade {
	readonly #map: GlobeMap;
	readonly #turning: Turning;
	readonly #options: NameFadeOptions;
	readonly #subscriptions: { unsubscribe(): void }[];
	#opacity = 1;
	/** Where the opacity runs to. */
	#goal: 0 | 1 = 1;
	/** Until when the opacity is calculated. */
	#at = -Infinity;
	#frame: number | undefined;
	#stopped = false;

	constructor(map: GlobeMap, turning: Turning, options: NameFadeOptions) {
		this.#map = map;
		this.#turning = turning;
		this.#options = options;
		this.#subscriptions = [
			// Comes before the map is drawn, so the first step is already in the same frame.
			map.on('move', () => {
				if (this.#nextGoal() !== this.#goal) this.#step();
			}),
			// The globe can also come to rest without another movement.
			map.on('render', () => {
				if (this.#nextGoal() !== this.#goal) this.#askForFrame();
			})
		];
		placeOnlySeenNames(map, () => this.#opacity > 0);
	}

	/**
	 * To be called when a hand lets go of the globe. If the hand had only stopped it, nothing else would
	 * draw a frame in which the names could begin to come back.
	 */
	letGo(): void {
		if (this.#goal === 0) this.#askForFrame();
	}

	stop(): void {
		this.#stopped = true;
		for (const subscription of this.#subscriptions) subscription.unsubscribe();
		if (this.#frame !== undefined) this.#map._cancelRenderFrame(this.#frame);
		this.#frame = undefined;
	}

	#nextGoal(): 0 | 1 {
		const { held, turned, driven, restsIn } = this.#turning;
		if (turned) return 0;
		// Whoever presses the globe without moving it changes nothing: neither hides names nor brings
		// back those that were on their way out.
		if (held) return this.#goal;
		return driven || restsIn > SOON ? 0 : 1;
	}

	/** MapLibre calls this at the beginning of the next frame, before it looks at the style. */
	#askForFrame(): void {
		if (this.#stopped) return;
		this.#frame ??= this.#map._requestRenderFrame(() => {
			this.#frame = undefined;
			this.#step();
		});
	}

	/** Brings the opacity to where it belongs in this frame. */
	#step(): void {
		const now = Number(document.timeline.currentTime ?? performance.now());
		const isResting = this.#opacity === this.#goal;
		this.#goal = this.#nextGoal();
		// A fade that begins has its first step in this frame. One that turns back goes on from where it is.
		const ms = isResting ? FRAME : Math.max(0, now - this.#at);
		this.#at = now;
		const way = this.#options.reducedMotion() ? 1 : ms / FADE;
		const opacity = this.#goal === 1 ? this.#opacity + way : this.#opacity - way;
		this.#show(Math.min(Math.max(opacity, 0), 1));
		if (this.#opacity !== this.#goal) this.#askForFrame();
	}

	#show(opacity: number): void {
		if (opacity === this.#opacity) return;
		this.#opacity = opacity;
		for (const layer of LABEL_LAYERS) this.#map.setPaintProperty(layer, 'text-opacity', opacity);
	}
}
