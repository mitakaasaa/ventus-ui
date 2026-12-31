// The physics by their numbers, and the hand on a stand-in for the map with a clock of its own. The
// real map is in tests/browser/flywheel.browser.ts.
import { Point, type Handler, type HandlerResult, type Map as GlobeMap } from 'maplibre-gl';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	brake,
	FEEL,
	glide,
	glideFriction,
	Hand,
	startFlywheel,
	stillBehind,
	type Glide,
	type Place,
	type Push
} from './flywheel';
import { FIRST_CENTER, firstZoom, globeRadius } from './view';

/** The globe of the first view in a window of 1280 x 800, where the middle of the map can reach the poles. */
const SIZE = { radius: globeRadius(firstZoom(1280, 800), FIRST_CENTER[1]), furthest: 90 };
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** The speed of the middle of the map and that of the globe around its axis, time after time. */
function speeds({ at, duration }: Glide) {
	const all: { middle: number; axis: number }[] = [];
	// Short, because near a pole the length of a degree changes fast.
	const step = 4;
	for (let ms = step; ms <= duration + step; ms += step) {
		const [from, to] = [at(ms - step), at(ms)];
		const east = Math.abs(to.lng - from.lng);
		const middle = Math.hypot(east * Math.cos(radians(to.lat)), to.lat - from.lat);
		const toPixels = (radians(1) * SIZE.radius * 1000) / step;
		all.push({ middle: middle * toPixels, axis: east * toPixels });
	}
	return all;
}

/** A push with this speed, `angle` degrees to the left of the east. */
const pushTo = (angle: number, speed: number): Push => ({
	east: speed * Math.cos(radians(angle)),
	north: speed * Math.sin(radians(angle))
});

describe('friction', () => {
	test('lets a speed fall without a step, a high one more, and to nothing in the end', () => {
		for (const speed of [20, 200, 2_000, 20_000]) {
			expect(glideFriction(speed, 0)).toBeCloseTo(speed);
			// After a pause in between it is the same.
			const after = glideFriction(speed, 300);
			expect(glideFriction(after, 200)).toBeCloseTo(glideFriction(speed, 500));
			expect(after).toBeLessThan(speed);
			expect(glideFriction(speed, 8_000)).toBe(0);
		}
		expect(glideFriction(5_000, 500) / 5_000).toBeLessThan(glideFriction(500, 500) / 500);
	});

	test('a brake stops evenly within its time', () => {
		const stop = brake(80);
		expect([0, 40, 80, 200].map((ms) => stop(600, ms))).toEqual([600, 300, 0, 0]);
	});

	test('the grabbed globe comes nearer to the hand by the same part in the same time', () => {
		expect(stillBehind(0, 120)).toBe(1);
		expect(stillBehind(120, 120)).toBeCloseTo(1 / Math.E);
		expect(stillBehind(200, 120)).toBeCloseTo(stillBehind(80, 120) * stillBehind(120, 120));
		expect(stillBehind(0, 0)).toBe(0);
	});
});

