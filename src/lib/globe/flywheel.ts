// Turns the globe by mouse, finger and arrow keys, with the inertia of a heavy flywheel. The upper
// half is the physics: plain functions of time. The lower half connects them to the map.
//
// MapLibre merges the gestures of one frame (turning, wheel, pinch) into one movement of the map. The
// flywheel is one more of these gestures, in the place of MapLibre's own dragging.
import type {
	CameraUpdateTransformFunction,
	Map as GlobeMap,
	Handler,
	HandlerResult,
	LngLat,
	Point
} from 'maplibre-gl';
import { furthestLatitude, globeRadius, horizonAngle, levelsBelowEquator } from './view';

/**
 * The numbers that shape how heavy the globe feels. Speeds are those of the middle of the map, in
 * pixels per second. No push glides longer than about `friction` · ln(`fast` / `slow`).
 */
export const FEEL = {
	/** In this time a medium speed falls to about a third, in milliseconds. More: every glide is longer. */
	friction: 1200,
	/** From about this speed on, the globe is braked more, as by the air. More: hard pushes go further. */
	fast: 3000,
	/** Below about this speed the globe comes to rest. More: the end of a glide is shorter and firmer. */
	slow: 15,
	/**
	 * How far the grabbed globe is behind the hand, in milliseconds. More: it is harder to set in
	 * motion, and takes longer to catch up.
	 */
	delay: 120
} as const;

/**
 * How the arrow keys turn the globe. Speeds are those of the middle of the map, in pixels per second.
 * A short press turns it by about 90 pixels in 0.9 seconds. After a long one it rests in 1.2 seconds.
 */
export const KEYS = {
	/** The speed while a key is held. */
	speed: 500,
	/** In this time the globe gets two thirds of the way to that speed, in milliseconds. */
	delay: 250,
	/** As in `FEEL`, but shorter and firmer: the globe must stop where one wants it. */
	friction: 550,
	slow: 60,
	/** A shorter press counts as one of this length, in milliseconds. So all of them turn as far. */
	press: 150,
	/**
	 * As `POLE_BRAKE`, but shorter: a small globe has little way to a pole, and one press should still
	 * be seen there.
	 */
	pole: 200,
	/** The globe does not turn faster than this around its axis, in degrees per second. */
	spin: 180
} as const;

/** A hand that has rested for this long does not push, in milliseconds. */
const STILL = 100;
/** A hand rests, and a press is no turn, as long as it moves by less than this, in pixels. */
const TOLERANCE = 3;
/** A hand that has got nowhere in this time before its last movement does not push, in milliseconds. */
const PUSH = 50;
/** About one frame, in milliseconds. */
const FRAME = 16;
/**
 * How long the globe takes to stop when it is let go by a resting hand, or when a zoom begins, in
 * milliseconds. The zoom of one turn of the wheel takes longer than the second.
 */
const BRAKE = { resting: 80, zooming: 120 };
/**
 * The globe is slowed down before a pole over about this time, in milliseconds. If it is let go too fast
 * and too near for that, it takes the whole way that is left.
 */
const POLE_BRAKE = 600;
/** A glide is calculated in steps of this length, in milliseconds. */
const STEP = 4;
/** Nobody sees the last part of a glide if it is shorter than this, in pixels. */
const UNSEEN = 0.25;

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const degrees = (radians: number) => (radians * 180) / Math.PI;
const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/** A place on the globe, in degrees. */
export interface Place {
	readonly lng: number;
	readonly lat: number;
}

/** How fast the middle of the map moves over the globe, in pixels per second. */
export interface Push {
	readonly east: number;
	readonly north: number;
}

const speedOf = ({ east, north }: Push) => Math.hypot(east, north);

/** What is left of a speed after a time in milliseconds. */
type Friction = (speed: number, ms: number) => number;

/**
 * The friction of the flywheel. The speed `v` falls by `(v + slow) (v + fast) / (fast · friction)`:
 * nearly in proportion to itself, more if it is high, and to zero in the end. So it never makes a
 * step, and even the hardest push ends in a known time.
 */
const frictionOf =
	({ friction, fast, slow }: Record<'friction' | 'fast' | 'slow', number>): Friction =>
	(speed, ms) => {
		const left = ((speed + slow) / (speed + fast)) * Math.exp((-ms * (1 - slow / fast)) / friction);
		return Math.max(0, (fast * left - slow) / (1 - left));
	};

/** After a push by hand. */
export const glideFriction = frictionOf(FEEL);
/** After an arrow key. */
export const keyFriction = frictionOf({ ...FEEL, friction: KEYS.friction, slow: KEYS.slow });

/** Stops the globe evenly within a time in milliseconds. */
export const brake =
	(within: number): Friction =>
	(speed, ms) =>
		speed * Math.max(0, 1 - ms / within);

/** Which part of its way to the hand a globe that follows with this delay still has to go after a time. */
export const stillBehind = (ms: number, delay: number) => (delay > 0 ? Math.exp(-ms / delay) : 0);

