// The ring around the chosen station, compared with the pixels of its point, on the built site.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import {
	clickAt,
	jump,
	MIDDLE,
	networkAt,
	openGlobe,
	OPPOSITE,
	restAt,
	settle,
	spotOf
} from './globe.ts';
import { atRest, gesture } from './hand.ts';
import { FIRST_START, startFirefox, test } from './site.ts';

test.beforeAll(startFirefox, FIRST_START);

/** One picture of the globe. */
interface Frame {
	/** From the middle of the point as it was drawn to the middle of the ring, in pixels. */
	readonly off: number;
	readonly x: number;
	readonly y: number;
	readonly zoom: number;
}

/**
 * Leaves only the point of the station on the globe, as a plain red disc, and from now on measures in
 * each frame where it was drawn and where the ring is. Returns what was measured since the last call.
 */
async function watchRing(page: Page): Promise<() => Promise<Frame[]>> {
	await page.evaluate(() => {
		const map = window.__ventusMap;
		const gl = map?.getCanvas().getContext('webgl2');
		if (!map || !gl) throw new Error('no map');
		for (const { id } of map.getStyle().layers) {
			if (id !== 'stations') map.setLayoutProperty(id, 'visibility', 'none');
		}
		// The site switches the visibility of these names itself, but leaves their levels alone.
		map.setLayerZoomRange('continents', 24, 24);
		map.setPaintProperty('stations', 'circle-color', '#ff0000');
		map.setPaintProperty('stations', 'circle-radius', 8);
		map.setPaintProperty('stations', 'circle-blur', 0);

		/** The middle of all that is red within 27 pixels of a place on the map. */
		const middleOfPoint = (x: number, y: number) => {
			const scale = gl.drawingBufferWidth / map.getContainer().clientWidth;
			const size = Math.round(54 * scale);
			const left = Math.round(x * scale - size / 2);
			const bottom = Math.round(gl.drawingBufferHeight - y * scale - size / 2);
			const pixels = new Uint8Array(size * size * 4);
			gl.readPixels(left, bottom, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
			let [sum, sumX, sumY] = [0, 0, 0];
			for (let i = 0; i < size * size; i++) {
				const red = pixels[4 * i] ?? 0;
				sum += red;
				sumX += red * (left + (i % size) + 0.5);
				sumY += red * (gl.drawingBufferHeight - bottom - Math.floor(i / size) - 0.5);
			}
			return [sumX / sum / scale, sumY / sum / scale] as const;
		};
		const watched = { frames: [] as object[] };
		Object.assign(window, { watched });
		map.on('render', () => {
			// After all others that listen, and before the browser shows the frame.
			queueMicrotask(() => {
				const ring = document.querySelector('.mark')?.getBoundingClientRect();
				if (!ring) return;
				const { left, top } = map.getContainer().getBoundingClientRect();
				const x = ring.x + ring.width / 2 - left;
				const y = ring.y + ring.height / 2 - top;
				const [pointX, pointY] = middleOfPoint(x, y);
				const off = Math.hypot(pointX - x, pointY - y);
				// A point that was not found is as far away as can be.
				watched.frames.push({ off: Number.isNaN(off) ? 999 : off, x, y, zoom: map.getZoom() });
			});
		});
	});
	const read = () =>
		page.evaluate(() => {
			const watched = Reflect.get(window, 'watched') as { frames: Frame[] };
			return watched.frames.splice(0);
		});
	await settle(page);
	await read();
	return read;
}

/** The ring was on its point in all of them, and there was really a movement. */
function expectOnPoint(frames: readonly Frame[], name: string): void {
	expect(frames.length, name).toBeGreaterThan(4);
	const [first, last] = [frames[0], frames.at(-1)];
	const way = Math.hypot(Number(last?.x) - Number(first?.x), Number(last?.y) - Number(first?.y));
	expect(way, name).toBeGreaterThan(20);
	const worst = frames.toSorted((a, b) => b.off - a.off)[0];
	expect(worst?.off, `${name}: ${JSON.stringify(worst)}`).toBeLessThanOrEqual(1);
}

test('the ring is on its point in every frame of a turn, a glide and a zoom', async ({
	startSite
}) => {
	const network = await networkAt({ here: { at: MIDDLE, temperature: 25 } });
	const page = await openGlobe(await startSite({ network }));
	expect(await clickAt(page, MIDDLE)).toEqual(['here']);
	const read = await watchRing(page);

	const hand = await gesture(page, 'mouse', { from: [640, 430], speed: [250, -80], moving: 400 });
	expectOnPoint(await read(), 'turn');
	// Long enough to see the globe glide. Then a press stops it.
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 700)));
	await gesture(page, 'mouse', { from: hand.to, speed: [0, 0], moving: 0, resting: 150 });
	expectOnPoint(await read(), 'glide');
	await atRest(page);
	await read();

	const [x, y] = await spotOf(page, MIDDLE);
	await page.mouse.move(x - 150, y + 100);
	await page.mouse.wheel({ deltaY: -400 });
	await atRest(page);
	expectOnPoint(await read(), 'wheel');
});

