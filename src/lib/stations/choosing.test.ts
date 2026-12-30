// @vitest-environment jsdom
// Which station is chosen and when, on a stand-in for the map. With the real one it is tested in
// tests/browser/station-panel.browser.ts.
import type { Map as GlobeMap } from 'maplibre-gl';
import { afterEach, beforeEach, expect, onTestFinished, test, vi, type MockInstance } from 'vitest';
import type { Station } from '../network/types';
import { StationChooser } from './choosing.svelte';
import { StationFinder } from './pointing';

const stationAt = (name: string, lon: number, lat: number): Station => ({
	...{ station: name, name, source: 'dmi', status: 'ok' },
	...{ lon, lat }
});
/** At 50, 50 and at 50, 90 on the map. The mouse reaches 10 pixels, a finger 22. */
const stations = [stationAt('Kastrup', 5, -5), stationAt('Roskilde', 5, -9)];
const KASTRUP = [50, 50] as const;
const ROSKILDE = [50, 90] as const;
const NOWHERE = [90, 10] as const;

let search: MockInstance<StationFinder['nearest']>;
let globe: HTMLElement;

beforeEach(() => {
	vi.useFakeTimers({
		toFake: [
			...(['setTimeout', 'clearTimeout', 'performance'] as const),
			...(['requestAnimationFrame', 'cancelAnimationFrame'] as const)
		]
	});
	search = vi.spyOn(StationFinder.prototype, 'nearest');
	globe = document.body.appendChild(document.createElement('div'));
	// jsdom does no layout. Without a height the globe would have no horizon.
	Object.defineProperty(globe, 'clientHeight', { value: 100 });
});
afterEach(() => {
	globe.remove();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

/** A map on which a degree is 10 pixels. */
function open({ moving = false } = {}) {
	const listeners = new Map<string, () => void>();
	const map = {
		moving,
		getCanvasContainer: () => globe,
		getContainer: () => globe,
		getCenter: () => ({ lng: 0, lat: 0 }),
		getZoom: () => 0,
		getVerticalFieldOfView: () => 36,
		project: ([lon, lat]: [number, number]) => ({ x: lon * 10, y: -lat * 10 }),
		isMoving: () => map.moving,
		on: (event: string, listener: () => void) => {
			listeners.set(event, listener);
			return { unsubscribe: () => listeners.delete(event) };
		}
	};
	const chooser = new StationChooser(map as unknown as GlobeMap, stations);
	onTestFinished(() => chooser.stop());
	return {
		chooser,
		listeners,
		chosen: () => chooser.chosen?.stations.map(({ name }) => name),
		/** From `movestart` on. With `goesOn` another movement of the map is still under way. */
		start: () => {
			map.moving = true;
			listeners.get('movestart')?.();
			listeners.get('move')?.();
		},
		end: ({ goesOn = false } = {}) => {
			map.moving = goesOn;
			listeners.get('moveend')?.();
		}
	};
}

function point(type: string, [x, y]: readonly [number, number], more: PointerEventInit = {}): void {
	globe.dispatchEvent(
		new PointerEvent(type, {
			...{ bubbles: true, isPrimary: true, pointerType: 'mouse' },
			...{ clientX: x, clientY: y, ...more }
		})
	);
}
const moveMouse = (to: readonly [number, number], more?: PointerEventInit) =>
	point('pointermove', to, more);
const leave = () => point('pointerleave', NOWHERE);
/** Long enough to choose, with the frames before and after. */
const rest = () => vi.advanceTimersByTime(150);
const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key }));

function tap(at: readonly [number, number], during?: () => void): void {
	const finger = { pointerType: 'touch' };
	point('pointerdown', at, finger);
	during?.();
	point('click', at, finger);
}

/** Rests the mouse on Kastrup, so that it is chosen. */
function openAtKastrup() {
	const opened = open();
	moveMouse(KASTRUP);
	rest();
	expect(opened.chosen()).toEqual(['Kastrup']);
	return opened;
}

