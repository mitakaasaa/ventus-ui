import type { Map as GlobeMap } from 'maplibre-gl';
import type { Flywheel } from '../globe/flywheel';
import type { Station } from '../network/types';
import { onScreen, StationFinder, type ScreenPoint, type StationPlace } from './pointing';

/** How far from its middle a point can be hit, in pixels. */
const REACH = { mouse: 10, finger: 22 };
/** How long the mouse stays on a station until that one is shown, in milliseconds. */
const REST = 50;
/** How long a station is still shown after the mouse has left it, in milliseconds. */
const LEAVE = 150;
/**
 * A window in which the station opens over the globe: the opposite of `sm` in the classes. There it
 * would cover the mouse that points at it, so only a click or a tap opens one.
 */
const NARROW = '(width < 40rem)';

interface Press {
	readonly by: keyof typeof REACH;
	/** Whether the globe moved until then. */
	readonly hasStopped: boolean;
	isOver: boolean;
}

interface Leaving {
	readonly timer: ReturnType<typeof setTimeout>;
	isOver: boolean;
	next?: StationPlace;
}

/**
 * The station that is shown: the one on which the mouse rests, or the one that was fixed by a click or
 * a tap. A fixed one stays, whatever the mouse points at and however the globe moves.
 */
export class StationChooser {
	readonly #map: GlobeMap;
	readonly #flywheel: Pick<Flywheel, 'turned'>;
	readonly #finder: StationFinder;
	readonly #listening = new AbortController();
	readonly #subscriptions: { unsubscribe(): void }[];
	#chosen = $state.raw<StationPlace>();
	#isFixed = $state(false);

	#moving: boolean;
	/** Where the mouse is on the globe. Nothing while it is elsewhere. */
	#mouse: ScreenPoint | undefined;
	/** Since when, by the clock of `performance.now()`. */
	#mouseSince = 0;
	/** Whether the mouse moved with a button held. */
	#held = false;
	/** The station under the mouse, and whether it has been the same for long enough. */
	#under: StationPlace | undefined;
	#hasRested = false;
	#frame = 0;
	#timer: ReturnType<typeof setTimeout> | undefined;
	/**
	 * Since the mouse has left the shown station: whether the time is over, and the station on which the
	 * mouse had just arrived at that moment. That one may still replace the shown one without a gap.
	 */
	#left: Leaving | undefined;
	/** What was under the mouse when the panel was emptied. It stays closed until the mouse has left it. */
	#closed: StationPlace | undefined;

	/** The last press on the globe, unless it has turned the globe or was no single one. */
	#press: Press | undefined;
	/** How often the globe was pressed. */
	#presses = 0;
	/** The fixed station that a click on a free place has removed, and which press that was. */
	#removed: { readonly place: StationPlace; readonly press: number } | undefined;

