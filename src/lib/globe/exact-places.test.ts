import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Map as GlobeMap } from 'maplibre-gl';
import { afterEach, expect, test, vi } from 'vitest';
import { drawPlacesExactly, withExactLongitudes } from './exact-places';

afterEach(() => void vi.restoreAllMocks());

const LIBRARY = fileURLToPath(
	new URL('../../../node_modules/maplibre-gl/dist/maplibre-gl.mjs', import.meta.url)
);

/** The shader that the installed MapLibre puts in front of all others for the globe. */
async function installedShader(): Promise<string> {
	const shader = /`([^`]*vec3 projectToSphere\([^`]*)`/.exec(await readFile(LIBRARY, 'utf8'))?.[1];
	if (!shader) throw new Error('no shader with projectToSphere');
	return shader;
}

/** The body of a function that returns `vec3` or `vec2`. */
function bodyOf(shader: string, start: string): string {
	const from = shader.indexOf(start);
	expect(from).toBeGreaterThan(-1);
	let [depth, at] = [1, shader.indexOf('{', from) + 1];
	for (const first = at; ; at++) {
		if (shader[at] === '{') depth++;
		if (shader[at] === '}' && --depth === 0) return shader.slice(first, at);
	}
}

test('the shader of the installed MapLibre places a point without the sine of the graphics card', async () => {
	const before = await installedShader();
	const place = 'vec3 projectToSphere(vec2 translatedPos';
	expect(bodyOf(before, place)).toMatch(/\bsin\(/);

	const after = withExactLongitudes(before) ?? '';

	expect(bodyOf(after, place)).not.toMatch(/\b(sin|cos)\(/);
	expect(bodyOf(after, place)).toContain('sineAndCosine(mercator_pos.x)');
	// Nothing else is lost.
	const others = (shader: string) =>
		[...shader.matchAll(/\b(?:void|float|bool|vec\d|mat\d) (\w+)\(/g)].map(([, name]) => name);
	const added = new Set(['sineAndCosine', 'globeSinSmall']);
	expect(others(after).filter((name) => !added.has(String(name)))).toEqual(
		others(before).filter((name) => !added.has(String(name)))
	);
});

test('the sums and products of the shader are the sine and the cosine', async () => {
	const shader = withExactLongitudes(await installedShader()) ?? '';
	// GLSL without its types is nearly JavaScript.
	const toScript = (body: string) =>
		body.replace(/\bfloat /g, 'let ').replace(/\babs\(/g, 'Math.abs(');
	const series = new Function('x', toScript(bodyOf(shader, 'float globeSinSmall(float x) {')));
	const both = new Function(
		...['turns', 'PI', 'globeSinSmall', 'vec2'],
		toScript(bodyOf(shader, 'vec2 sineAndCosine(float turns) {'))
	);

	for (let turns = 0; turns <= 1; turns += 1 / 1024) {
		const angle = 2 * Math.PI * turns;
		const [sine, cosine] = both(turns, Math.PI, series, (...pair: number[]) => pair) as number[];
		// Better than the numbers of the shader, which have seven digits.
		expect(Math.abs((sine ?? NaN) - Math.sin(angle)), `${turns}`).toBeLessThan(1e-8);
		expect(Math.abs((cosine ?? NaN) - Math.cos(angle)), `${turns}`).toBeLessThan(1e-8);
	}
});

const mapWith = (shader: { vertexSource: string }) =>
	({ style: { projection: { shaderPreludeCode: shader } } }) as unknown as GlobeMap;

test('the shader is changed once, although all maps of a page share it', async () => {
	const shader = { vertexSource: await installedShader() };
	drawPlacesExactly(mapWith(shader));
	const changed = shader.vertexSource;
	expect(changed).toContain('sineAndCosine');

	drawPlacesExactly(mapWith(shader));

	expect(shader.vertexSource).toBe(changed);
});

test('an unknown shader stays as it is, and the console says so', () => {
	const report = vi.spyOn(console, 'error').mockImplementation(() => {});
	const shader = { vertexSource: 'vec3 projectToSphere(vec2 a) { return somethingNew(a); }' };
	const before = shader.vertexSource;

	drawPlacesExactly(mapWith(shader));

	expect(shader.vertexSource).toBe(before);
	expect(String(report.mock.calls[0]?.[0])).toMatch(/exact-places\.ts/);
});