test('a station is chosen when the mouse has rested on it for 100 ms, and at most 100 ms later', () => {
	const { chosen } = open();
	moveMouse(KASTRUP);

	vi.advanceTimersByTime(99);
	expect(chosen()).toBeUndefined();

	vi.advanceTimersByTime(101);
	expect(chosen()).toEqual(['Kastrup']);
});

test('a slow search is a part of the 100 ms', () => {
	const { chosen } = open();
	search.mockImplementationOnce(function (this: StationFinder, ...args) {
		vi.advanceTimersByTime(60);
		return this.nearest(...args);
	});
	moveMouse(KASTRUP);

	vi.advanceTimersByTime(130);

	expect(chosen()).toEqual(['Kastrup']);
});

test('the mouse may move while it rests, as long as the nearest station stays the same', () => {
	const { chosen } = open();
	for (const x of [44, 48, 52]) {
		moveMouse([x, 50]);
		vi.advanceTimersByTime(30);
	}
	// These movements neither shorten the time nor begin it again.
	expect(chosen()).toBeUndefined();

	moveMouse([56, 50]);
	vi.advanceTimersByTime(40);

	expect(chosen()).toEqual(['Kastrup']);
});

test('sweeping over stations chooses none, however many there are', () => {
	const { chosen } = openAtKastrup();
	for (let i = 0; i < 50; i++) {
		moveMouse(i % 2 ? KASTRUP : ROSKILDE);
		vi.advanceTimersByTime(90);
		expect(chosen()).toEqual(['Kastrup']);
	}
});

test('a mouse that leaves in the moment in which its time is over chooses nothing', () => {
	const { chosen } = open();
	moveMouse(KASTRUP);
	// The time is over, but the last look at the place of the mouse is still to come.
	vi.advanceTimersToNextTimer();
	vi.advanceTimersToNextTimer();
	expect(vi.getTimerCount()).toBe(1);

	moveMouse(NOWHERE);
	rest();

	expect(chosen()).toBeUndefined();
});

test('however often the mouse moves, there is one search in a frame, at the last place', () => {
	open();
	for (const x of [10, 20, 30, 50]) moveMouse([x, 50]);
	expect(search).not.toHaveBeenCalled();

	vi.advanceTimersToNextFrame();

	expect(search.mock.calls.map(([place]) => place)).toEqual([{ x: 50, y: 50 }]);
});

test('the last station stays when the mouse goes to an empty place or off the globe', () => {
	const { chosen } = openAtKastrup();
	moveMouse(NOWHERE);
	rest();
	expect(chosen()).toEqual(['Kastrup']);

	moveMouse(ROSKILDE);
	vi.advanceTimersByTime(60);
	leave();
	rest();
	expect(chosen()).toEqual(['Kastrup']);
});

test('while the globe moves nothing is chosen, and afterwards only once the mouse moves again', () => {
	const { chosen, start, end } = openAtKastrup();
	moveMouse(ROSKILDE);
	vi.advanceTimersByTime(60);
	start();
	rest();
	moveMouse([51, 91]);
	rest();
	expect(chosen()).toEqual(['Kastrup']);

	end();
	rest();
	// Some browsers report a mouse again that stands still.
	moveMouse([51, 91]);
	rest();
	expect(chosen()).toEqual(['Kastrup']);

	moveMouse([51, 90]);
	rest();
	expect(chosen()).toEqual(['Roskilde']);
});

test('the end of one movement does not count while another one goes on', () => {
	const { chosen, start, end } = open();
	start();
	end({ goesOn: true });
	moveMouse(KASTRUP);
	rest();
	expect(chosen()).toBeUndefined();

	end();
	moveMouse([51, 50]);
	rest();
	expect(chosen()).toEqual(['Kastrup']);
});

test('stations that arrive while the globe moves wait for its end', () => {
	const { chosen, end } = open({ moving: true });
	moveMouse(KASTRUP);
	rest();
	expect(chosen()).toBeUndefined();

	end();
	moveMouse([51, 50]);
	rest();
	expect(chosen()).toEqual(['Kastrup']);
});

