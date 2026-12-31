/** The highest zoom level of the globe. */
export const MAX_ZOOM = 12;

/** The middle of the first view, as longitude and latitude: Europe, with a part of Canada in sight. */
export const FIRST_CENTER: [number, number] = [5, 48];

/**
 * How far the globe is tilted, in degrees. Nobody sees it: in the first view nothing moves by more
 * than a tenth of a pixel. But without it MapLibre 6.23 leaves out map tiles in some views, or even all
 * of them. It ends its view at the horizon, in the direction in which the camera is tilted, and for a
 * camera that looks straight down this direction is only a rounding error. See
 * `getIdealNearFarPlaneDistance` in its `frustum.ts`, and tests/browser/globe-views.browser.ts.
 */
export const TILT = 0.01;

/** Of the camera of MapLibre, in radians from the top to the bottom of the window. */
const FIELD_OF_VIEW = (36.87 * Math.PI) / 180;
/** Circumference of the world at zoom level 0, in pixels. */
const WORLD_SIZE = 512;
/** Where the maps of the web end, in degrees. */
export const LAST_LATITUDE = 85.051129;

/**
 * How much lower the zoom level is around this latitude than at the equator, for a globe of the
 * same size. MapLibre counts the levels by the size of what is in the middle, as on a flat map.
 */
export function levelsBelowEquator(latitude: number): number {
	const parallel = Math.cos((Math.min(Math.abs(latitude), LAST_LATITUDE) * Math.PI) / 180);
	return -Math.log2(parallel);
}

/** The lowest zoom level that can be reached around this latitude. `minZoom` holds at the equator. */
export function lowestZoom(minZoom: number, latitude: number): number {
	return minZoom - levelsBelowEquator(latitude);
}

/** The radius of the globe in pixels, at this zoom level with this latitude in the middle of the map. */
export function globeRadius(zoom: number, latitude: number): number {
	return (WORLD_SIZE * 2 ** (zoom + levelsBelowEquator(latitude))) / (2 * Math.PI);
}

/** The area beyond `LAST_LATITUDE` fades out of reach while it grows to this many times the window. */
const POLE_AREA_FADE = 4;

/**
 * How near to a pole the middle of the map can come, for a globe with this radius in pixels. All the
 * way, as long as the area beyond `LAST_LATITUDE` fits into the window. MapLibre stops there: see
 * `getMaxLatitude` in its `camera_constrain.ts`.
 */
export function furthestLatitude(radius: number, width: number, height: number): number {
	const area = 90 - LAST_LATITUDE;
	const areaInWindows = (radius * area * Math.PI) / 180 / (Math.min(width, height) / 2);
	if (areaInWindows <= 1) return 90;
	const left = Math.max(0, (POLE_AREA_FADE - areaInWindows) / (POLE_AREA_FADE - 1));
	return LAST_LATITUDE + (area * left) / areaInWindows;
}

/** From the camera to the middle of the map, in pixels. */
const cameraDistance = (height: number) => height / 2 / Math.tan(FIELD_OF_VIEW / 2);

/** How far one sees from the middle of a map of this height, as an angle at the middle of the globe. */
export function horizonAngle(radius: number, height: number): number {
	return Math.acos(radius / (radius + cameraDistance(height)));
}

/**
 * How far the edge of the globe is from the middle of a map of this height, in pixels. It is less than
 * the radius of the globe, because the camera is so near that it sees less than half of it.
 */
export function edgeRadius(radius: number, height: number): number {
	const distance = cameraDistance(height);
	// The line of sight touches the globe there: distance * radius / sqrt((radius + distance)² - radius²).
	return radius * Math.sqrt(distance / (2 * radius + distance));
}

/** Whether all of the globe is inside of a map of this size, with this latitude in its middle. */
export function isWholeGlobeVisible(
	width: number,
	height: number,
	zoom: number,
	latitude: number
): boolean {
	return 2 * edgeRadius(globeRadius(zoom, latitude), height) <= Math.min(width, height);
}

/** The zoom level at which the whole globe is in sight and fills nine tenths of the window. */
export function firstZoom(width: number, height: number): number {
	const wanted = 0.45 * Math.min(width, height);
	// The camera is so near that it sees less than half of the globe. Its line of sight to the edge
	// touches the globe, so that sine = radius / (distance + radius).
	const distance = cameraDistance(height);
	const sine = wanted / Math.hypot(wanted, distance);
	const radius = (distance * sine) / (1 - sine);
	return Math.log2((2 * Math.PI * radius) / WORLD_SIZE) - levelsBelowEquator(FIRST_CENTER[1]);
}
