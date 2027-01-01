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
/** Whether the window is so narrow that the station opens over the globe. */
let isNarrow: boolean;

beforeEach(() => {
	vi.useFakeTimers({
		toFake: [
			...(['setTimeout', 'clearTimeout', 'performance'] as const),
			...(['requestAnimationFrame', 'cancelAnimationFrame'] as const)
		]
	});
	isNarrow = false;
	vi.stubGlobal('matchMedia', (query: string) => {
		expect(query).toBe('(width < 40rem)');
		return { matches: isNarrow };
	});
	search = vi.spyOn(StationFinder.prototype, 'nearest');
	globe = document.body.appendChild(document.createElement('div'));
	// jsdom does no layout. Without a height the globe would have no horizon.
	Object.defineProperty(globe, 'clientHeight', { value: 100 });
});
afterEach(() => {
	globe.remove();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

/** A map on which a degree is 10 pixels. */
function open({ moving = false } = {}) {
	const listeners = new Map<string, (event: { originalEvent?: Event }) => void>();
	const map = {
		moving,
		zooming: false,
		middle: { lng: 0, lat: 0 },
		getCanvasContainer: () => globe,
		getContainer: () => globe,
		getCenter: () => map.middle,
		getZoom: () => 0,
		getVerticalFieldOfView: () => 36,
		project: ([lon, lat]: [number, number]) => ({
			x: (lon - map.middle.lng) * 10,
			y: (map.middle.lat - lat) * 10
		}),
		isMoving: () => map.moving,
		isZooming: () => map.zooming,
		on: (event: string, listener: (event: { originalEvent?: Event }) => void) => {
			listeners.set(event, listener);
			return { unsubscribe: () => listeners.delete(event) };
		}
	};
	const flywheel = { turned: false };
	const chooser = new StationChooser(map as unknown as GlobeMap, flywheel, stations);
	onTestFinished(() => chooser.stop());
	const fire = (type: string, originalEvent?: Event) => listeners.get(type)?.({ originalEvent });
	return {
		chooser,
		listeners,
		flywheel,
		fire,
		chosen: () => chooser.chosen?.stations.map(({ name }) => name),
		/** From `movestart` on, as by the arrow keys. */
		start: () => {
			map.moving = true;
			fire('movestart');
			fire('move');
		},
		/** The same by a hand, as the flywheel does it. */
		turn: () => {
			map.moving = true;
			fire('movestart');
			fire('dragstart');
			fire('move');
			fire('drag');
		},
		/** A zoom after which the middle of the map is at this longitude. */
		zoom: (lng: number, cause?: Event) => {
			map.moving = map.zooming = true;
			fire('movestart', cause);
			fire('zoomstart', cause);
			map.middle = { lng, lat: 0 };
			fire('move', cause);
		},
		/** With `goesOn` another movement of the map is still under way. */
		end: ({ goesOn = false } = {}) => {
			map.moving = goesOn;
			map.zooming = false;
			fire('moveend');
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
/** Long enough to choose, with the frames before and after, and shorter than a station stays. */
const rest = () => vi.advanceTimersByTime(100);
/** Long enough to empty the panel, with the frames before and after. */
const stayAway = () => vi.advanceTimersByTime(200);
const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key }));

interface Press {
	readonly by?: 'mouse' | 'touch';
	/** What happens between pressing and letting go. */
	readonly during?: () => void;
	/** What happens between letting go and the click. */
	readonly beforeClick?: () => void;
}

function click(
	at: readonly [number, number],
	{ by = 'mouse', during, beforeClick }: Press = {}
): void {
	point('pointerdown', at, { pointerType: by });
	during?.();
	point('pointerup', at, { pointerType: by });
	beforeClick?.();
	point('click', at, { pointerType: by });
}
const tap = (at: readonly [number, number], more: Omit<Press, 'by'> = {}) =>
	click(at, { ...more, by: 'touch' });

/** Rests the mouse on Kastrup, so that it is shown. */
function openAtKastrup() {
	const opened = open();
	moveMouse(KASTRUP);
	rest();
	expect(opened.chosen()).toEqual(['Kastrup']);
	expect(opened.chooser.isFixed).toBe(false);
	return opened;
}

/** Clicks on Kastrup, so that it is fixed. */
function fixKastrup() {
	const opened = open();
	moveMouse(KASTRUP);
	click(KASTRUP);
	expect(opened.chosen()).toEqual(['Kastrup']);
	expect(opened.chooser.isFixed).toBe(true);
	return opened;
}

test('a station is shown when the mouse has rested on it for 50 ms, and at most 100 ms later', () => {
	const { chosen } = open();
	moveMouse(KASTRUP);

	vi.advanceTimersByTime(49);
	expect(chosen()).toBeUndefined();

	vi.advanceTimersByTime(101);
	expect(chosen()).toEqual(['Kastrup']);
});

test('a slow search is a part of the 50 ms', () => {
	const { chosen } = open();
	search.mockImplementationOnce(function (this: StationFinder, ...args) {
		vi.advanceTimersByTime(40);
		return this.nearest(...args);
	});
	moveMouse(KASTRUP);

	vi.advanceTimersByTime(85);

	expect(chosen()).toEqual(['Kastrup']);
});

test('the mouse may move while it rests, as long as the nearest station stays the same', () => {
	const { chosen } = open();
	for (const x of [44, 48, 52]) {
		moveMouse([x, 50]);
		vi.advanceTimersByTime(15);
	}
	// These movements neither shorten the time nor begin it again.
	expect(chosen()).toBeUndefined();

	moveMouse([56, 50]);
	vi.advanceTimersByTime(40);

	expect(chosen()).toEqual(['Kastrup']);
});

test.each([
	['an empty panel', open, undefined],
	['a fixed station', fixKastrup, ['Kastrup']]
])('sweeping over 50 stations without resting does not change %s', (_, begin, expected) => {
	const { chosen } = begin();
	for (let i = 0; i < 50; i++) {
		moveMouse(i % 2 ? KASTRUP : ROSKILDE);
		vi.advanceTimersByTime(40);
		expect(chosen()).toEqual(expected);
	}
});

test('a sweep that begins on a shown station empties the panel once and shows nothing else', () => {
	const { chosen } = openAtKastrup();
	const seen = [];
	for (let i = 0; i < 50; i++) {
		moveMouse([50, i % 2 ? 90 : 130]);
		vi.advanceTimersByTime(20);
		seen.push(chosen()?.[0]);
	}
	const last = seen.lastIndexOf('Kastrup');
	// It stays for 150 ms, and for not more than the time of one rest longer.
	expect((last + 1) * 20).toBeGreaterThanOrEqual(140);
	expect((last + 1) * 20).toBeLessThanOrEqual(220);
	expect(seen.slice(last + 1)).toEqual(Array(50 - last - 1).fill(undefined));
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

test.each([
	['to an empty place', () => moveMouse(NOWHERE)],
	['off the globe', leave]
])('when the mouse goes %s the panel becomes empty after 150 ms', (_, go) => {
	const { chosen } = openAtKastrup();
	vi.advanceTimersByTime(1_000);
	expect(chosen()).toEqual(['Kastrup']);

	go();
	vi.advanceTimersByTime(149);
	expect(chosen()).toEqual(['Kastrup']);

	vi.advanceTimersByTime(51);
	expect(chosen()).toBeUndefined();
});

test.each([20, 90, 110, 130, 145])(
	'nothing flashes when the mouse reaches the neighbour after %i ms',
	(ms) => {
		const { chosen } = openAtKastrup();
		moveMouse(NOWHERE);
		vi.advanceTimersByTime(ms);
		moveMouse(ROSKILDE);

		const seen = [];
		for (let i = 0; i < 100; i++) {
			vi.advanceTimersByTime(1);
			seen.push(chosen()?.[0]);
		}

		expect([...new Set(seen)]).toEqual(['Kastrup', 'Roskilde']);
	}
);

test('a mouse that comes back in time keeps the station, and leaving it again takes as long', () => {
	const { chosen } = openAtKastrup();
	for (let i = 0; i < 5; i++) {
		moveMouse(NOWHERE);
		vi.advanceTimersByTime(120);
		moveMouse([51, 50]);
		vi.advanceTimersByTime(30);
		expect(chosen()).toEqual(['Kastrup']);
	}
});

test('when the globe starts to turn, the panel becomes empty at once, and stays so until the mouse moves', () => {
	const { chosen, start, end } = openAtKastrup();
	start();
	expect(chosen()).toBeUndefined();
	moveMouse([51, 91]);
	rest();
	expect(chosen()).toBeUndefined();

	end();
	rest();
	// Some browsers report a mouse again that stands still.
	moveMouse([51, 91]);
	rest();
	expect(chosen()).toBeUndefined();

	moveMouse([51, 90]);
	rest();
	expect(chosen()).toEqual(['Roskilde']);
});

test('a hand that turns the globe during a zoom empties the panel too', () => {
	const { chosen, zoom, fire } = openAtKastrup();
	zoom(0);
	expect(chosen()).toEqual(['Kastrup']);

	fire('drag');

	expect(chosen()).toBeUndefined();
});

test('a zoom keeps the station as long as it stays under the mouse, without a search', () => {
	const { chosen, zoom, end } = openAtKastrup();
	search.mockClear();
	zoom(0.5);
	stayAway();
	expect(chosen()).toEqual(['Kastrup']);

	// Now it is 15 pixels beside the mouse.
	zoom(1.5);
	vi.advanceTimersByTime(140);
	expect(chosen()).toEqual(['Kastrup']);
	vi.advanceTimersByTime(60);
	expect(chosen()).toBeUndefined();
	expect(search).not.toHaveBeenCalled();
	end();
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

test('a mouse that trembles with a button held keeps the station, and one that leaves it does not', () => {
	const { chosen } = openAtKastrup();
	moveMouse([51, 50], { buttons: 2 });
	stayAway();
	expect(chosen()).toEqual(['Kastrup']);

	moveMouse(ROSKILDE, { buttons: 2 });
	stayAway();
	expect(chosen()).toBeUndefined();
});

test('in a narrow window the mouse shows nothing, and a click opens a station', () => {
	isNarrow = true;
	const { chosen } = open();
	moveMouse(KASTRUP);
	rest();
	expect(chosen()).toBeUndefined();

	click(KASTRUP);
	expect(chosen()).toEqual(['Kastrup']);
	click(NOWHERE);
	expect(chosen()).toBeUndefined();
});

test('a click fixes the station, also before the mouse has rested on it', () => {
	const { chooser, chosen } = open();
	moveMouse(KASTRUP);
	click(KASTRUP);

	expect(chosen()).toEqual(['Kastrup']);
	expect(chooser.isFixed).toBe(true);
});

test('a click on the station that is shown fixes the same one', () => {
	const { chooser } = openAtKastrup();
	const shown = chooser.chosen;

	click(KASTRUP);

	expect(chooser.chosen).toBe(shown);
	expect(chooser.isFixed).toBe(true);
});

test('a fixed station stays while the mouse rests on another, leaves the globe, and while the globe moves', () => {
	const { chooser, chosen, start, turn, zoom, end } = fixKastrup();
	search.mockClear();
	for (const act of [
		() => moveMouse(ROSKILDE),
		() => moveMouse(NOWHERE),
		leave,
		start,
		end,
		turn,
		end,
		() => zoom(50),
		end
	]) {
		act();
		stayAway();
		expect(chosen()).toEqual(['Kastrup']);
		expect(chooser.isFixed).toBe(true);
	}
	// There is nothing to look for.
	expect(search).not.toHaveBeenCalled();
});

test('only a click on another station changes the fixed one', () => {
	const { chooser, chosen } = fixKastrup();

	moveMouse(ROSKILDE);
	click(ROSKILDE);

	expect(chosen()).toEqual(['Roskilde']);
	expect(chooser.isFixed).toBe(true);
});

test('a click on a free place empties the panel, and then pointing shows stations again', () => {
	const { chooser, chosen } = fixKastrup();
	moveMouse(NOWHERE);
	click(NOWHERE);
	expect(chosen()).toBeUndefined();
	expect(chooser.isFixed).toBe(false);

	moveMouse(KASTRUP);
	rest();
	expect(chosen()).toEqual(['Kastrup']);
	expect(chooser.isFixed).toBe(false);
});

test.each(['mouse', 'touch'] as const)('a turn of the globe is no click (%s)', (by) => {
	const { chooser, chosen, flywheel, turn, end } = open();
	const whole = () => {
		turn();
		end();
	};
	// So quick that the map has drawn nothing of it when the click comes.
	const flick: Press = {
		by,
		during: () => (flywheel.turned = true),
		beforeClick: () => (flywheel.turned = false)
	};
	click(KASTRUP, { by, during: whole });
	expect(chosen()).toBeUndefined();
	click(KASTRUP, flick);
	whole();
	expect(chosen()).toBeUndefined();

	click(KASTRUP, { by });
	click(NOWHERE, { by, during: whole });
	click(ROSKILDE, flick);
	click(NOWHERE, flick);
	expect(chosen()).toEqual(['Kastrup']);
	expect(chooser.isFixed).toBe(true);
});

test('a held key that turns the globe again right before or after the click does not take it away', () => {
	const { chooser, chosen, turn, end } = fixKastrup();
	turn();
	click(ROSKILDE, { during: end, beforeClick: turn });
	expect(chosen()).toEqual(['Roskilde']);

	click(KASTRUP, { during: end });
	turn();
	rest();
	expect(chosen()).toEqual(['Kastrup']);
	expect(chooser.isFixed).toBe(true);
});

test('a click while the wheel still zooms is a click', () => {
	const { chooser, chosen, fire, zoom } = open();
	zoom(0, new WheelEvent('wheel'));

	click(KASTRUP, { during: () => fire('move'), beforeClick: () => fire('move') });

	expect(chosen()).toEqual(['Kastrup']);
	expect(chooser.isFixed).toBe(true);
});

test.each(['glide', 'zoom'] as const)(
	'a click that stops a %s empties nothing on a free place, and fixes a station',
	(movement) => {
		const { chooser, chosen, turn, zoom, end } = fixKastrup();
		const move = () => (movement === 'glide' ? turn() : zoom(0, new WheelEvent('wheel')));
		move();
		click(NOWHERE, { during: end });
		expect(chosen()).toEqual(['Kastrup']);
		expect(chooser.isFixed).toBe(true);

		move();
		click(ROSKILDE, { during: end });
		expect(chosen()).toEqual(['Roskilde']);
		expect(chooser.isFixed).toBe(true);

		// Now the globe is at rest.
		click(NOWHERE);
		expect(chosen()).toBeUndefined();
	}
);

test('a double click on a free place zooms and keeps the fixed station', () => {
	const { chooser, chosen, zoom, end } = fixKastrup();
	click(NOWHERE);
	click(NOWHERE);
	expect(chosen()).toBeUndefined();
	zoom(1, new MouseEvent('dblclick'));
	end();

	expect(chosen()).toEqual(['Kastrup']);
	expect(chooser.isFixed).toBe(true);

	// Nothing is left of it for the next zoom.
	click(NOWHERE);
	click(NOWHERE);
	click(NOWHERE);
	zoom(0, new MouseEvent('dblclick'));
	end();
	expect(chosen()).toBeUndefined();
});

test('so does a double tap, but not a later zoom with two fingers', () => {
	const { chosen, zoom, end } = open();
	tap(KASTRUP);
	tap(NOWHERE);
	point('pointerdown', NOWHERE, { pointerType: 'touch' });
	// MapLibre keeps the click of the second tap back.
	zoom(0, new Event('touchend'));
	end();
	expect(chosen()).toEqual(['Kastrup']);

	tap(NOWHERE);
	point('pointerdown', NOWHERE, { pointerType: 'touch' });
	point('pointerdown', ROSKILDE, { pointerType: 'touch', isPrimary: false });
	zoom(0, new Event('touchend'));
	expect(chosen()).toBeUndefined();
});

test.each(['mouse', 'touch'] as const)(
	'a double click that stops the globe keeps the fixed station, but brings back none that was closed (%s)',
	(by) => {
		const { chosen, flywheel, start, turn, zoom, end } = open();
		const doubleClick = () => {
			click(NOWHERE, { by, during: end });
			// The browser gives no click for the second tap.
			if (by === 'mouse') click(NOWHERE, { by });
			else point('pointerdown', NOWHERE, { pointerType: by });
			zoom(0, new Event(by === 'mouse' ? 'dblclick' : 'touchend'));
			end();
		};
		click(KASTRUP, { by });
		turn();
		doubleClick();
		expect(chosen()).toEqual(['Kastrup']);

		const push = () => {
			click(NOWHERE, {
				by,
				during: () => (flywheel.turned = true),
				beforeClick: () => (flywheel.turned = false)
			});
			turn();
		};
		// Moved by a key, by a hand, and at rest again after a hand.
		for (const move of [start, push, () => (push(), end()), () => {}]) {
			click(KASTRUP, { by });
			click(NOWHERE, { by });
			expect(chosen()).toBeUndefined();
			move();
			doubleClick();
			expect(chosen()).toBeUndefined();
		}
	}
);

test('a double click whose second click hits a station fixes that one', () => {
	const { chosen, zoom } = fixKastrup();
	click(NOWHERE);
	click(ROSKILDE);
	zoom(0, new MouseEvent('dblclick'));

	expect(chosen()).toEqual(['Roskilde']);
});

test.each<[string, (chooser: StationChooser) => void]>([
	['Escape', () => press('Escape')],
	['the button', (chooser) => chooser.close()]
])('what %s closes stays closed until the mouse has left it', (_, close) => {
	for (const begin of [openAtKastrup, fixKastrup]) {
		const { chooser, chosen, start, end } = begin();
		close(chooser);
		expect(chosen()).toBeUndefined();
		expect(chooser.isFixed).toBe(false);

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
		chooser.stop();
		leave();
	}
});

test('closing leaves the panel empty also if the mouse is on another station', () => {
	const { chooser, chosen } = fixKastrup();
	moveMouse(ROSKILDE);
	rest();

	chooser.close();
	rest();
	moveMouse([51, 90]);
	rest();

	expect(chosen()).toBeUndefined();
});

test('after closing, another station is shown as usual, and then the closed one', () => {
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
])('a station that is closed with the mouse %s can be shown again at once', (_, go) => {
	const { chooser, chosen } = fixKastrup();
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

test('a tap fixes a station, also a little beside the point, and a tap elsewhere closes', () => {
	const { chooser, chosen } = open();
	tap([50, 30]);
	expect(chosen()).toEqual(['Kastrup']);
	expect(chooser.isFixed).toBe(true);
	tap([51, 91]);
	expect(chosen()).toEqual(['Roskilde']);

	tap(NOWHERE);
	expect(chosen()).toBeUndefined();
});

test('a finger that stops the globe neither chooses nor closes', () => {
	const { chosen, start, end } = open();
	tap(KASTRUP);

	start();
	tap(NOWHERE, { during: end });

	expect(chosen()).toEqual(['Kastrup']);
});

test('two fingers choose nothing', () => {
	const { chosen } = open();

	tap(KASTRUP, {
		during: () => point('pointerdown', ROSKILDE, { pointerType: 'touch', isPrimary: false })
	});

	expect(chosen()).toBeUndefined();
});

test('after its end it listens to nothing and has no timer', () => {
	const { chooser, chosen, listeners } = openAtKastrup();
	moveMouse(ROSKILDE);
	vi.advanceTimersToNextFrame();
	moveMouse([51, 90]);
	// Two for the rest, one for leaving.
	expect(vi.getTimerCount()).toBe(3);

	chooser.stop();

	expect(vi.getTimerCount()).toBe(0);
	expect(listeners.size).toBe(0);
	moveMouse([50, 88]);
	click(ROSKILDE);
	press('Escape');
	expect(vi.getTimerCount()).toBe(0);
	expect(chosen()).toEqual(['Kastrup']);
});
