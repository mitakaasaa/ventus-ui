// @vitest-environment jsdom
// On a stand-in for the map. That the ring lies on the point as drawn is tested in
// tests/browser/station-mark.browser.ts.
import { render } from '@testing-library/svelte';
import type { Map as GlobeMap } from 'maplibre-gl';
import { expect, test, vi } from 'vitest';
import StationMark from './StationMark.svelte';

/** A map on which a degree is 10 pixels. It can be turned, and has nothing that asks for a frame. */
function open({ place = { lon: 5, lat: -5 }, isFixed = false } = {}) {
	const map = {
		middle: { lng: 0, lat: 0 },
		draw: undefined as (() => void) | undefined,
		getContainer: () => ({ clientWidth: 100, clientHeight: 100 }),
		getCenter: () => map.middle,
		getZoom: () => 0,
		getVerticalFieldOfView: () => 36,
		project: vi.fn(([lon, lat]: [number, number]) => ({
			x: (lon - map.middle.lng) * 10,
			y: (map.middle.lat - lat) * 10
		})),
		on: (event: string, listener: () => void) => {
			expect(event).toBe('render');
			map.draw = listener;
			return { unsubscribe: () => (map.draw = undefined) };
		}
	};
	const view = render(StationMark, { props: { map: map as unknown as GlobeMap, place, isFixed } });
	const ring = view.container.querySelector('svg');
	if (!ring) throw new Error('no ring');
	return { map, ring, ...view };
}

test('the ring is at its place from the start, and moves when the map is drawn', () => {
	const { map, ring } = open();
	expect(ring.style.transform).toBe('translate(50px, 50px)');
	expect(ring.style.visibility).toBe('visible');

	map.middle = { lng: 2, lat: 1 };
	expect(ring.style.transform).toBe('translate(50px, 50px)');
	map.draw?.();

	expect(ring.style.transform).toBe('translate(30px, 60px)');
});

test('behind the globe the ring is not visible, and it comes back with its point', () => {
	const { map, ring } = open();
	map.middle = { lng: 185, lat: 5 };
	map.draw?.();
	expect(ring.style.visibility).toBe('hidden');

	map.middle = { lng: 0, lat: 0 };
	map.draw?.();
	expect(ring.style.visibility).toBe('visible');
});

test('another place moves the ring at once', async () => {
	const { ring, rerender } = open();

	await rerender({ place: { lon: 1, lat: -2 } });

	expect(ring.style.transform).toBe('translate(10px, 20px)');
});

test('the ring of a fixed station has another shape and glows, at the same place', async () => {
	const { map, ring, rerender } = open();
	const look = () => [ring.querySelector('path')?.getAttribute('d'), ring.classList.value];
	const [shape, classes] = look();
	expect(classes).not.toContain('shadow-glow');

	await rerender({ isFixed: true });

	expect(look()[0]).not.toBe(shape);
	expect(look()[1]).toContain('shadow-glow');
	expect(ring.style.transform).toBe('translate(50px, 50px)');
	map.middle = { lng: 2, lat: 1 };
	map.draw?.();
	expect(ring.style.transform).toBe('translate(30px, 60px)');
});

test('without the ring nothing listens to the map', () => {
	const { map, unmount } = open();
	expect(map.draw).toBeDefined();

	unmount();

	expect(map.draw).toBeUndefined();
});
