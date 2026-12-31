import type { Map as GlobeMap } from 'maplibre-gl';
import type { Station } from '../network/types';

/** In pixels from the top left corner of the map. */
export interface ScreenPoint {
	readonly x: number;
	readonly y: number;
}

/** A point on the globe, in degrees. */
export interface GlobePoint {
	readonly lon: number;
	readonly lat: number;
}

/** A point on the globe with all stations that have exactly its coordinates. */
export interface StationPlace extends GlobePoint {
	readonly stations: Station[];
}

type View = Pick<GlobeMap, 'getCenter' | 'getZoom' | 'getVerticalFieldOfView' | 'project'> & {
	getContainer(): { readonly clientWidth: number; readonly clientHeight: number };
};

/** Circumference of the world at zoom level 0, in pixels. */
const WORLD_SIZE = 512;

const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** The place on a globe of radius 1. */
function onUnitGlobe(lon: number, lat: number): [x: number, y: number, z: number] {
	const [east, north] = [radians(lon), radians(lat)];
	return [Math.cos(north) * Math.cos(east), Math.cos(north) * Math.sin(east), Math.sin(north)];
}

/**
 * The cosine of the angle between the middle of the view and the horizon. The line of sight touches
 * the globe there, so that cosine = radius / (radius + distance of the camera from the globe).
 * This holds for a globe that is not tilted. The tilt of ours, `TILT`, changes it by less than 0.01°.
 */
function horizon(map: View): number {
	const halfHeight = map.getContainer().clientHeight / 2;
	const distance = halfHeight / Math.tan(radians(map.getVerticalFieldOfView()) / 2);
	// MapLibre counts the zoom levels by the size of what is in the middle, as on a flat map.
	const parallel = Math.cos(radians(map.getCenter().lat));
	const radius = (WORLD_SIZE * 2 ** map.getZoom()) / (2 * Math.PI) / parallel;
	return radius / (radius + distance);
}

/** From the north to the south of the flat map: 0 to 1. */
function northToSouth(lat: number): number {
	return 0.5 - Math.log(Math.tan(Math.PI / 4 + radians(lat) / 2)) / (2 * Math.PI);
}

/**
 * Says where the map draws the places that are not behind the globe. Usually that is `map.project`. But
 * between the zoom levels 11 and 12 MapLibre goes over from the globe to a flat map, while
 * `map.project` stays with the globe until 12: near the edge of the window up to 2 pixels beside.
 */
function drawing(map: View): (place: GlobePoint) => ScreenPoint {
	const { lng: middleLon, lat: middleLat } = map.getCenter();
	const flatness = map.getZoom() - 11;
	const { clientWidth, clientHeight } = map.getContainer();
	const world = WORLD_SIZE * 2 ** map.getZoom();
	return ({ lon, lat }) => {
		// On the flat map there is another place 360 degrees further.
		const nearLon = lon + 360 * Math.round((middleLon - lon) / 360);
		const { x, y } = map.project([nearLon, lat]);
		if (flatness <= 0 || flatness >= 1) return { x, y };
		const flatX = clientWidth / 2 + ((nearLon - middleLon) / 360) * world;
		const flatY = clientHeight / 2 + (northToSouth(lat) - northToSouth(middleLat)) * world;
		return { x: x + (flatX - x) * flatness, y: y + (flatY - y) * flatness };
	};
}

/** Where a point of the globe is on the screen now. Nothing if it is behind the globe. */
export function onScreen(map: View, place: GlobePoint): ScreenPoint | undefined {
	const { lng, lat } = map.getCenter();
	const [x, y, z] = onUnitGlobe(lng, lat);
	const [toX, toY, toZ] = onUnitGlobe(place.lon, place.lat);
	return x * toX + y * toY + z * toZ > horizon(map) ? drawing(map)(place) : undefined;
}

/**
 * Finds the station that is pointed at.
 *
 * It does not ask MapLibre, whose search also returns stations behind the horizon and takes longer
 * the more stations lie together. Where the stations are on the screen is calculated once after each
 * movement of the globe, for the first search.
 */
export class StationFinder {
	readonly #map: View;
	readonly #places: readonly StationPlace[];
	/** Three numbers for each place. */
	readonly #directions: Float64Array;
	/** Two numbers for each place, NaN if it cannot be seen. */
	readonly #onScreen: Float64Array;
	#upToDate = false;

	constructor(map: View, stations: readonly Station[]) {
		this.#map = map;
		const together = Map.groupBy(stations, ({ lon, lat }) => `${lon} ${lat}`);
		this.#places = [...together.values()].flatMap((stations) =>
			stations.slice(0, 1).map(({ lon, lat }) => ({ lon, lat, stations }))
		);
		this.#directions = new Float64Array(this.#places.length * 3);
		this.#onScreen = new Float64Array(this.#places.length * 2);
		this.#places.forEach(({ lon, lat }, i) => {
			this.#directions.set(onUnitGlobe(lon, lat), i * 3);
		});
	}

	/** To be called whenever the globe has moved or its size has changed. */
	moved(): void {
		this.#upToDate = false;
	}

	/**
	 * The visible place nearest to a point on the screen, at most `reach` pixels away. The same object
	 * each time it is found.
	 */
	nearest({ x, y }: ScreenPoint, reach: number): StationPlace | undefined {
		if (!this.#upToDate) this.#project();
		const onScreen = this.#onScreen;
		let best = -1;
		let bestSquare = reach * reach;
		for (let i = 0; i < this.#places.length; i++) {
			const square = ((onScreen[2 * i] ?? NaN) - x) ** 2 + ((onScreen[2 * i + 1] ?? NaN) - y) ** 2;
			if (square <= bestSquare) [best, bestSquare] = [i, square];
		}
		return this.#places[best];
	}

	#project(): void {
		const { lng, lat } = this.#map.getCenter();
		const [x, y, z] = onUnitGlobe(lng, lat);
		const directions = this.#directions;
		const lowest = horizon(this.#map);
		const drawnAt = drawing(this.#map);
		this.#places.forEach((place, i) => {
			const cosine =
				x * (directions[3 * i] ?? NaN) +
				y * (directions[3 * i + 1] ?? NaN) +
				z * (directions[3 * i + 2] ?? NaN);
			const seen = cosine > lowest && drawnAt(place);
			this.#onScreen[2 * i] = seen ? seen.x : NaN;
			this.#onScreen[2 * i + 1] = seen ? seen.y : NaN;
		});
		this.#upToDate = true;
	}
}