test('also where MapLibre goes over from the globe to a flat map', async ({ startSite }) => {
	const network = await networkAt({ here: { at: MIDDLE, temperature: 25 } });
	const page = await openGlobe(await startSite({ network }), { width: 1920, height: 1080 });
	await jump(page, MIDDLE, 10.3);
	expect(await clickAt(page, MIDDLE)).toEqual(['here']);
	const read = await watchRing(page);
	// On the way to a corner. In the middle of the map every way to draw the globe gives the same place.
	await page.evaluate(() => window.__ventusMap?.panBy([-277, 141], { animate: false }));
	await settle(page);
	await read();

	await page.evaluate(async () => {
		window.__ventusMap?.easeTo({ zoom: 12, duration: 1_000 });
		await window.__ventusMap?.once('moveend');
	});
	const zoomed = await read();
	expectOnPoint(zoomed, 'zoom');
	expect(zoomed.at(-1)?.zoom).toBe(12);
	expect(zoomed.filter(({ zoom }) => zoom > 11 && zoom < 12).length).toBeGreaterThan(2);

	await page.evaluate(() => window.__ventusMap?.jumpTo({ zoom: 11.6 }));
	await settle(page);
	await read();
	await gesture(page, 'mouse', { from: [500, 500], speed: [-200, 80], moving: 400, resting: 150 });
	expectOnPoint(await read(), 'turn');

	// How exact the sine of a graphics card is differs. No shader of the map may need it.
	const shaders = await page.evaluate(() => {
		const map = window.__ventusMap;
		const gl = map?.getCanvas().getContext('webgl2');
		if (!map || !gl) throw new Error('no map');
		// Private in MapLibre: all programs that it has made so far.
		const { programCache } = map.painter;
		const programs = Reflect.get(programCache, 'compiled') as { program: WebGLProgram }[];
		return programs.flatMap(({ program }) =>
			(gl.getAttachedShaders(program) ?? [])
				.map((shader) => gl.getShaderSource(shader) ?? '')
				.filter((text) => text.includes('vec3 projectToSphere('))
				.map((text) => text.includes('sineAndCosine(mercator_pos.x)'))
		);
	});
	expect(shaders.length).toBeGreaterThan(3);
	expect(shaders).not.toContain(false);
});

test('the ring is hidden behind the globe, comes back, and never makes the page larger', async ({
	startSite
}) => {
	const network = await networkAt({ here: { at: MIDDLE, temperature: 25 } });
	const page = await openGlobe(await startSite({ network }));
	expect(await clickAt(page, MIDDLE)).toEqual(['here']);
	const visibility = () => page.$eval('.mark', (ring) => getComputedStyle(ring).visibility);
	expect(await visibility()).toBe('visible');

	await jump(page, OPPOSITE);
	expect(await visibility()).toBe('hidden');
	await jump(page, MIDDLE);
	expect(await visibility()).toBe('visible');

	// 3 pixels from the right and from the lower edge of the window.
	await jump(page, MIDDLE, 5);
	await page.evaluate(
		(place) => {
			const map = window.__ventusMap;
			if (!map) throw new Error('no map');
			const { clientWidth, clientHeight } = map.getContainer();
			for (let round = 0; round < 5; round++) {
				const { x, y } = map.project(place);
				map.panBy([x - clientWidth + 3, y - clientHeight + 3], { animate: false });
			}
		},
		[...MIDDLE] as [number, number]
	);
	await settle(page);
	const ring = await page.$eval('.mark', (one) => one.getBoundingClientRect().toJSON());
	expect(ring.right).toBeGreaterThan(1280);
	expect(ring.bottom).toBeGreaterThan(800);
	const size = await page.evaluate(() => {
		const { scrollWidth, scrollHeight } = document.documentElement;
		return [scrollWidth, scrollHeight];
	});
	expect(size).toEqual([1280, 800]);
});

test('the ring of a fixed station looks different from that of one that is only pointed at', async ({
	startSite
}) => {
	const network = await networkAt({ here: { at: MIDDLE, temperature: 25 } });
	const page = await openGlobe(await startSite({ network }));
	const ring = async () => {
		const [x, y] = await spotOf(page, MIDDLE);
		const clip = { x: x - 16, y: y - 16, width: 32, height: 32 };
		const box = await page.$eval('.mark', (one) => one.getBoundingClientRect().toJSON());
		return { box, picture: await page.screenshot({ encoding: 'base64', clip }) };
	};

	expect(await restAt(page, MIDDLE)).toEqual(['here']);
	const pointed = await ring();
	expect((await ring()).picture).toBe(pointed.picture);
	expect(await clickAt(page, MIDDLE)).toEqual(['here']);
	const fixed = await ring();

	expect(fixed.picture).not.toBe(pointed.picture);
	expect(fixed.box).toEqual(pointed.box);
});