describe('a glide', () => {
	const east = (speed: number, lat = 0) =>
		glide({ lng: 0, lat }, { east: speed, north: 0 }, SIZE, glideFriction);

	test('is longer after a stronger push: 3 seconds or more after a strong one, 8 at most', () => {
		const durations = [30, 100, 300, 1_500, 5_000, 1e6].map((speed) => east(speed).duration);
		expect(durations).toEqual(durations.toSorted((a, b) => a - b));
		expect(durations[1]).toBeLessThan(3_000);
		expect(durations[3]).toBeGreaterThanOrEqual(3_000);
		expect(durations[5]).toBeLessThanOrEqual(8_000);
		// As the comment at the numbers says.
		expect(durations[5]).toBeLessThan(FEEL.friction * Math.log(FEEL.fast / FEEL.slow) * 1.01);
	});

	test('begins with the speed of the push and goes in its direction', () => {
		const path = glide({ lng: 0, lat: 0 }, { east: -300, north: 400 }, SIZE, glideFriction);
		expect(path.at(0)).toEqual({ lng: 0, lat: 0 });
		const { east, north } = path.pushAt(0);
		expect(Math.abs(east + 300)).toBeLessThan(3);
		expect(Math.abs(north - 400)).toBeLessThan(4);
	});

	test('ends where it says, and does not go on', () => {
		const path = east(700);
		expect(path.at(path.duration + 5_000)).toEqual(path.at(path.duration));
		expect(path.pushAt(path.duration)).toEqual({ east: 0, north: 0 });
	});

	test('is none after no push, or one that nobody would see', () => {
		expect(east(0).duration).toBe(0);
		expect(east(0.01).duration).toBe(0);
	});

	test.for([-85, -48, 0, 48, 80, 85.05, 88])(
		'from latitude %f gets faster in no direction, and stops before the poles',
		(lat) => {
			for (const speed of [100, 1_500, 20_000]) {
				for (let angle = 0; angle < 360; angle += 15) {
					const path = glide({ lng: 175, lat }, pushTo(angle, speed), SIZE, glideFriction);
					expect(path.duration).toBeLessThanOrEqual(8_000);

					const all = speeds(path);
					for (const [i, { middle, axis }] of all.entries()) {
						const before = all[i - 1] ?? { middle: speed, axis: Infinity };
						expect(middle).toBeLessThanOrEqual(before.middle * 1.001 + 0.01);
						expect(axis).toBeLessThanOrEqual(before.axis * 1.001 + 0.01);
					}
					const end = path.at(path.duration);
					expect(Math.abs(end.lat)).toBeLessThanOrEqual(90 + 1e-6);
				}
			}
		}
	);

	test('towards a near pole it does not turn on around the pole', () => {
		const start = { lng: 0, lat: 48 };
		const end = (east: number, north: number) => {
			const path = glide(start, { east, north }, SIZE, glideFriction);
			return path.at(path.duration);
		};
		expect(end(0, 1_500).lng).toBe(0);
		expect(Math.abs(end(100, 1_500).lng)).toBeLessThan(20);
		expect(Math.abs(end(1_060, 1_060).lng)).toBeLessThan(120);
	});

	/** Which part of the speed is gone from each frame to the next, as long as it is fast enough to be seen. */
	function losses(path: Glide, speed: number): number[] {
		const frame = 1_000 / 60;
		const all = [{ after: 0, speed }];
		for (let after = frame; after < path.duration + frame; after += frame) {
			const [from, to] = [path.at(after - frame), path.at(after)];
			const east = (to.lng - from.lng) * Math.cos(radians(from.lat));
			const way = radians(Math.hypot(east, to.lat - from.lat)) * SIZE.radius;
			all.push({ after, speed: (way * 1_000) / frame });
		}
		return all.slice(1).flatMap(({ speed }, i) => {
			const before = all[i]?.speed ?? 0;
			return before < 40 ? [] : [1 - speed / before];
		});
	}

	// A drag of 1,500 pixels per second that begins at 48 degrees is let go up here after 150 to 260 ms.
	// From 84.6 degrees less than two frames of that speed are left to the pole: there every way to
	// brake loses more than a third in a frame.
	test.for([
		[48, 0.1],
		[75, 0.2],
		[80, 0.3],
		[82.3, 0.35],
		[84.6, 0.5],
		[85.1, 0.5]
	] as const)(
		'let go at %f degrees it stops softly before a pole: no frame takes %f of the speed',
		([lat, most]) => {
			for (const angle of [90, 45, 135, -90, -45]) {
				const start = { lng: 5, lat: Math.sign(angle) * lat };
				const path = glide(start, pushTo(angle, 1_500), SIZE, glideFriction);
				expect(Math.max(...losses(path, 1_500)), `${angle}`).toBeLessThan(most);
			}
		}
	);

	test('stops softly before the last latitude also where that is before the pole', () => {
		const size = { ...SIZE, furthest: 85.05 };
		const path = glide({ lng: 5, lat: 75 }, pushTo(90, 1_500), size, glideFriction);
		expect(path.at(path.duration).lat).toBeLessThanOrEqual(85.05);
		expect(path.at(path.duration).lat).toBeGreaterThan(84.9);
		expect(Math.max(...losses(path, 1_500))).toBeLessThan(0.3);
	});
});