test.each([
	['a mouse with a button held', { buttons: 1 }],
	['a finger that moves', { pointerType: 'touch' }]
])('%s chooses nothing', (_, event) => {
	const { chosen } = open();

	moveMouse(KASTRUP, event);
	rest();

	expect(chosen()).toBeUndefined();
	expect(search).not.toHaveBeenCalled();
});

test.each<[string, (chooser: StationChooser) => void]>([
	['Escape', () => press('Escape')],
	['the button', (chooser) => chooser.close()]
])('what %s closes stays closed until the mouse has left it', (_, close) => {
	const { chooser, chosen, start, end } = openAtKastrup();
	close(chooser);
	expect(chosen()).toBeUndefined();

	moveMouse([52, 52]);
	rest();
	expect(chosen()).toBeUndefined();
	// A second time changes nothing.
	close(chooser);
	moveMouse([51, 51]);
	rest();
	expect(chosen()).toBeUndefined();
	// Nor does a globe that is turned while the mouse holds this place.
	start();
	end();
	moveMouse([50, 51]);
	rest();
	expect(chosen()).toBeUndefined();

	moveMouse(NOWHERE);
	vi.advanceTimersToNextFrame();
	moveMouse(KASTRUP);
	rest();
	expect(chosen()).toEqual(['Kastrup']);
});

test('after closing, another station is chosen as usual, and then the closed one', () => {
	const { chooser, chosen } = openAtKastrup();
	chooser.close();

	moveMouse(ROSKILDE);
	rest();
	expect(chosen()).toEqual(['Roskilde']);
	moveMouse(KASTRUP);
	rest();
	expect(chosen()).toEqual(['Kastrup']);
});

test.each([
	['beside the globe', leave],
	['on an empty place', () => moveMouse(NOWHERE)]
])('a station that is closed with the mouse %s can be chosen again at once', (_, go) => {
	const { chooser, chosen } = openAtKastrup();
	go();
	rest();
	chooser.close();

	moveMouse(KASTRUP);
	rest();

	expect(chosen()).toEqual(['Kastrup']);
});

test('other keys close nothing', () => {
	const { chosen } = openAtKastrup();

	press('Enter');

	expect(chosen()).toEqual(['Kastrup']);
});

test('a tap chooses at once, also a little beside the point, and a tap elsewhere closes', () => {
	const { chosen } = open();
	tap([50, 30]);
	expect(chosen()).toEqual(['Kastrup']);
	tap([51, 91]);
	expect(chosen()).toEqual(['Roskilde']);

	tap(NOWHERE);
	expect(chosen()).toBeUndefined();
});

test('a finger that turns the globe or stops it neither chooses nor closes', () => {
	const { chosen, start, end } = open();
	const turn = () => {
		start();
		end();
	};
	tap(KASTRUP, turn);
	expect(chosen()).toBeUndefined();

	tap(KASTRUP);
	tap(NOWHERE, turn);
	expect(chosen()).toEqual(['Kastrup']);

	start();
	tap(NOWHERE, end);
	expect(chosen()).toEqual(['Kastrup']);
});

test('two fingers choose nothing', () => {
	const { chosen } = open();

	tap(KASTRUP, () => point('pointerdown', ROSKILDE, { pointerType: 'touch', isPrimary: false }));

	expect(chosen()).toBeUndefined();
});

test('a click of the mouse changes nothing', () => {
	const { chosen } = open();
	point('pointerdown', KASTRUP);
	point('click', KASTRUP);
	expect(chosen()).toBeUndefined();
});

test('after its end it listens to nothing and has no timer', () => {
	const { chooser, chosen, listeners } = openAtKastrup();
	moveMouse(ROSKILDE);
	vi.advanceTimersToNextFrame();
	moveMouse([51, 90]);
	expect(vi.getTimerCount()).toBe(2);

	chooser.stop();

	expect(vi.getTimerCount()).toBe(0);
	expect(listeners.size).toBe(0);
	moveMouse([50, 88]);
	tap(ROSKILDE);
	press('Escape');
	expect(vi.getTimerCount()).toBe(0);
	expect(chosen()).toEqual(['Kastrup']);
});