/** A movement that goes on by itself. */
export interface Glide {
	/** Until the globe rests, in milliseconds. 0 if the push is too weak to be seen. */
	readonly duration: number;
	/** The middle of the map after a time. The longitude is not cut off at 180 degrees. */
	at(ms: number): Place;
	/** How fast it still moves after a time. */
	pushAt(ms: number): Push;
}

function pushBetween(from: Place, to: Place, ms: number, radius: number): Push {
	const speed = (degrees: number) => (radians(degrees) * radius * 1000) / ms;
	// The short way round, also over 180 degrees.
	const east = ((((to.lng - from.lng) % 360) + 540) % 360) - 180;
	return { east: speed(east) * Math.cos(radians(from.lat)), north: speed(to.lat - from.lat) };
}

/** The size of a globe, and how far it can be turned. */
export interface Size {
	/** In pixels. */
	readonly radius: number;
	/** The last latitude that the middle of the map can reach, in degrees. */
	readonly furthest: number;
}

/**
 * How a globe goes on after a push, with north at the top. It turns like a globe on a stand: around its
 * axis without end, but not over a pole. It is slowed down before the pole instead. Neither the middle
 * of the map nor the globe itself ever gets faster.
 */
export function glide(
	start: Place,
	push: Push,
	{ radius, furthest }: Size,
	friction: Friction
): Glide {
	const pole = Math.sign(push.north);
	/** How far it is to the last latitude, in pixels. */
	const room = (lat: number) => Math.max(0, radians(furthest) - pole * lat) * radius;

	const first = speedOf(push);
	let [lng, lat] = [radians(start.lng), radians(start.lat)];
	let north = Math.abs(push.north);
	// Before the pole each moment takes the same part of the speed: the softest end for the way that is
	// left. If the globe is too fast to do that in the usual time, it begins at once and takes less.
	const poleBrake = north > 0 ? clamp((room(lat) / north) * 1000, STEP, POLE_BRAKE) : POLE_BRAKE;
	/** Which part of the push goes to the pole: 0 along a parallel, 1 along a meridian. */
	const toPole = first > 0 ? (north / first) ** 2 : 0;
	/** Around the axis, in pixels per second at the equator. */
	let spin = push.east / Math.max(Math.cos(lat), 1e-6);
	let east = push.east;

	const places: Place[] = [start];
	for (let ms = STEP, speed = first; speed > 0; ms += STEP) {
		const next = friction(first, ms);
		const left = next / speed;
		speed = next;
		const free = north * left;
		north = Math.min(free, (room(lat) / poleBrake) * 1000);
		lat += (pole * north * STEP) / 1000 / radius;
		// Towards the equator the same turn would move the middle of the map faster, and towards a pole
		// the same speed would turn the globe faster.
		const parallel = Math.max(Math.cos(lat), 1e-6);
		spin = Math.sign(spin) * left * Math.min(Math.abs(spin), Math.abs(east) / parallel);
		// Without this, a push over the pole would end as a long turn of the map around the pole.
		if (north < free) spin *= (north / free) ** toPole;
		east = spin * parallel;
		lng += (spin * STEP) / 1000 / radius;
		places.push({ lng: degrees(lng), lat: degrees(lat) });
	}

	const end = places.at(-1) ?? start;
	const toEnd = ({ lng, lat }: Place) =>
		radians(Math.hypot((end.lng - lng) * Math.cos(radians(lat)), end.lat - lat)) * radius;
	const steps = places.findIndex((place) => toEnd(place) < UNSEEN);

	function at(ms: number): Place {
		const step = clamp(ms / STEP, 0, steps);
		const [from, to] = [places[Math.floor(step)] ?? end, places[Math.ceil(step)] ?? end];
		const part = step % 1;
		return {
			lng: from.lng + (to.lng - from.lng) * part,
			lat: from.lat + (to.lat - from.lat) * part
		};
	}
	return {
		duration: steps * STEP,
		at,
		pushAt: (ms) => pushBetween(at(ms), at(ms + STEP), STEP, radius)
	};
}

/** Where the globe is, and how fast it moves there. */
export interface Motion {
	/** The middle of the map. The longitude is not cut off at 180 degrees. */
	readonly place: Place;
	readonly push: Push;
}

/**
 * How a globe goes on for some milliseconds while keys pull it to the speed `goal`. Its speed never
 * makes a step. As in a glide it is slowed down before a pole.
 */
