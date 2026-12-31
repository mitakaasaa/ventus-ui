import { expect, test } from 'vitest';
import {
	edgeRadius,
	FIRST_CENTER,
	firstZoom,
	furthestLatitude,
	globeRadius,
	horizonAngle,
	isWholeGlobeVisible,
	lowestZoom
} from './view';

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

test('the globe has the same size at a lower level further from the equator', () => {
	// At level 0 the equator is as long as the world is wide: 512 pixels.
	expect(globeRadius(0, 0)).toBeCloseTo(512 / (2 * Math.PI));
	expect(globeRadius(3, 0)).toBeCloseTo(8 * globeRadius(0, 0));
	expect(globeRadius(lowestZoom(3, 60), 60)).toBeCloseTo(globeRadius(3, 0));
});

// That MapLibre stops at the same latitudes is tested in tests/browser/flywheel.browser.ts.
test('the middle can reach the pole until the area without a map is larger than the window', () => {
	// The area beyond 85.05 degrees is as wide as half the window when the radius is 4,631 pixels.
	expect(furthestLatitude(480, 1280, 800)).toBe(90);
	expect(furthestLatitude(4_600, 1280, 800)).toBe(90);
	expect(furthestLatitude(4_600, 1280, 700)).toBeLessThan(90);
	const larger = [4_700, 9_000, 18_000].map((radius) => furthestLatitude(radius, 1280, 800));
	expect(larger).toEqual(larger.toSorted((a, b) => b - a));
	expect(larger[2]).toBeGreaterThan(85.051129);
	expect(furthestLatitude(18_600, 1280, 800)).toBe(85.051129);
	expect(furthestLatitude(1e6, 1280, 800)).toBe(85.051129);
});

test('less of a larger globe is in sight, and never half of it', () => {
	const degrees = (radius: number) => (horizonAngle(radius, 800) * 180) / Math.PI;
	expect(degrees(1)).toBeGreaterThan(87);
	expect(degrees(1)).toBeLessThan(90);
	// Seen from as high above the ground as its radius, the horizon is 60 degrees away.
	expect(degrees(400 / Math.tan((36.87 * Math.PI) / 360))).toBeCloseTo(60);
	expect(degrees(100_000)).toBeLessThan(10);
});

test('the edge of the first view is where nine tenths of the window end', () => {
	for (const [width, height] of [
		[1920, 1080],
		[360, 640]
	] as const) {
		const radius = globeRadius(firstZoom(width, height), FIRST_CENTER[1]);
		expect(edgeRadius(radius, height)).toBeCloseTo(0.45 * Math.min(width, height));
	}
});

test('the edge is nearer to the middle than the radius of the globe', () => {
	// The camera is 400 / tan(18.435 degrees) = 1,200 pixels away. For a radius of 1,600 the triangle
	// to the edge has the sides 2,800 and 1,600: 1,200 * 1,600 / sqrt(2,800² - 1,600²).
	expect(edgeRadius(1_600, 800)).toBeCloseTo(835.6, 0);
	expect(edgeRadius(0, 800)).toBe(0);
	expect(edgeRadius(1, 800)).toBeCloseTo(1, 2);
	expect(edgeRadius(1, 0)).toBe(0);
});

// From a camera 1,200 pixels away, a globe whose edge is 400 pixels from the middle has the radius
// 1,200 * s / (1 - s) with s = 400 / sqrt(400² + 1,200²): 555.0 pixels, level 2.768 at the equator.
// For a window of 360 x 640 the same with 960 and 180 gives 216.9 pixels and level 1.412.
test.each([
	[1280, 800, 2.768, 'the height'],
	[800, 800, 2.768, 'both sides'],
	[360, 640, 1.412, 'the width']
])(
	'in a window of %i x %i the whole globe is visible up to level %f: %s',
	(width, height, level) => {
		expect(isWholeGlobeVisible(width, height, level - 0.001, 0)).toBe(true);
		expect(isWholeGlobeVisible(width, height, level + 0.001, 0)).toBe(false);
	}
);

test.each([60, -60])(
	'around latitude %i the same globe is visible up to one level lower',
	(latitude) => {
		expect(isWholeGlobeVisible(1280, 800, 1.767, latitude)).toBe(true);
		expect(isWholeGlobeVisible(1280, 800, 1.769, latitude)).toBe(false);
	}
);

test.each([
	[1920, 1080],
	[1280, 800],
	[360, 640]
])('the first view in a window of %i x %i shows the whole globe', (width, height) => {
	expect(isWholeGlobeVisible(width, height, firstZoom(width, height), FIRST_CENTER[1])).toBe(true);
});
