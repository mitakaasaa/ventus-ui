import { expect, test } from 'vitest';
import { firstZoom, lowestZoom } from './view';

// That the globe really fits, and stops at its lowest level, is tested in the browser.
test('a window of double size shows the globe one level larger', () => {
	expect(firstZoom(1280, 800) - firstZoom(640, 400)).toBeCloseTo(1);
});

test('the shorter side of the window decides', () => {
	expect(firstZoom(1920, 800)).toBe(firstZoom(800, 800));
	expect(firstZoom(360, 640)).toBeLessThan(firstZoom(640, 640));
});

test('the lowest level sinks with the distance from the equator, but not without end', () => {
	expect(lowestZoom(0, 0)).toBeCloseTo(0);
	expect(lowestZoom(1, 60)).toBeCloseTo(0);
	expect(lowestZoom(1, -60)).toBeCloseTo(0);
	expect(lowestZoom(0, 90)).toBe(lowestZoom(0, 86));
});
