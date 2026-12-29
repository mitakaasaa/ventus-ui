// @vitest-environment jsdom
// When a station is searched for, on a stand-in for the map. What is seen of it is tested in
// tests/browser/station-card.browser.ts.
import { render, screen } from '@testing-library/svelte';
import type { Map as GlobeMap } from 'maplibre-gl';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, test, vi, type MockInstance } from 'vitest';
import { Language, languageContext } from '../i18n';
import type { Network } from '../network/types';
import CardPopover from './CardPopover.svelte';
import { StationFinder } from './pointing';

const network: Network = {
	read_at: '2026-12-29T12:00:00.000Z',
	sources: {},
	stations: [
		{ station: 'dmi-1', name: 'Kastrup', source: 'dmi', lat: -5, lon: 5, status: 'ok' },
		{ station: 'dmi-2', name: 'Roskilde', source: 'dmi', lat: -7, lon: 5.5, status: 'ok' }
	]
};
let search: MockInstance<StationFinder['nearest']>;
let frames: (() => void)[] = [];

beforeEach(() => {
	search = vi.spyOn(StationFinder.prototype, 'nearest');
	vi.stubGlobal('requestAnimationFrame', (draw: () => void) => frames.push(draw));
	vi.stubGlobal('cancelAnimationFrame', vi.fn());
	vi.stubGlobal(
		'ResizeObserver',
		class {
			observe() {}
			disconnect() {}
		}
	);
});
afterEach(() => {
	frames = [];
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

async function nextFrame(): Promise<void> {
	for (const draw of frames.splice(0)) draw();
	await tick();
}

/** A map on which a degree is 10 pixels, so that Kastrup is at 50, 50 and Roskilde at 55, 70. */
function open() {
	const canvas = document.body.appendChild(document.createElement('div'));
	// jsdom does no layout. Without a height the globe would have no horizon.
	Object.defineProperty(canvas, 'clientHeight', { value: 100 });
	const listeners: Record<string, () => void> = {};
	const map = {
		moving: false,
		getCanvasContainer: () => canvas,
		getContainer: () => canvas,
		getCenter: () => ({ lng: 0, lat: 0 }),
		getZoom: () => 0,
		getVerticalFieldOfView: () => 36,
		project: ([lon, lat]: [number, number]) => ({ x: lon * 10, y: -lat * 10 }),
		isMoving: () => map.moving,
		on: (event: string, listener: () => void) => {
			listeners[event] = listener;
			return { unsubscribe: vi.fn() };
		}
	};
	const view = render(CardPopover, {
		props: { map: map as unknown as GlobeMap, network },
		context: languageContext(new Language('en'))
	});
	const moveMouse = (x: number, y: number, more: PointerEventInit = {}) =>
		canvas.dispatchEvent(
			new PointerEvent('pointermove', { pointerType: 'mouse', clientX: x, clientY: y, ...more })
		);
	const finger = (type: string) =>
		canvas.dispatchEvent(
			new PointerEvent(type, {
				...{ pointerType: 'touch', isPrimary: true, bubbles: true },
				...{ clientX: 50, clientY: 50 }
			})
		);
	return { map, fire: (event: string) => listeners[event]?.(), moveMouse, finger, ...view };
}

const card = () => screen.queryByRole('heading', { name: 'Kastrup' });
const shown = () => screen.queryAllByRole('heading').map((name) => name.textContent);

test('however often the mouse moves, there is one search in a frame, at the last place', async () => {
	const { moveMouse } = open();
	for (const x of [10, 20, 30, 50]) moveMouse(x, 50);
	expect(search).not.toHaveBeenCalled();

	await nextFrame();

	expect(search.mock.calls.map(([place]) => place)).toEqual([{ x: 50, y: 50 }]);
	expect(card()).toBeTruthy();
	await nextFrame();
	expect(search).toHaveBeenCalledOnce();
});

test('while the globe moves nothing is searched, afterwards the last place of the mouse is', async () => {
	const { map, fire, moveMouse } = open();
	map.moving = true;
	fire('move');
	moveMouse(20, 50);
	await nextFrame();
	moveMouse(50, 50);
	await nextFrame();
	expect(search).not.toHaveBeenCalled();

	map.moving = false;
	fire('moveend');
	await nextFrame();

	expect(search.mock.calls.map(([place]) => place)).toEqual([{ x: 50, y: 50 }]);
	expect(card()).toBeTruthy();
});

test('the end of a movement does not open a card if the mouse has stood still', async () => {
	const { fire, moveMouse } = open();
	moveMouse(50, 50);
	await nextFrame();
	expect(card()).toBeTruthy();

	fire('move');
	fire('moveend');
	await nextFrame();

	expect(card()).toBeNull();
});

test('a station on the way to the card opens only if the mouse rests on it', async () => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	// jsdom does no layout: the card stands to the right of Kastrup.
	const box = { offsetLeft: 66, offsetTop: -50, offsetWidth: 336, offsetHeight: 200 };
	for (const [side, value] of Object.entries(box)) {
		vi.spyOn(HTMLElement.prototype, side as keyof typeof box, 'get').mockReturnValue(value);
	}
	const { moveMouse } = open();
	moveMouse(50, 50);
	await nextFrame();
	expect(shown()).toEqual(['Kastrup']);

	for (const [x, y] of [
		[54, 66],
		[55, 70],
		[56, 74]
	] as const) {
		moveMouse(x, y);
		await nextFrame();
		vi.advanceTimersByTime(40);
		await tick();
		expect(shown()).toEqual(['Kastrup']);
	}

	vi.advanceTimersByTime(20);
	await tick();
	expect(shown()).toEqual(['Roskilde']);
});

test.each([
	['a mouse with a button held', { buttons: 1 }],
	['a finger that moves', { pointerType: 'touch' }]
])('%s searches nothing', async (_, event) => {
	const { moveMouse } = open();

	moveMouse(50, 50, event);
	await nextFrame();

	expect(search).not.toHaveBeenCalled();
});

test('a finger that has turned the globe opens nothing, although the browser reports a click', async () => {
	const { fire, finger } = open();
	finger('pointerdown');
	fire('move');
	finger('click');
	await tick();
	expect(card()).toBeNull();

	finger('pointerdown');
	finger('click');
	await tick();
	expect(card()).toBeTruthy();
});

test('leaving the page before the next frame searches nothing', async () => {
	const { moveMouse, unmount } = open();
	moveMouse(50, 50);

	unmount();

	expect(cancelAnimationFrame).toHaveBeenCalledWith(1);
	moveMouse(50, 50);
	expect(frames).toHaveLength(1);
});
