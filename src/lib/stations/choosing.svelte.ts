import type { Map as GlobeMap } from 'maplibre-gl';
import type { Station } from '../network/types';
import { StationFinder, type ScreenPoint, type StationPlace } from './pointing';

/** How far from its middle a point can be hit, in pixels. */
const REACH = { mouse: 10, finger: 22 };
/** How long the mouse stays on a station until that one is chosen, in milliseconds. */
const REST = 100;

/**
 * The station that is shown: the last one on which the mouse has rested, or that was tapped. While
 * the globe moves, from `movestart` to `moveend`, none is chosen and the last one stays.
 */
export class StationChooser {
	readonly #map: GlobeMap;
	readonly #finder: StationFinder;
	readonly #listening = new AbortController();
	readonly #subscriptions: { unsubscribe(): void }[];
	#chosen = $state.raw<StationPlace>();

	#moving: boolean;
	/** Where the mouse is on the globe. Nothing while it is elsewhere. */
	#mouse: ScreenPoint | undefined;
	/** Since when, by the clock of `performance.now()`. */
	#mouseSince = 0;
	/** The station under the mouse, and whether it has been the same for long enough. */
	#under: StationPlace | undefined;
	#hasRested = false;
	/** What was closed under the mouse. It stays closed until the mouse has left it. */
	#closed: StationPlace | undefined;
	/** Whether the finger that was put down last has not turned the globe. */
	#tapping = false;
	#frame = 0;
	#timer: ReturnType<typeof setTimeout> | undefined;

	constructor(map: GlobeMap, stations: readonly Station[]) {
		this.#map = map;
		this.#finder = new StationFinder(map, stations);
		this.#moving = map.isMoving();

		const globe = map.getCanvasContainer();
		const { signal } = this.#listening;
		globe.addEventListener('pointermove', (event) => this.#mouseMoved(event), { signal });
		globe.addEventListener('pointerleave', (event) => this.#mouseLeft(event), { signal });
		globe.addEventListener('pointerdown', (event) => this.#pressed(event), { signal });
		globe.addEventListener('click', (event) => this.#clicked(event), { signal });
		window.addEventListener('keydown', (event) => this.#keyPressed(event), { signal });
		this.#subscriptions = [
			map.on('movestart', () => {
				this.#moving = true;
				this.#stopResting();
			}),
			map.on('move', () => {
				this.#tapping = false;
				this.#finder.moved();
			}),
			// One movement can end while another one goes on.
			map.on('moveend', () => (this.#moving = map.isMoving()))
		];
	}

	get chosen(): StationPlace | undefined {
		return this.#chosen;
	}

	close(): void {
		if (!this.#chosen) return;
		const under = this.#mouse && this.#finder.nearest(this.#mouse, REACH.mouse);
		this.#closed = under === this.#chosen ? under : undefined;
		this.#chosen = undefined;
	}

	/** Ends all listening. */
	stop(): void {
		this.#listening.abort();
		for (const subscription of this.#subscriptions) subscription.unsubscribe();
		this.#stopResting();
	}

	#onMap({ clientX, clientY }: MouseEvent): ScreenPoint {
		const { left, top } = this.#map.getContainer().getBoundingClientRect();
		return { x: clientX - left, y: clientY - top };
	}

	#mouseMoved(event: PointerEvent): void {
		if (event.pointerType !== 'mouse') return;
		const place = this.#onMap(event);
		// Browsers also report a mouse that stands still, for example after its button was released.
		if (place.x === this.#mouse?.x && place.y === this.#mouse.y) return;
		this.#mouse = place;
		this.#mouseSince = performance.now();
		if (this.#moving) return;
		// With a button held it turns the globe.
		if (event.buttons === 0) this.#lookInNextFrame();
		else this.#stopResting();
	}

	#mouseLeft({ pointerType }: PointerEvent): void {
		if (pointerType !== 'mouse') return;
		this.#mouse = undefined;
		this.#closed = undefined;
		this.#stopResting();
	}

	/** Until the mouse moves again, it rests on nothing. */
	#stopResting(): void {
		cancelAnimationFrame(this.#frame);
		this.#frame = 0;
		clearTimeout(this.#timer);
		this.#under = undefined;
	}

	#lookInNextFrame(): void {
		this.#frame ||= requestAnimationFrame(() => {
			this.#frame = 0;
			this.#look();
		});
	}

	#look(): void {
		const under = this.#mouse && this.#finder.nearest(this.#mouse, REACH.mouse);
		if (under !== this.#closed) this.#closed = undefined;
		if (under === this.#under) {
			if (under && this.#hasRested && under !== this.#closed) this.#chosen = under;
			return;
		}
		this.#under = under;
		this.#hasRested = false;
		clearTimeout(this.#timer);
		if (!under) return;
		// The first search after a movement of the globe takes a part of the time.
		const left = REST - (performance.now() - this.#mouseSince);
		this.#timer = setTimeout(() => {
			this.#hasRested = true;
			// Looks once more, because the mouse may have left since the last frame.
			this.#lookInNextFrame();
		}, left);
	}

	#keyPressed({ key }: KeyboardEvent): void {
		if (key === 'Escape') this.close();
	}

	#pressed({ pointerType, isPrimary }: PointerEvent): void {
		// A finger on a moving globe stops it.
		this.#tapping = pointerType !== 'mouse' && isPrimary && !this.#moving;
	}

	#clicked(event: MouseEvent): void {
		if (this.#tapping) this.#chosen = this.#finder.nearest(this.#onMap(event), REACH.finger);
	}
}