	constructor(map: GlobeMap, flywheel: Pick<Flywheel, 'turned'>, stations: readonly Station[]) {
		this.#map = map;
		this.#flywheel = flywheel;
		this.#finder = new StationFinder(map, stations);
		this.#moving = map.isMoving();

		const globe = map.getCanvasContainer();
		const { signal } = this.#listening;
		globe.addEventListener('pointermove', (event) => this.#mouseMoved(event), { signal });
		globe.addEventListener('pointerleave', (event) => this.#mouseLeft(event), { signal });
		globe.addEventListener('pointerdown', (event) => this.#pressed(event), { signal });
		globe.addEventListener('pointerup', () => this.#released(), { signal });
		globe.addEventListener('click', (event) => this.#clicked(event), { signal });
		window.addEventListener('keydown', (event) => this.#keyPressed(event), { signal });
		this.#subscriptions = [
			map.on('movestart', () => {
				this.#moving = true;
				this.#stopResting();
				// A zoom can leave the station under the mouse.
				if (!map.isZooming()) this.#emptyUnlessFixed();
			}),
			map.on('move', () => {
				this.#finder.moved();
				this.#lookInNextFrame();
			}),
			// Every turn by the flywheel: by a hand, by a key and after a push.
			map.on('drag', () => {
				// While a hand holds the globe, nothing else turns it.
				if (!this.#press?.isOver) this.#press = undefined;
				this.#emptyUnlessFixed();
			}),
			map.on('zoomstart', ({ originalEvent }) => this.#zoomStarted(originalEvent)),
			// One movement can end while another one goes on.
			map.on('moveend', () => (this.#moving = map.isMoving()))
		];
	}

	get chosen(): StationPlace | undefined {
		return this.#chosen;
	}

	/** Whether the chosen station stays when the mouse leaves it. */
	get isFixed(): boolean {
		return this.#isFixed;
	}

	close(): void {
		if (!this.#chosen) return;
		this.#closed = this.#mouse && this.#finder.nearest(this.#mouse, REACH.mouse);
		this.#show(undefined);
	}

	/** Ends all listening. */
	stop(): void {
		this.#listening.abort();
		for (const subscription of this.#subscriptions) subscription.unsubscribe();
		this.#stopResting();
		this.#stopLeaving();
	}

	#show(place: StationPlace | undefined, isFixed = false): void {
		this.#stopLeaving();
		this.#chosen = place;
		this.#isFixed = isFixed;
	}

	#fix(place: StationPlace): void {
		this.#stopResting();
		this.#show(place, true);
	}

	#emptyUnlessFixed(): void {
		if (!this.#isFixed) this.#show(undefined);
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
		this.#held = event.buttons !== 0;
		this.#lookInNextFrame();
	}

	#mouseLeft({ pointerType }: PointerEvent): void {
		if (pointerType !== 'mouse') return;
		this.#mouse = undefined;
		this.#closed = undefined;
		this.#stopResting();
		if (this.#chosen) this.#lookInNextFrame();
	}

	/** Until the mouse moves again, it rests on nothing. */
	#stopResting(): void {
		cancelAnimationFrame(this.#frame);
		this.#frame = 0;
		clearTimeout(this.#timer);
		this.#under = undefined;
	}

	#stopLeaving(): void {
		clearTimeout(this.#left?.timer);
		this.#left = undefined;
	}

	#lookInNextFrame(): void {
		// While the globe moves, the mouse can only leave a station.
		if (this.#isFixed || (this.#moving && !this.#chosen)) return;
		this.#frame ||= requestAnimationFrame(() => {
			this.#frame = 0;
			this.#look();
		});
	}

	#look(): void {
		const under = this.#underMouse();
		if (under !== this.#closed) this.#closed = undefined;
		if (under !== this.#under) {
			this.#under = under;
			this.#hasRested = false;
			clearTimeout(this.#timer);
			if (under && under !== this.#chosen) this.#startResting();
		}
		if (under && under === this.#chosen) this.#stopLeaving();
		else if (under && this.#hasRested && under !== this.#closed) this.#show(under);
		else if (this.#chosen) this.#leave(under);
	}

	#underMouse(): StationPlace | undefined {
		const mouse = this.#mouse;
		if (!mouse || matchMedia(NARROW).matches) return undefined;
		if (!this.#moving && !this.#held) return this.#finder.nearest(mouse, REACH.mouse);
		// A moving globe or a held button brings no new station, and a search in each frame is slow.
		const shown = this.#chosen && onScreen(this.#map, this.#chosen);
		const isOnIt = shown && Math.hypot(shown.x - mouse.x, shown.y - mouse.y) <= REACH.mouse;
		return isOnIt ? this.#chosen : undefined;
	}

	#startResting(): void {
		// The first search after a movement of the globe takes a part of the time.
		const rest = REST - (performance.now() - this.#mouseSince);
		this.#timer = setTimeout(() => {
			this.#hasRested = true;
			// Looks once more, because the mouse may have left since the last frame.
			this.#lookInNextFrame();
		}, rest);
	}

	/** Empties the panel some time after the mouse has left the shown station for this one or for none. */
	#leave(under: StationPlace | undefined): void {
		if (!this.#left) {
			const timer = setTimeout(() => {
				left.isOver = true;
				this.#lookInNextFrame();
			}, LEAVE);
			const left: Leaving = { timer, isOver: false };
			this.#left = left;
		}
		if (!this.#left.isOver) return;
		this.#left.next ??= under;
		if (!under || under !== this.#left.next) this.#show(undefined);
	}

	#keyPressed({ key }: KeyboardEvent): void {
		if (key === 'Escape') this.close();
	}

	#pressed({ pointerType, isPrimary }: PointerEvent): void {
		this.#presses++;
		const by = pointerType === 'mouse' ? 'mouse' : 'finger';
		// A finger on a moving globe only stops it.
		const counts = by === 'mouse' || (isPrimary && !this.#moving);
		this.#press = counts ? { by, hasStopped: this.#moving, isOver: false } : undefined;
	}

	/** Comes before the flywheel hears of it. It alone decides from when on a press is a turn. */
	#released(): void {
		if (this.#flywheel.turned) this.#press = undefined;
		else if (this.#press) this.#press.isOver = true;
	}

	#clicked(event: MouseEvent): void {
		const press = this.#press;
		this.#press = undefined;
		if (!press) return;
		const place = this.#finder.nearest(this.#onMap(event), REACH[press.by]);
		if (place) {
			this.#fix(place);
			return;
		}
		// Whoever stops the globe beside a station does not want to lose the one that is fixed.
		if (press.hasStopped) return;
		if (this.#chosen && this.#isFixed) {
			this.#removed = { place: this.#chosen, press: this.#presses };
		}
		this.#show(undefined);
	}

	/**
	 * A double click or tap on a free place is a zoom, and that keeps the fixed station. One of its two
	 * presses has removed it then. What an earlier press has removed stays away.
	 */
	#zoomStarted(cause: Event | undefined): void {
		if (cause?.type !== 'dblclick' && cause?.type !== 'touchend') return;
		const removed = this.#removed;
		this.#removed = undefined;
		if (removed && !this.#isFixed && this.#presses - removed.press <= 1) this.#fix(removed.place);
	}
}
