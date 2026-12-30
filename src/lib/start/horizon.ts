/** The radius of the drawn Earth. Its centre is the origin; y points down, as in SVG. */
export const RADIUS = 1000;

const TILT = toRadians(38);
/** Degrees between two points of a line: small enough to look round on a wide window. */
const STEP = 2.5;

function toRadians(degrees: number): number {
	return (degrees * Math.PI) / 180;
}

/** Points of the globe as an SVG path, seen from far away above the latitude `TILT`. */
function path(points: (readonly [longitude: number, latitude: number])[]): string {
	let drawing = false;
	return points
		.map(([longitude, latitude]) => {
			const [x, y, z] = [
				Math.cos(latitude) * Math.sin(longitude),
				Math.sin(latitude),
				Math.cos(latitude) * Math.cos(longitude)
			];
			const visible = y * Math.sin(TILT) + z * Math.cos(TILT) >= 0;
			const command = drawing ? 'L' : 'M';
			drawing = visible;
			if (!visible) return '';
			const up = y * Math.cos(TILT) - z * Math.sin(TILT);
			return `${command}${Math.round(x * RADIUS)} ${Math.round(-up * RADIUS)}`;
		})
		.join('');
}

function range(from: number, to: number, step: number): number[] {
	return Array.from({ length: (to - from) / step + 1 }, (_, i) => toRadians(from + i * step));
}

/** Parallels and meridians of the northern half, every 15 degrees. */
export function graticule(): string {
	const parallels = range(15, 75, 15).map((latitude) =>
		path(range(-180, 180, STEP).map((longitude) => [longitude, latitude] as const))
	);
	const meridians = range(-180, 165, 15).map((longitude) =>
		path(range(15, 90, STEP).map((latitude) => [longitude, latitude] as const))
	);
	return [...parallels, ...meridians].join('');
}