export function drive(
	{ place, push }: Motion,
	goal: Push,
	{ radius, furthest }: Size,
	ms: number
): Motion {
	let [lng, lat] = [radians(place.lng), radians(place.lat)];
	let { east, north } = push;
	/** How far it is to the last latitude in this direction, in pixels. */
	const room = (pole: number) => Math.max(0, radians(furthest) - pole * lat) * radius;
	const first = Math.sign(north);
	// A globe that is already too fast for the usual time takes less, as in a glide.
	const firstBrake =
		north === 0 ? KEYS.pole : clamp((room(first) / Math.abs(north)) * 1000 + STEP, STEP, KEYS.pole);

	for (let left = ms; left > 0; left -= STEP) {
		const step = Math.min(left, STEP);
		const behind = stillBehind(step, KEYS.delay);
		// A push may have turned it faster than a key can.
		const spin = Math.max(
			radians(KEYS.spin) * radius,
			Math.abs(east) / Math.max(Math.cos(lat), 1e-6)
		);
		const free = goal.north + (north - goal.north) * behind;
		const pole = Math.sign(free);
		const poleBrake = pole === first ? firstBrake : KEYS.pole;
		north = pole * Math.min(Math.abs(free), (room(pole) / poleBrake) * 1000);
		lat += (north * step) / 1000 / radius;
		const parallel = Math.max(Math.cos(lat), 1e-6);
		east = goal.east + (east - goal.east) * behind;
		east = clamp(east, -spin * parallel, spin * parallel);
		lng += (east / parallel / radius) * (step / 1000);
	}
	return { place: { lng: degrees(lng), lat: degrees(lat) }, push: { east, north } };
}

/** Where a hand has been in the last moments. Times in milliseconds. */
export class Hand {
	#last: { readonly place: Point; readonly at: number };
	/** The places before the last one, up to the first that is older than `STILL`. */
	#before: { readonly place: Point; readonly at: number }[] = [];

	constructor(place: Point, at: number) {
		this.#last = { place, at };
	}

	get place(): Point {
		return this.#last.place;
	}

	moveTo(place: Point, at: number): void {
		this.#before.push(this.#last);
		this.#last = { place, at };
		const recent = this.#before.findIndex((one) => at - one.at < STILL);
		this.#before.splice(0, (recent < 0 ? this.#before.length : recent) - 1);
	}

	/**
	 * Whether the hand still moves when it lets go, and not only trembles. How fast does not matter: the
	 * globe goes on with its own speed.
	 */
	pushes(at: number): boolean {
		const { place, at: movedAt } = this.#last;
		const before = this.#before.findLast((one) => at - one.at >= STILL) ?? this.#before[0];
		if (!before || at - movedAt >= STILL || place.dist(before.place) < TOLERANCE) return false;
		const isRecent = (one: { at: number }) => movedAt - one.at <= PUSH;
		const from = this.#before.find(isRecent) ?? this.#before.at(-1) ?? before;
		if (!place.equals(from.place)) return true;
		// An event that only repeats the one before is no rest, if that one was a movement after a pause.
		const [earlier, repeated] = this.#before.slice(-2);
		if (!earlier || !repeated || !isRecent(repeated)) return false;
		return repeated.at - earlier.at > PUSH && !place.equals(earlier.place);
	}
}

/** The globe in the hand. Points are places on the map in pixels. */
interface Hold {
	hand: Hand;
	/** Where the grabbed place has got to by now, on its way to the hand. */
	got: Point;
	gotAt: number;
	/** Where the grabbed place was in the last frame. */
	drawn: Point;
	drawnAt: number;
	/** The middle of the map in the frame before the last one, and when that was drawn. */
	before: { readonly center: Place; readonly at: number } | undefined;
	/** More than one is a pinch. The mouse counts as one. */
	fingers: number;
	/** Whether the hand has moved, so that this is more than a press. */
	turned: boolean;
}

/** The globe that turns by itself. */
interface Run {
	readonly glide: Glide;
	readonly startedAt: number;
	drawnAt: number;
}

const ARROWS: Readonly<Record<string, Push>> = {
	ArrowLeft: { east: -1, north: 0 },
	ArrowRight: { east: 1, north: 0 },
	ArrowUp: { east: 0, north: 1 },
	ArrowDown: { east: 0, north: -1 }
};

/** An arrow key that turns the globe. */
interface Key {
	readonly direction: Push;
	/** Since when it does. `-Infinity` if a zoom has come in between: then it is no short press. */
	from: number;
	/** Until when it does. Not known while it is held. */
	until?: number;
}

/** The globe that is turned by keys. */
interface Drive {
	push: Push;
	drawnAt: number;
}

/**
 * The end of a glide while MapLibre moves the camera by itself, as for a button that zooms. Only one of
 * the two can move it, so this is added to what MapLibre draws.
 */
interface RunOut extends Run {
	/** What MapLibre has asked for in the last frame, and what was drawn. */
	asked: LngLat;
	drawn: LngLat;
	/** Whether something was added to the current frame. */
	added: boolean;
	/** Whether a movement has ended since the last frame. */
	ended: boolean;
}

interface FlywheelOptions {
	/** Whether the globe must not move by itself. It then follows the hand directly. */
	readonly reducedMotion: () => boolean;
	/** Called whenever a hand lets go, also if it did not move. Right after it, the globe may glide on. */
	readonly onletgo?: () => void;
}

