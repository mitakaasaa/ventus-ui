import type { Map as GlobeMap } from 'maplibre-gl';
import type { Station } from '../network/types';

/** In pixels from the top left corner of the map. */
export interface ScreenPoint {
	readonly x: number;
	readonly y: number;
}

/** A point on the globe with all stations that have exactly its coordinates. */
export interface PointedPlace extends ScreenPoint {
	/** The same array each time the place is found. */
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

/**
 * Finds the station that is pointed at.
 *
 * It does not ask MapLibre, whose search also returns stations behind the horizon and takes longer
 * the more stations lie together. Where the stations are on the screen is calculated once after each
 * movement of the globe, for the first search.
 */
export class StationFinder {
	readonly #map: View;
	readonly #places: readonly Station[][];
	/** Three numbers for each place. */
	readonly #directions: Float64Array;
	/** Two numbers for each place, NaN if it cannot be seen. */
	readonly #onScreen: Float64Array;
	#upToDate = false;

	constructor(map: View, stations: readonly Station[]) {
		this.#map = map;
		this.#places = [...Map.groupBy(stations, ({ lon, lat }) => `${lon} ${lat}`).values()];
		this.#directions = new Float64Array(this.#places.length * 3);
		this.#onScreen = new Float64Array(this.#places.length * 2);
		this.#places.forEach(([first], i) => {
			if (first) this.#directions.set(onUnitGlobe(first.lon, first.lat), i * 3);
		});
	}

	/** To be called whenever the globe has moved or its size has changed. */
	moved(): void {
		this.#upToDate = false;
	}

	/** The visible place nearest to a point on the screen, at most `reach` pixels away. */
	nearest({ x, y }: ScreenPoint, reach: number): PointedPlace | undefined {
		if (!this.#upToDate) this.#project();
		const onScreen = this.#onScreen;
		let best = -1;
		let bestSquare = reach * reach;
		for (let i = 0; i < this.#places.length; i++) {
			const square = ((onScreen[2 * i] ?? NaN) - x) ** 2 + ((onScreen[2 * i + 1] ?? NaN) - y) ** 2;
			if (square <= bestSquare) [best, bestSquare] = [i, square];
		}
		const stations = this.#places[best];
		return stations && { x: onScreen[2 * best] ?? NaN, y: onScreen[2 * best + 1] ?? NaN, stations };
	}

	#project(): void {
		const { lng, lat } = this.#map.getCenter();
		const [x, y, z] = onUnitGlobe(lng, lat);
		const directions = this.#directions;
		const lowest = horizon(this.#map);
		this.#places.forEach(([first], i) => {
			const cosine =
				x * (directions[3 * i] ?? NaN) +
				y * (directions[3 * i + 1] ?? NaN) +
				z * (directions[3 * i + 2] ?? NaN);
			const seen = first && cosine > lowest && this.#map.project([first.lon, first.lat]);
			this.#onScreen[2 * i] = seen ? seen.x : NaN;
			this.#onScreen[2 * i + 1] = seen ? seen.y : NaN;
		});
		this.#upToDate = true;
	}
}
