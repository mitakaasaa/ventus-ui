import type { Map as GlobeMap } from 'maplibre-gl';

/**
 * The sine and the cosine of an angle, counted in turns from 0 to 1. `globeSinSmall`, which comes later
 * in MapLibre's shader, is a series that needs only sums and products, up to a quarter turn.
 */
const SINE_AND_COSINE = `
float globeSinSmall(float x);
vec2 sineAndCosine(float turns) {
	float halfAngle = PI * (turns - 0.5);
	float s = globeSinSmall(halfAngle);
	float c = globeSinSmall(PI * 0.5 - abs(halfAngle));
	return vec2(-2.0 * s * c, 2.0 * s * s - 1.0);
}
`;

/** The shader without the functions `sin` and `cos` of the graphics card. Nothing if it is another one. */
export function withExactLongitudes(shader: string): string | undefined {
	const parts =
		/^(.*?)(vec3 projectToSphere\(.*?)float spherical_x=mercator_pos\.x\*PI\*2\.0\+PI;(.*)$/s.exec(
			shader
		);
	if (!parts) return undefined;
	const [, before = '', start = '', rest = ''] = parts;
	const longitude = 'vec2 longitude=sineAndCosine(mercator_pos.x);';
	// MapLibre counts the longitude from the other side of the globe.
	const exact = rest
		.replace('sin(spherical_x)', '-longitude.x')
		.replace('cos(spherical_x)', '-longitude.y');
	return exact.includes('spherical_x')
		? undefined
		: before + SINE_AND_COSINE + start + longitude + exact;
}

/**
 * Lets the map draw each place where `map.project` says that it is. To be called when the style is loaded,
 * before anything is drawn.
 *
 * MapLibre 6.23 calculates the place of every point with `sin` and `cos` of the graphics card, see
 * `projectToSphere` in its `_projection_globe.vertex.glsl`. WebGL leaves open how exact these are. Those of
 * Intel are wrong by up to 0.00006, and that times the radius of the globe is the error on the screen: in a
 * window of 1920 × 1080 up to 1.5 pixels at zoom level 9 and 7.5 at 11. The whole map was warped, and a ring
 * around a station lay beside it.
 */
export function drawPlacesExactly(map: GlobeMap): void {
	const shader = map.style.projection?.shaderPreludeCode;
	// All maps of a page share it, so another one may have changed it already.
	if (!shader || shader.vertexSource.includes('sineAndCosine')) return;
	const exact = withExactLongitudes(shader.vertexSource);
	if (exact) shader.vertexSource = exact;
	else console.error(new Error('MapLibre draws the globe in a new way: see exact-places.ts'));
}