/** What others may ask the flywheel at any time. */
export interface Flywheel {
	/** Whether a mouse button or a finger holds the globe, from pressing to letting go, moved or not. */
	readonly held: boolean;
	/** Whether the hand that holds the globe has moved so far that this is a turn, and no press. */
	readonly turned: boolean;
	/**
	 * Whether an arrow key that is held down turns the globe. Not yet during the first 150 ms, in which
	 * it may be a single press: that is over within a second, as `restsIn` says.
	 */
	readonly driven: boolean;
	/**
	 * For how many milliseconds the globe will still turn if nobody touches it. 0 at rest and while it
	 * is held or driven. MapLibre's own short movements are not counted: zooms, and the end of a pinch.
	 */
	readonly restsIn: number;
	/** Ends every movement and all listening. After it, nobody can turn the globe by hand or key. */
	stop(): void;
}

class FlywheelHandler implements Handler, Flywheel {
	readonly #map: GlobeMap;
	readonly #options: FlywheelOptions;
	readonly #subscriptions: { unsubscribe(): void }[];
	/** Asks MapLibre for a frame without an event. */
	readonly #requestFrame: () => void;
	#enabled = true;
	#hold: Hold | undefined;
	#run: Run | undefined;
	#runOut: RunOut | undefined;
	/** The arrow keys that turn the globe, by their place on the keyboard. */
	readonly #keys = new Map<string, Key>();
	#drive: Drive | undefined;
	/** Whether the keys wait for the end of a zoom: only one of the two can move the camera. */
	#keysWait = false;
	readonly #listening = new AbortController();

