// With the real MapLibre and its pixels: tests/browser/names-behind.browser.ts.
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { drawOnlyWholeNames, isInsideEdge } from './whole-names';

afterEach(() => void vi.restoreAllMocks());

// The globe has a radius of 325.9 pixels, and the camera is 1,200 away: the edge is 262.3 from the middle.
const CAMERA = { width: 1280, height: 800, zoom: 2, center: { lat: 0 } };

test.each([
	['around the middle', [-50, -10, 50, 10], true],
	['just inside on the right', [200, -10, 262, 10], true],
	['just outside on the right', [200, -10, 263, 10], false],
	['with only its corners outside', [200, -20, 262, 20], false],
	['just inside on the left', [-262, -10, -200, 10], true],
	['just outside on the left', [-263, -10, -200, 10], false],
	['just inside at the top', [-50, -257, 50, -240], true],
	['just outside at the top', [-50, -258, 50, -240], false],
	['just inside at the bottom', [-50, 240, 50, 257], true],
	['just outside at the bottom', [-50, 240, 50, 258], false],
	['outside alone', [300, 300, 400, 320], false],
	['larger than the globe', [-300, -10, 300, 10], false]
] as const)('a box %s', (_where, box, inside) => {
	expect(isInsideEdge(box, 1, CAMERA as never)).toBe(inside);
});

test('a box that grows does so to all sides', () => {
	expect(isInsideEdge([200, -10, 240, 10], 2, CAMERA as never)).toBe(true);
	expect(isInsideEdge([200, -10, 240, 10], 2.2, CAMERA as never)).toBe(false);
	expect(isInsideEdge([-240, -10, -200, 10], 2.2, CAMERA as never)).toBe(false);
});

test('a smaller globe has less room', () => {
	const box = [200, -10, 262, 10] as const;
	expect(isInsideEdge(box, 1, { ...CAMERA, zoom: 1.9 } as never)).toBe(false);
	// At the same level the globe is larger further from the equator.
	expect(isInsideEdge(box, 1, { ...CAMERA, zoom: 1.9, center: { lat: 40 } } as never)).toBe(true);
});

/** Stands in for the part of MapLibre that looks for room. It says yes to every box, unless told otherwise. */
const standIn = () =>
	class {
		readonly projectedCamera = CAMERA;
		// Boxes are given from a corner that is 100 pixels to the left of the map and above it.
		readonly screenRightBoundary = 1380;
		calls = 0;
		placeCollisionBox(box: number[], placeable: boolean) {
			this.calls++;
			return { box, placeable, offscreen: false, occluded: !placeable };
		}
	};

let Index: ReturnType<typeof standIn>;
beforeEach(() => void (Index = standIn()));

const mapWith = (collisionIndex: object) => ({ style: { placement: { collisionIndex } } }) as never;

/** Asks for the room of a box, in pixels from the middle of the map, on a tile of this level. */
function place(index: InstanceType<typeof Index>, box: number[], level = 2, hasRoom = true) {
	const fromCorner = box.map((at, i) => at + (i % 2 === 0 ? 740 : 500));
	const ask = index.placeCollisionBox as (...given: unknown[]) => object;
	return { ...ask.call(index, fromCorner, hasRoom, 1, { overscaledZ: level }), box: undefined };
}

test('there is no room for a name that reaches beyond the edge, in this frame and all later ones', () => {
	drawOnlyWholeNames(mapWith(new Index()));

	for (const index of [new Index(), new Index()]) {
		expect(place(index, [200, -10, 262, 10])).toMatchObject({ placeable: true, occluded: false });
		expect(place(index, [200, -10, 264, 10])).toMatchObject({ placeable: false, occluded: false });
		expect(place(index, [200, 200, 262, 220])).toMatchObject({ placeable: false });
	}
});

test('a name for which MapLibre has no room gets none', () => {
	drawOnlyWholeNames(mapWith(new Index()));

	expect(place(new Index(), [0, 0, 10, 10], 2, false)).toMatchObject({
		placeable: false,
		occluded: true
	});
});

test('a name from a tile of a lower level needs room for the size in which it is drawn', () => {
	drawOnlyWholeNames(mapWith(new Index()));
	const index = Object.assign(new Index(), { projectedCamera: { ...CAMERA, zoom: 3 } });

	// The edge is 451.3 pixels from the middle. MapLibre expects 14.4 and 13.2 pixels high letters.
	expect(place(index, [360, -10, 448, 10], 2)).toMatchObject({ placeable: true });
	expect(place(index, [360, -10, 448, 10], 1)).toMatchObject({ placeable: false });
	expect(place(index, [360, -10, 446, 10], 1)).toMatchObject({ placeable: true });
});

test('a second map on the page changes nothing more', () => {
	drawOnlyWholeNames(mapWith(new Index()));
	const once = Index.prototype.placeCollisionBox;

	drawOnlyWholeNames(mapWith(new Index()));

	expect(Index.prototype.placeCollisionBox).toBe(once);
});

test.each([
	['without this part', {}],
	['with another one', { placement: { collisionIndex: new (class Other {})() } }]
])('a MapLibre %s is reported and left alone', (_kind, style) => {
	const log = vi.spyOn(console, 'error').mockImplementation(() => {});

	drawOnlyWholeNames({ style } as never);

	expect(log).toHaveBeenCalledExactlyOnceWith(
		expect.objectContaining({ message: expect.stringContaining('whole-names.ts') as string })
	);
	expect(Object.prototype).not.toHaveProperty('placeCollisionBox');
});
