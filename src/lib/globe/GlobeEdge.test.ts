// @vitest-environment jsdom
// When the line changes, on a stand-in for the map. That it fits the drawn globe is tested in
// tests/browser/globe-edge.browser.ts.
import { render } from '@testing-library/svelte';
import type { Map as GlobeMap } from 'maplibre-gl';
import { tick } from 'svelte';
import { expect, test } from 'vitest';
import GlobeEdge from './GlobeEdge.svelte';
import { firstZoom, levelsBelowEquator } from './view';

const [WIDTH, HEIGHT] = [1280, 800];
const LATITUDE = 48;
const FIRST = firstZoom(WIDTH, HEIGHT);

function open(zoom = FIRST) {
	const view = { width: WIDTH, height: HEIGHT, lat: LATITUDE, zoom };
	const listeners = new Map<string, () => void>();
	const subscribed: string[] = [];
	const map = {
		getCanvas: () => ({ clientWidth: view.width, clientHeight: view.height }),
		getCenter: () => ({ lng: 0, lat: view.lat }),
		getZoom: () => view.zoom,
		on(event: string, listener: () => void) {
			listeners.set(event, listener);
			subscribed.push(event);
			return { unsubscribe: () => listeners.delete(event) };
		}
	} as unknown as GlobeMap;
	const { container, unmount } = render(GlobeEdge, { props: { map } });

	/** The middle and the radius of the line, if there is one. */
	function line(): number[] | undefined {
		const circle = container.querySelector('circle');
		return circle ? ['cx', 'cy', 'r'].map((name) => Number(circle.getAttribute(name))) : undefined;
	}
	/** Draws a frame, and counts the changes of the page. */
	async function draw(change: Partial<typeof view> = {}): Promise<number> {
		let changes = 0;
		const observer = new MutationObserver((all) => void (changes += all.length));
		observer.observe(container, { attributes: true, childList: true, subtree: true });
		Object.assign(view, change);
		listeners.get('render')?.();
		await tick();
		changes += observer.takeRecords().length;
		observer.disconnect();
		return changes;
	}
	return { container, draw, line, listeners, subscribed, unmount };
}

test('the line is there before the next frame, around nine tenths of the first view', () => {
	const [x, y, radius] = open().line() ?? [];
	expect([x, y]).toEqual([640, 400]);
	expect(radius).toBeCloseTo(360, 0);
});

test('it follows a zoom and a new size of the window with the next frame', async () => {
	const { draw, line } = open();

	await draw({ zoom: FIRST - 1 });
	expect(line()?.[2]).toBeLessThan(300);

	await draw({ width: 640, height: 400, zoom: firstZoom(640, 400) });
	const [x, y, radius] = line() ?? [];
	expect([x, y]).toEqual([320, 200]);
	expect(radius).toBeCloseTo(180, 0);
});

test('turning alone changes nothing, although the level depends on the latitude', async () => {
	const { draw } = open();
	const level = FIRST + levelsBelowEquator(LATITUDE);

	expect(await draw()).toBe(0);
	for (const lat of [47.3, 10, 0, -60, -85, -90]) {
		expect(await draw({ lat, zoom: level - levelsBelowEquator(lat) })).toBe(0);
	}
	expect(await draw({ lat: 0, zoom: level + 0.1 })).toBeGreaterThan(0);
});

test('there is no line while the edge is outside of the window', async () => {
	const { draw, line } = open(6);
	expect(line()).toBeUndefined();

	await draw({ zoom: FIRST });
	expect(line()?.[2]).toBeCloseTo(360, 0);
});

test('it is no obstacle for the pointer, nor for screen readers', () => {
	const svg = open().container.querySelector('svg');
	expect(svg?.classList).toContain('pointer-events-none');
	expect(svg?.getAttribute('aria-hidden')).toBe('true');
});

test('it listens once, however often the line changes', async () => {
	const { draw, subscribed } = open();

	for (const zoom of [2.5, 2, 1.5, 1]) expect(await draw({ zoom })).toBeGreaterThan(0);

	expect(subscribed).toEqual(['render']);
});

test('it stops listening when it is removed', () => {
	const { listeners, unmount } = open();
	expect(listeners.size).toBe(1);
	unmount();
	expect(listeners.size).toBe(0);
});