	constructor(map: GlobeMap, options: FlywheelOptions, requestFrame: () => void) {
		this.#map = map;
		this.#options = options;
		this.#requestFrame = requestFrame;
		this.#subscriptions = [
			map.on('zoomstart', ({ originalEvent }) => {
				if (originalEvent?.type === 'wheel') this.#brake();
				else this.#makeWay();
			}),
			// At the highest and the lowest level `+` and `-` move the camera without a zoom.
			map.on('movestart', ({ originalEvent }) => {
				if (originalEvent?.type === 'keydown') this.#makeWay();
			}),
			map.on('move', () => this.#checkRunOut()),
			map.on('moveend', () => this.#movementEnded()),
			{ unsubscribe: () => window.removeEventListener('blur', this.#releaseKeys) }
		];
		const container = map.getCanvasContainer();
		// Before MapLibre, which would move the globe by the arrow keys in its own way.
		const listening = { capture: true, signal: this.#listening.signal };
		container.addEventListener('keydown', (event) => this.#keyPressed(event), listening);
		container.addEventListener('keyup', (event) => this.#keyReleased(event), listening);
		// A key that is released elsewhere is not heard of here.
		container.addEventListener('focusout', this.#releaseKeys, listening);
		window.addEventListener('blur', this.#releaseKeys);
	}

	get held(): boolean {
		return this.#hold !== undefined;
	}

	get turned(): boolean {
		return this.#hold?.turned === true;
	}

	get driven(): boolean {
		if (!this.#drive) return false;
		const now = performance.now();
		return [...this.#keys.values()].some(
			({ from, until }) => until === undefined && now - from >= KEYS.press
		);
	}

	get restsIn(): number {
		if (this.#drive) return this.driven ? 0 : this.#restOfPress(this.#drive);
		const run = this.#run ?? this.#runOut;
		if (!run || this.#hold) return 0;
		return Math.max(0, run.startedAt + run.glide.duration - performance.now());
	}

	stop(): void {
		this.disable();
		for (const subscription of this.#subscriptions) subscription.unsubscribe();
		this.#endRunOut();
		this.#listening.abort();
	}

	// What MapLibre asks of a gesture. It draws a frame after a result that changes something or asks
	// for one, and calls `renderFrame` right before. The movement lasts as long as `isActive`.

	enable(): void {
		this.#enabled = true;
	}

	disable(): void {
		this.#enabled = false;
		this.#hold = undefined;
		this.#halt();
	}

	isEnabled(): boolean {
		return this.#enabled;
	}

	isActive(): boolean {
		return this.#run !== undefined || this.#drive !== undefined || this.turned;
	}

	/**
	 * When the window loses the focus, or another gesture takes over. A glide needs no hand: it goes on.
	 * Lost keys are noticed by listeners of their own.
	 */
	reset(): void {
		this.#letGo(performance.now(), false);
	}

	mousedown(event: MouseEvent, point: Point): HandlerResult {
		if (event.button === 0) this.#grab(point, event.timeStamp);
		return this.#halt();
	}

	mousemoveWindow(event: MouseEvent, point: Point): HandlerResult | void {
		if (!this.#hold) return;
		event.preventDefault();
		// The button was released where nobody could notice it.
		if ((event.buttons & 1) === 0) return this.#letGo(event.timeStamp, false);
		return this.#moveTo(point, event.timeStamp);
	}

	mouseupWindow(event: MouseEvent): HandlerResult | void {
		if (event.button === 0) return this.#letGo(event.timeStamp);
	}

	touchstart(event: TouchEvent, points: Point[]): HandlerResult {
		this.#changeFingers(points, event.timeStamp);
		return this.#halt();
	}

	touchmove(event: TouchEvent, points: Point[]): HandlerResult | void {
		if (!this.#hold) return;
		const result = this.#moveTo(middleOf(points), event.timeStamp);
		if (result) event.preventDefault();
		return result;
	}

	touchend(event: TouchEvent, points: Point[]): HandlerResult | void {
		if (points.length === 0) return this.#letGo(event.timeStamp);
		this.#changeFingers(points, event.timeStamp);
	}

	touchcancel(event: TouchEvent): HandlerResult | void {
		return this.#letGo(event.timeStamp, false);
	}

	renderFrame(event?: { readonly timeStamp: number }): HandlerResult | void {
		// The time at which the browser shows this frame, evenly spaced. When the window changes its size,
		// MapLibre draws a frame in between, without a time.
		const now = event?.timeStamp ?? performance.now();
		if (this.#hold?.turned) return this.#drawHold(this.#hold, now);
		if (this.#drive) return this.#drawDrive(this.#drive, now);
		if (this.#run) return this.#drawRun(this.#run, now);
	}

	get #size(): Size {
		const { clientWidth, clientHeight } = this.#map.getContainer();
		const radius = globeRadius(this.#map.getZoom(), this.#map.getCenter().lat);
		return { radius, furthest: furthestLatitude(radius, clientWidth, clientHeight) };
	}

	/**
	 * Ends a glide and the turning by keys. Any answer to a press, even an empty one, also ends a zoom
	 * that is running. A key that is still held turns the globe again when the system repeats it.
	 */
	#halt(): HandlerResult {
		const needsRenderFrame = this.#run !== undefined || this.#drive !== undefined;
		this.#run = undefined;
		this.#drive = undefined;
		this.#keys.clear();
		this.#keysWait = false;
		return { needsRenderFrame };
	}

	#grab(point: Point, at: number): void {
		this.#hold = {
			hand: new Hand(point, at),
			got: point,
			gotAt: at,
			drawn: point,
			drawnAt: -Infinity,
			before: undefined,
			fingers: 1,
			turned: false
		};
	}

	/** Goes on from the middle of the fingers that are there now, without moving the globe. */
	#changeFingers(points: Point[], at: number): void {
		const point = middleOf(points);
		if (!this.#hold) this.#grab(point, at);
		const hold = this.#hold;
		if (!hold) return;
		const moved = point.sub(hold.hand.place);
		hold.hand = new Hand(point, at);
		hold.got = hold.got.add(moved);
		hold.drawn = hold.drawn.add(moved);
		hold.fingers = points.length;
	}

	#moveTo(point: Point, at: number): HandlerResult | void {
		const hold = this.#hold;
		if (!hold) return;
		this.#catchUp(hold, at);
		hold.hand.moveTo(point, at);
		hold.turned ||= point.dist(hold.got) >= TOLERANCE;
		if (hold.turned) return { needsRenderFrame: true };
	}

	/** Lets the grabbed place follow the hand until this time. */
	#catchUp(hold: Hold, at: number): void {
		const ms = Math.max(0, at - hold.gotAt);
		// A press alone pulls nothing.
		if (hold.turned) hold.got = this.#following(hold, ms);
		hold.gotAt += ms;
	}

	#following({ got, hand: { place } }: Hold, ms: number): Point {
		const delay = this.#options.reducedMotion() ? 0 : FEEL.delay;
		return place.add(got.sub(place).mult(stillBehind(ms, delay)));
	}

	#drawHold(hold: Hold, now: number): HandlerResult {
		this.#catchUp(hold, now);
		const caughtUp = hold.got.dist(hold.hand.place) < UNSEEN;
		if (caughtUp) hold.got = hold.hand.place;
		const result = this.#pull(hold, hold.got);
		// Not after the first frame, nor for a second one at the same time.
		if (hold.drawnAt > 0 && now > hold.drawnAt) {
			hold.before = { center: this.#map.getCenter(), at: hold.drawnAt };
		}
		hold.drawn = hold.got;
		hold.drawnAt = Math.max(now, hold.drawnAt);
		// While the hand rests nothing is drawn.
		return { ...result, needsRenderFrame: !caughtUp };
	}

	/** MapLibre turns the globe so that the grabbed place comes to this point. */
	#pull({ drawn, fingers }: Hold, to: Point): HandlerResult {
		// After a pinch MapLibre lets the zoom run out.
		return { panDelta: to.sub(drawn), around: to, noInertia: fingers < 2 };
	}

	#letGo(at: number, pushing = true): HandlerResult | void {
		const hold = this.#hold;
		this.#hold = undefined;
		if (hold) this.#options.onletgo?.();
		if (!hold?.turned) return;
		this.#run = this.#options.reducedMotion() ? undefined : this.#runAfter(hold, at, pushing);
		// In the next frame MapLibre notices that the movement is over, also if nothing is left to draw.
		return { ...(!this.#run && this.#pull(hold, hold.hand.place)), needsRenderFrame: true };
	}

	/** How the globe goes on from the last frame when it is let go. Nothing if it rests. */
	#runAfter(hold: Hold, at: number, pushing: boolean): Run | undefined {
		const pushed = pushing && hold.fingers === 1 && hold.hand.pushes(at);
		this.#catchUp(hold, at);
		// The globe has a speed of its own: that of the next frame if it were still held.
		const speed = this.#following(hold, FRAME).sub(hold.got).div(FRAME);
		const friction = pushed ? glideFriction : brake(BRAKE.resting);
		const path = glide(this.#map.getCenter(), this.#pushOf(hold, speed), this.#size, friction);
		if (path.duration === 0) return undefined;
		// The way since the last frame is still to be drawn. Usually it began in that frame.
		const undrawn = hold.got.dist(hold.drawn) / speed.mag();
		const startedAt = Math.max(hold.drawnAt, at - undrawn - FRAME);
		return { glide: path, startedAt, drawnAt: startedAt };
	}

	/** How the middle of the map goes on when the globe is pulled on like this, in pixels per millisecond. */
	#pushOf({ drawn, drawnAt, before }: Hold, speed: Point): Push {
		const map = this.#map;
		const { radius } = this.#size;
		const center = map.getCenter();
		// Beside the globe MapLibre pulls at the middle.
		const onGlobe = map.project(map.unproject(drawn)).dist(drawn) < 1;
		const from = onGlobe ? drawn : map.project(center);
		const next = map.calculateAnchoredCameraOptions({
			anchorLocation: map.unproject(from),
			anchorScreenPoint: from.add(speed.mult(FRAME))
		});
		const goal = next.center as LngLat;
		const push = pushBetween(center, goal, FRAME, radius);
		if (Math.abs(goal.lat) < 90 || !before) return push;
		// When the pull passes a pole on one side, MapLibre puts the pole in the middle at once. This jump
		// is not the speed of the globe: it is let go no faster than it was.
		const last = pushBetween(before.center, center, drawnAt - before.at, radius);
		const part = Math.min(1, speedOf(last) / Math.max(speedOf(push), 1e-6));
		return { east: push.east * part, north: push.north * part };
	}

	#keyPressed(event: KeyboardEvent): void {
		if (event.altKey || event.ctrlKey || event.metaKey) {
			// These belong to the browser or the system, which may keep the release of the arrow for itself.
			this.#releaseKeys(event);
			return;
		}
		const direction = ARROWS[event.key];
		if (!direction || !this.#enabled) return;
		event.preventDefault();
		event.stopPropagation();
		// With Shift, MapLibre would rotate and tilt.
		if (event.shiftKey || this.#hold) return;
		if (this.#options.reducedMotion()) {
			this.#jump(direction);
			return;
		}
		const code = event.code || event.key;
		const known = this.#keys.get(code);
		// The system repeats a held key.
		if (known && event.repeat) return;
		// A key that is pressed again soon goes on.
		if (known && this.#drive) {
			delete known.until;
			return;
		}
		// What moves already must not stand still since the last frame.
		const from = this.#drive?.drawnAt ?? this.#run?.drawnAt ?? event.timeStamp;
		this.#keys.set(code, { direction, from });
		this.#startDrive(from);
	}

	#keyReleased({ code, key, timeStamp }: KeyboardEvent): void {
		const name = code || key;
		const released = this.#keys.get(name);
		if (released) this.#release(name, released, timeStamp);
	}

	readonly #releaseKeys = ({ timeStamp }: Event): void => {
		for (const [name, key] of this.#keys) this.#release(name, key, timeStamp);
	};

	#release(name: string, key: Key, at: number): void {
		key.until ??= Math.max(at, key.from + KEYS.press);
		if (this.#drive || this.#keysWait) return;
		// It did not turn the globe, but another one may do so now: the one in the opposite direction.
		this.#keys.delete(name);
		this.#startDrive(this.#run?.drawnAt ?? at);
	}

	/** The speed to which the keys pull the globe. Nothing if there are none, or opposite ones. */
	#goal(): Push | undefined {
		const directions = [...this.#keys.values()].map(({ direction }) => direction);
		// Two keys may point in the same direction: that of the arrows and that of the numbers.
		const east = Math.sign(directions.reduce((sum, one) => sum + one.east, 0));
		const north = Math.sign(directions.reduce((sum, one) => sum + one.north, 0));
		const all = Math.hypot(east, north);
		if (all === 0) return undefined;
		return { east: (east / all) * KEYS.speed, north: (north / all) * KEYS.speed };
	}

	/** The same, after what is left of short presses has given way to a key that is held against it. */
	#nextGoal(): Push | undefined {
		const goal = this.#goal();
		if (goal) return goal;
		this.#dropReleased();
		return this.#goal();
	}

	#dropReleased(): void {
		for (const [name, { until }] of this.#keys) {
			if (until !== undefined) this.#keys.delete(name);
		}
	}

	/** Lets the keys turn the globe, from the speed that it has. */
	#startDrive(at: number): void {
		if (this.#drive || !this.#nextGoal()) return;
		const map = this.#map;
		this.#keysWait ||= map.isZooming() || (map.isMoving() && !this.isActive());
		if (this.#keysWait) return;
		this.#drive = { push: this.#push ?? { east: 0, north: 0 }, drawnAt: at };
		this.#run = undefined;
		this.#requestFrame();
	}

	/** After a zoom. A key that was pressed and released during it still has its effect. */
	#endWaiting(): void {
		this.#keysWait = false;
		const now = Number(document.timeline.currentTime ?? performance.now());
		for (const [name, key] of this.#keys) {
			if (key.from === -Infinity && key.until !== undefined) this.#keys.delete(name);
			if (key.from === -Infinity) continue;
			if (key.until !== undefined) key.until += now - key.from;
			key.from = now;
		}
		this.#startDrive(now);
	}

	#drawDrive(current: Drive, now: number): HandlerResult {
		const size = this.#size;
		const start = this.#map.getCenter();
		let at = current.drawnAt;
		let motion: Motion = { place: start, push: current.push };
		let goal = this.#nextGoal();
		while (goal && at < now) {
			const ends = [...this.#keys.values()].map(({ until }) => until ?? Infinity);
			const next = Math.max(at, Math.min(now, ...ends));
			motion = drive(motion, goal, size, next - at);
			at = next;
			for (const [name, { until }] of this.#keys) {
				if (until !== undefined && until <= at) this.#keys.delete(name);
			}
			goal = this.#nextGoal();
		}
		if (goal) {
			current.push = motion.push;
			current.drawnAt = at;
			// At a pole nothing turns any more, so nothing is drawn while the key is held.
			const room = radians(size.furthest - Math.abs(motion.place.lat)) * size.radius;
			const isThere = goal.north * motion.place.lat > 0 && room < UNSEEN;
			if (goal.east === 0 && isThere && speedOf(motion.push) < 1) {
				this.#drive = undefined;
				this.#dropReleased();
			}
			return this.#turn(start, motion.place);
		}
		const path = glide(motion.place, motion.push, size, keyFriction);
		this.#drive = undefined;
		this.#run = { glide: path, startedAt: at, drawnAt: Math.max(at, now) };
		return this.#turn(start, path.at(this.#run.drawnAt - at));
	}

	/** How long the globe still turns by a press that may end at any moment. */
	#restOfPress({ push, drawnAt }: Drive): number {
		const goal = this.#goal();
		if (!goal) return 0;
		const ends = [...this.#keys.values()].map(({ from, until }) => until ?? from + KEYS.press);
		const left = Math.max(0, Math.max(...ends) - drawnAt);
		const size = this.#size;
		const { place, push: last } = drive({ place: this.#map.getCenter(), push }, goal, size, left);
		const end = drawnAt + left + glide(place, last, size, keyFriction).duration;
		return Math.max(0, end - performance.now());
	}

	/** Without motion: goes at once to where a short press would bring the globe. */
	#jump({ east, north }: Push): void {
		const map = this.#map;
		const size = this.#size;
		const center = map.getCenter();
		const goal = { east: east * KEYS.speed, north: north * KEYS.speed };
		const still: Motion = { place: center, push: { east: 0, north: 0 } };
		const { place, push } = drive(still, goal, size, KEYS.press);
		const path = glide(place, push, size, keyFriction);
		const { lng, lat } = path.at(path.duration);
		// The globe keeps its size.
		const levels = levelsBelowEquator(center.lat) - levelsBelowEquator(lat);
		map.jumpTo({ center: [lng, clamp(lat, -90, 90)], zoom: map.getZoom() + levels });
	}

	#drawRun(run: Run, now: number): HandlerResult | void {
		const { glide, startedAt, drawnAt } = run;
		if (drawnAt - startedAt >= glide.duration) {
			// The frame before was the last one with a movement.
			this.#run = undefined;
			return;
		}
		run.drawnAt = Math.max(now, drawnAt);
		return this.#turn(glide.at(drawnAt - startedAt), glide.at(run.drawnAt - startedAt));
	}

	/** Moves the middle of the map by this way, and draws the next frame too. */
	#turn(from: Place, to: Place): HandlerResult {
		const map = this.#map;
		const way = this.#panBy(from, to);
		// At the highest level the map is flat. There MapLibre does not move it when it is pulled exactly
		// in its middle. The point beside it lies in the direction of the pull: elsewhere the pull would
		// also turn the globe around a near pole. The wheel zooms around a point of its own, which must
		// not be replaced.
		const beside = map.project(map.getCenter()).add(way.mult(1 / Math.max(way.mag(), 1e-6)));
		return {
			panDelta: way,
			...(!map.scrollZoom.isActive() && { around: beside }),
			noInertia: true,
			needsRenderFrame: true
		};
	}

	/** By how many pixels the globe must be pulled in its middle for this way. */
	#panBy(from: Place, to: Place): Point {
		const map = this.#map;
		const center = map.getCenter();
		const [east, north] = [to.lng - from.lng, to.lat - from.lat];
		// After a very long frame the goal may be behind the horizon, where nothing can be pulled.
		const angle = Math.hypot(east * Math.cos(radians(center.lat)), north);
		const reach = degrees(horizonAngle(this.#size.radius, map.getContainer().clientHeight)) * 0.6;
		const part = Math.min(1, reach / Math.max(angle, 1e-12));
		// A place beyond the pole, by a rounding error, is an error for MapLibre.
		const lat = clamp(center.lat + north * part, -90, 90);
		const goal = map.project([center.lng + east * part, lat]);
		return map.project(center).sub(goal);
	}

	/** How fast the globe turns by itself or by keys. */
	get #push(): Push | undefined {
		const run = this.#run;
		return this.#drive?.push ?? run?.glide.pushAt(run.drawnAt - run.startedAt);
	}

	/** Lets the movement end softly. Frames in which the wheel zooms contain both. */
	#brake(): void {
		const push = this.#push;
		const at = this.#drive?.drawnAt ?? this.#run?.drawnAt;
		if (!push || at === undefined) return;
		if (this.#drive) this.#interruptKeys();
		this.#run = {
			glide: glide(this.#map.getCenter(), push, this.#size, brake(BRAKE.zooming)),
			startedAt: at,
			drawnAt: at
		};
	}

	/** Lets the keys that are still held wait for the end of a zoom. */
	#interruptKeys(): void {
		this.#drive = undefined;
		this.#dropReleased();
		for (const key of this.#keys.values()) key.from = -Infinity;
		this.#keysWait = this.#keys.size > 0;
	}

	/** Leaves the camera to a movement of MapLibre that has begun, and ends the glide on top of it. */
	#makeWay(): void {
		this.#brake();
		const run = this.#run;
		if (!run) return;
		this.#run = undefined;
		const center = this.#map.getCenter();
		this.#runOut = { ...run, asked: center, drawn: center, added: false, ended: false };
		this.#map.setTransformCameraUpdate(this.#addRunOut);
	}

	/** MapLibre calls this for every frame in which it moves the camera. */
	readonly #addRunOut: CameraUpdateTransformFunction = ({ center, zoom }) => {
		const run = this.#runOut;
		if (!run) return {};
		// After its end a movement hands over what was drawn. Then the run-out is already in it.
		if (run.ended && center.distanceTo(run.drawn) < center.distanceTo(run.asked)) {
			this.#endRunOut();
			return {};
		}
		// Where MapLibre gives no time, the page knows that of the frame. The clock would be some
		// milliseconds later, each time others.
		const now = Number(document.timeline.currentTime ?? performance.now());
		run.drawnAt = Math.max(run.drawnAt, now);
		const from = run.glide.at(0);
		const to = run.glide.at(run.drawnAt - run.startedAt);
		const drawn = center.wrap();
		drawn.lng += to.lng - from.lng;
		drawn.lat = clamp(center.lat + to.lat - from.lat, -90, 90);
		run.asked = center;
		run.drawn = drawn;
		run.added = true;
		run.ended = false;
		// The globe keeps its size.
		const levels = levelsBelowEquator(center.lat) - levelsBelowEquator(drawn.lat);
		return { center: drawn, zoom: zoom + levels };
	};

	/** At the highest and the lowest level a zoom changes nothing more. Then the rest is a glide again. */
	#checkRunOut(): void {
		const run = this.#runOut;
		if (!run) return;
		if (run.added || run.drawnAt - run.startedAt >= run.glide.duration) {
			run.added = false;
			return;
		}
		this.#endRunOut();
		this.#run = { glide: run.glide, startedAt: run.startedAt, drawnAt: run.drawnAt };
		this.#requestFrame();
	}

	#movementEnded(): void {
		const goesOn = this.#map.isMoving();
		// Its own movement can end while the other one goes on.
		if (this.#runOut && goesOn) this.#runOut.ended = true;
		else this.#endRunOut();
		if (this.#keysWait && !goesOn) this.#endWaiting();
	}

	#endRunOut(): void {
		if (!this.#runOut) return;
		this.#runOut = undefined;
		this.#map.setTransformCameraUpdate(null);
	}
}

function middleOf(points: readonly Point[]): Point {
	const [first, ...others] = points;
	if (!first) throw new Error('no finger on the map');
	return others.reduce((sum, point) => sum.add(point), first).div(points.length);
}

/** MapLibre's list of gestures, which it does not offer to others. */
interface Gestures {
	/** Of the gestures that come before in the list, only the allowed ones can go on at the same time. */
	_add(name: string, handler: Handler, allowed: readonly string[]): void;
	_triggerRenderFrame(): void;
}

/**
 * Takes over the turning of the globe by mouse, finger and arrow keys, until it is stopped or the map
 * removed.
 */
export function startFlywheel(map: GlobeMap, options: FlywheelOptions): Flywheel {
	// There is no public way to add a gesture. Tested in tests/browser/flywheel.browser.ts: without it
	// nothing turns the globe.
	const gestures = Reflect.get(map, '_handlerManager') as Gestures;
	const flywheel = new FlywheelHandler(map, options, () => gestures._triggerRenderFrame());
	map.dragPan.disable();
	// With MapLibre's own dragging off, the browser would scroll the page by finger.
	map.getCanvasContainer().classList.add('maplibregl-touch-drag-pan');
	gestures._add('flywheel', flywheel, ['touchZoom', 'scrollZoom']);
	return flywheel;
}