describe('a hand that lets go', () => {
	/** A hand that moves evenly to the right from time 0 on, with one event each 10 milliseconds. */
	function moving(speed: number, ms: number): Hand {
		const hand = new Hand(new Point(0, 0), 0);
		for (let at = 10; at <= ms; at += 10) hand.moveTo(new Point((speed * at) / 1_000, 0), at);
		return hand;
	}

	test('pushes while it moves, also just after it has turned back', () => {
		const hand = moving(1_000, 200);
		expect(hand.pushes(204)).toBe(true);
		for (let at = 210; at <= 260; at += 10) hand.moveTo(new Point(200 - (at - 200) * 2, 0), at);
		expect(hand.pushes(262)).toBe(true);
	});

	test('no longer pushes after a rest of 100 ms', () => {
		const pushes = [220, 260, 299, 300, 400].map((at) => moving(1_000, 200).pushes(at));
		expect(pushes).toEqual([true, true, true, false, false]);
	});

	test('does not push while it only trembles', () => {
		const hand = moving(1_000, 200);
		for (let at = 210; at <= 320; at += 10) hand.moveTo(new Point(200 + ((at / 10) % 3), 0), at);
		expect(hand.pushes(322)).toBe(false);
	});

	test('does not push after 50 ms in the same place, although events still come', () => {
		const hand = moving(1_000, 200);
		for (let at = 210; at <= 260; at += 10) hand.moveTo(new Point(200, 0), at);
		expect(hand.pushes(262)).toBe(false);
	});

	/** A hand whose events pause for 60 ms and then say twice in a row that it is 90 pixels further. */
	function repeating(repeatedAfter: number): Hand {
		const hand = moving(1_500, 100);
		hand.moveTo(new Point(240, 0), 160);
		hand.moveTo(new Point(240, 0), 160 + repeatedAfter);
		return hand;
	}

	test('pushes when its last event only repeats a movement that came after a pause', () => {
		for (const after of [0, 5, 50]) expect(repeating(after).pushes(214), `${after}`).toBe(true);
	});

	test('does not push 100 ms after a movement, although its last event repeats it later', () => {
		expect(repeating(50).pushes(259)).toBe(true);
		expect(repeating(50).pushes(260)).toBe(false);
	});

	test('does not push when it was in the same place before the pause too', () => {
		const hand = moving(1_000, 100);
		for (const at of [160, 165]) hand.moveTo(new Point(100, 0), at);
		expect(hand.pushes(169)).toBe(false);
	});

	test('pushes also after events at the same time', () => {
		const hand = new Hand(new Point(0, 0), 5);
		hand.moveTo(new Point(80, 0), 5);
		expect(hand.pushes(5)).toBe(true);
	});
});

/** A flat map whose clock and frames are moved by the test. */
class FakeMap {
	center = { lng: 0, lat: 0 };
	readonly dragPan = { disable: vi.fn() };
	readonly scrollZoom = { isActive: () => false };
	readonly container = { clientWidth: 1280, clientHeight: 800, classList: { add: vi.fn() } };
	readonly listeners = new Set<string>();
	flywheel:
		(Handler & { renderFrame(event: { timeStamp: number }): HandlerResult | void }) | undefined;
	/** Whether the flywheel has asked for a frame that is not drawn yet. */
	wantsFrame = false;

	readonly _handlerManager = {
		_add: (_name: string, handler: never) => (this.flywheel = handler),
		_triggerRenderFrame: vi.fn()
	};
	readonly #pixels = radians(1) * globeRadius(2, 0);

