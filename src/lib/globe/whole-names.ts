import type { Map as GlobeMap } from 'maplibre-gl';
import { outgrown } from './style';
import { edgeRadius, globeRadius } from './view';

/** Where MapLibre asks for each name whether there is room for it. */
type CollisionIndex = GlobeMap['style']['placement']['collisionIndex'];
type Camera = Pick<CollisionIndex['projectedCamera'], 'height' | 'zoom' | 'center'>;

/**
 * Whether a box lies inside of the edge of the globe with all its corners. It is given in pixels from the
 * middle of the map, as left, top, right and bottom. Before that it grows by this factor around its middle.
 */
export function isInsideEdge(
	[left, top, right, bottom]: readonly [number, number, number, number],
	growth: number,
	{ zoom, center, height }: Camera
): boolean {
	// From the middle of the map to the corner that is the furthest from it.
	const x = (Math.abs(left + right) + (right - left) * growth) / 2;
	const y = (Math.abs(top + bottom) + (bottom - top) * growth) / 2;
	return Math.hypot(x, y) <= edgeRadius(globeRadius(zoom, center.lat), height);
}

const changed = new WeakSet<object>();

/**
 * Lets the map draw a name only if the whole name lies on the globe. To be called after the first frame.
 *
 * MapLibre 6.23 only asks whether the place of a name is in front, so the name itself reaches beyond the edge.
 * It has no setting for that, and what can be set for a name, such as its opacity, would have to be calculated
 * anew for all names in every frame. So this adds one condition to those by which MapLibre decides anyway
 * whether a name has room, see `placeCollisionBox` in its `collision_index.ts`.
 */
export function drawOnlyWholeNames(map: GlobeMap): void {
	// Every frame has an index of its own, but all of them share this.
	const shared = Object.getPrototypeOf(map.style.placement?.collisionIndex ?? {}) as CollisionIndex;
	if (changed.has(shared)) return;
	const { placeCollisionBox } = shared;
	if (typeof placeCollisionBox !== 'function') {
		console.error(new Error('MapLibre places names in a new way: see whole-names.ts'));
		return;
	}
	changed.add(shared);
	shared.placeCollisionBox = function (this: CollisionIndex, ...given) {
		const placed = placeCollisionBox.apply(this, given);
		if (!placed.placeable) return placed;
		const { width, height, zoom } = this.projectedCamera;
		// The box is given from a corner that lies outside of the map by this much.
		const outside = this.screenRightBoundary - width;
		const [x, y] = [outside + width / 2, outside + height / 2];
		const [left = NaN, top = NaN, right = NaN, bottom = NaN] = placed.box;
		const growth = outgrown(given[3].overscaledZ, zoom);
		const box = [left - x, top - y, right - x, bottom - y] as const;
		return isInsideEdge(box, growth, this.projectedCamera)
			? placed
			: { ...placed, placeable: false };
	};
}