	getZoom = () => 2;
	getCenter = () => this.center;
	getContainer = () => this.container;
	getCanvasContainer = () => this.container;
	on(event: string) {
		this.listeners.add(event);
		return { unsubscribe: () => this.listeners.delete(event) };
	}
	project(place: Place | [number, number]): Point {
		const [lng, lat] = Array.isArray(place) ? place : [place.lng, place.lat];
		const { center } = this;
		return new Point(
			640 + (lng - center.lng) * this.#pixels,
			400 - (lat - center.lat) * this.#pixels
		);
	}
	unproject({ x, y }: Point): Place {
		const { lng, lat } = this.center;
		return { lng: lng + (x - 640) / this.#pixels, lat: lat - (y - 400) / this.#pixels };
	}
	calculateAnchoredCameraOptions(anchor: { anchorLocation: Place; anchorScreenPoint: Point }) {
		const by = anchor.anchorScreenPoint.sub(this.project(anchor.anchorLocation));
		return { center: this.unproject(new Point(640, 400).sub(by)) };
	}

	/** Takes an answer of the flywheel as MapLibre does. */
	take(result: HandlerResult | void): void {
		if (result?.needsRenderFrame) this.wantsFrame = true;
		if (result?.panDelta) this.center = this.unproject(new Point(640, 400).sub(result.panDelta));
	}
}

describe('a globe in the hand', () => {
	beforeEach(() => vi.useFakeTimers({ now: 0 }));
	afterEach(() => vi.useRealTimers());

	function start({ reducedMotion = false } = {}) {
		const map = new FakeMap();
		const flywheel = startFlywheel(map as unknown as GlobeMap, {
			reducedMotion: () => reducedMotion
		});
		const handler = map.flywheel;
		if (!handler) throw new Error('the map has no flywheel');
		const event = (more: object = {}) =>
			({
				timeStamp: performance.now(),
				preventDefault: vi.fn(),
				button: 0,
				buttons: 1,
				...more
			}) as never;
		/** Draws frames for a time, as long as the flywheel wants some. Returns their number. */
		const frames = (ms: number) => {
			let drawn = 0;
			for (const end = performance.now() + ms; performance.now() < end;) {
				vi.advanceTimersByTime(16);
				if (!map.wantsFrame) continue;
				map.wantsFrame = false;
				map.take(handler.renderFrame({ timeStamp: performance.now() }));
				drawn++;
			}
			return drawn;
		};
		const press = (x = 500, more = {}) =>
			map.take(handler.mousedown?.(event(more), new Point(x, 400)));
		const move = (x: number, more = {}, y = 400) =>
			map.take(handler.mousemoveWindow?.(event(more), new Point(x, y)));
		const release = (more = {}) =>
			map.take(handler.mouseupWindow?.(event({ buttons: 0, ...more }), new Point(0, 0)));
		/** Presses and moves 160 pixels to the right in 160 ms. */
		const pull = () => {
			press();
			for (let i = 1; i <= 10; i++) {
				move(500 + 16 * i);
				frames(16);
			}
		};
		const touch = (name: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel', xs: number[]) => {
			const points = xs.map((x) => new Point(x, 400));
			map.take(handler[name]?.(event(), points, [] as never));
		};
		/** By how many pixels the globe has been turned to the right. */
		const turned = () => map.project({ lng: 0, lat: 0 }).x - 640;
		return { map, flywheel, handler, frames, press, move, release, pull, touch, turned };
	}

	test('follows with a delay, catches up while the hand rests, and then draws nothing', () => {
		const { flywheel, handler, frames, pull, turned } = start();
		pull();
		expect(turned()).toBeGreaterThan(30);
		expect(turned()).toBeLessThan(100);

		expect(frames(1_500)).toBeGreaterThan(20);
		expect(turned()).toBeCloseTo(160);
		expect(frames(1_000)).toBe(0);
		expect(handler.isActive()).toBe(true);
		expect([flywheel.held, flywheel.restsIn]).toEqual([true, 0]);
	});

	test('says how long it will still turn', () => {
		const { flywheel, handler, frames, pull, release, turned } = start();
		expect([flywheel.held, flywheel.restsIn]).toEqual([false, 0]);
		pull();
		release();
		expect(flywheel.held).toBe(false);
		const restsIn = flywheel.restsIn;
		expect(restsIn).toBeGreaterThan(2_000);

		frames(1_000);
		expect(restsIn - flywheel.restsIn).toBeCloseTo(1_008, -1);
		frames(flywheel.restsIn - 50);
		const almost = turned();
		expect(handler.isActive()).toBe(true);
		frames(100);
		expect(flywheel.restsIn).toBe(0);
		expect(handler.isActive()).toBe(false);
		expect(turned() - almost).toBeLessThan(1);
		expect(frames(1_000)).toBe(0);
	});

	test.for(['mouse', 'finger'] as const)(
		'a strong push turns it for 3 to 8 seconds, also the hardest: by %s',
		(pointer) => {
			for (const pixels of [24, 200]) {
				const { flywheel, frames, press, move, release, touch } = start();
				const at = (i: number) => 500 + pixels * i;
				if (pointer === 'mouse') press(at(0));
				else touch('touchstart', [at(0)]);
				// 24 pixels in 16 ms are 1,500 in a second.
				for (let i = 1; i <= 16; i++) {
					if (pointer === 'mouse') move(at(i));
					else touch('touchmove', [at(i)]);
					frames(16);
				}
				if (pointer === 'mouse') release();
				else touch('touchend', []);
				expect(flywheel.restsIn, `${pixels}`).toBeGreaterThanOrEqual(3_000);
				expect(flywheel.restsIn, `${pixels}`).toBeLessThanOrEqual(8_000);
			}
		}
	);

	test('glides after a strong push whose last event came twice after a pause', () => {
		const { flywheel, frames, pull, move, release } = start();
		pull();
		// The computer was busy for a moment.
		frames(64);
		move(780);
		move(780);
		release();
		expect(flywheel.restsIn).toBeGreaterThanOrEqual(3_000);
	});

	test('that has caught up with a resting hand stays where it is let go', () => {
		const { flywheel, handler, frames, pull, release, turned } = start();
		pull();
		frames(1_500);
		release();

		expect(flywheel.restsIn).toBe(0);
		expect(frames(200)).toBeLessThanOrEqual(1);
		expect(handler.isActive()).toBe(false);
		expect(turned()).toBeCloseTo(160);
	});

	test('that has not caught up yet stops within 100 ms after a rest, also far behind', () => {
		const { flywheel, frames, press, move, release, turned } = start();
		press();
		move(900);
		frames(110);
		const before = turned();
		expect(before).toBeLessThan(300);
		release();

		expect(flywheel.restsIn).toBeGreaterThan(0);
		expect(flywheel.restsIn).toBeLessThanOrEqual(100);
		frames(112);
		const after = turned();
		expect(after).toBeGreaterThan(before);
		expect(after).toBeLessThan(400);
		expect(frames(1_000)).toBe(0);
	});

	test('stops at a press of any button, and stays with a hand that does not move', () => {
		for (const button of [0, 2]) {
			const { flywheel, handler, frames, press, pull, release, turned } = start();
			pull();
			release();
			frames(300);
			const before = turned();

			press(700, { button });
			expect([flywheel.held, flywheel.restsIn]).toEqual([button === 0, 0]);
			frames(100);
			release({ button });
			frames(100);
			expect(turned()).toBe(before);
			expect(flywheel.held).toBe(false);
			expect(handler.isActive()).toBe(false);
		}
	});

	test('is let go no faster than it was when the hand pulls it past a pole', () => {
		const { map, frames, press, move, release } = start();
		const north = () => map.project({ lng: 0, lat: 0 }).y - 400;
		map.center = { lng: 0, lat: 70 };
		press();
		let [last, before] = [0, north()];
		for (let i = 1; i <= 10; i++) {
			move(500, {}, 400 + 8 * i);
			frames(16);
			[last, before] = [north() - before, north()];
		}
		// What MapLibre answers when the next pull would pass the pole: the pole is in the middle at once.
		map.calculateAnchoredCameraOptions = () => ({ center: { lng: 0, lat: 90 } });
		release();
		frames(16);
		// The pole is many times as far away as the last frame has moved it.
		expect(north() - before).toBeGreaterThan(last / 2);
		expect(north() - before).toBeLessThanOrEqual(last);
	});

	test('a press that trembles is no turn', () => {
		const { handler, frames, press, move, release, turned } = start();
		press();
		move(502);
		expect(handler.isActive()).toBe(false);
		release();
		frames(100);
		expect(turned()).toBe(0);
	});

	test('with reduced motion follows the hand directly and does not move by itself', () => {
		const { flywheel, frames, pull, release, turned } = start({ reducedMotion: true });
		pull();
		expect(turned()).toBeCloseTo(160);
		expect(frames(1_000)).toBeLessThanOrEqual(1);
		release();

		expect(flywheel.restsIn).toBe(0);
		expect(frames(500)).toBeLessThanOrEqual(1);
		expect(turned()).toBeCloseTo(160);
	});

	test('stops within 100 ms when the hand is lost', () => {
		const lost = {
			'the window loses the focus': ({ handler }) => handler.reset(),
			'a move without a button': ({ move }) => move(700, { buttons: 0 }),
			'the system takes the finger': ({ touch }) => touch('touchcancel', [])
		} satisfies Record<string, (one: ReturnType<typeof start>) => void>;
		for (const [name, lose] of Object.entries(lost)) {
			const one = start();
			one.pull();
			lose(one);
			expect(one.flywheel.held, name).toBe(false);
			expect(one.flywheel.restsIn, name).toBeLessThanOrEqual(100);
			one.frames(112);
			expect(one.handler.isActive(), name).toBe(false);
			expect(one.turned(), name).toBeLessThan(160);
		}
	});

	test('goes on gliding when the window loses the focus', () => {
		const { flywheel, handler, pull, release } = start();
		pull();
		release();
		handler.reset();
		expect(flywheel.restsIn).toBeGreaterThan(2_000);
	});

	test('does not jump when a finger comes or goes, and is pushed by the last one', () => {
		const { flywheel, frames, touch, turned } = start();
		touch('touchstart', [500]);
		touch('touchmove', [520]);
		frames(16);
		const alone = turned();
		expect(alone).toBeLessThan(5);

		// The globe still goes to where the first finger has pulled it.
		touch('touchstart', [520, 800]);
		frames(16);
		expect(turned()).toBeGreaterThan(alone);
		expect(turned()).toBeLessThan(10);
		frames(1_000);
		expect(turned()).toBeCloseTo(20);
		touch('touchmove', [530, 810]);
		frames(1_000);
		expect(turned()).toBeCloseTo(30);

		touch('touchend', [530]);
		frames(16);
		expect(turned()).toBeCloseTo(30);
		for (let x = 540; x <= 600; x += 10) {
			touch('touchmove', [x]);
			frames(16);
		}
		expect(turned()).toBeGreaterThan(50);
		expect(turned()).toBeLessThan(100);
		touch('touchend', []);
		expect(flywheel.held).toBe(false);
		expect(flywheel.restsIn).toBeGreaterThan(1_000);
	});

	test('a pinch does not push it', () => {
		const { flywheel, frames, touch } = start();
		touch('touchstart', [500, 700]);
		for (let x = 510; x <= 600; x += 10) {
			touch('touchmove', [x, x + 200]);
			frames(16);
		}
		touch('touchend', []);
		expect(flywheel.restsIn).toBeLessThanOrEqual(100);
	});

	test('a stopped flywheel is at rest and no longer listens', () => {
		const { map, flywheel, handler, pull, release } = start();
		expect(map.listeners.size).toBeGreaterThan(0);
		pull();
		release();
		flywheel.stop();

		expect(map.listeners.size).toBe(0);
		expect([flywheel.held, flywheel.restsIn]).toEqual([false, 0]);
		expect([handler.isActive(), handler.isEnabled()]).toEqual([false, false]);
	});
});
