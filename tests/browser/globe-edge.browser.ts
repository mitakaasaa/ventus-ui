// The thin line around the globe: that it fits the edge that MapLibre draws, in pictures of the page and
// in every single frame.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import { edgeRadius, globeRadius, horizonAngle, lowestZoom } from '../../src/lib/globe/view.ts';
import {
	networkAt,
	openGlobe,
	OPPOSITE,
	PARTS,
	settle,
	shownAfterRest,
	type Place
} from './globe.ts';
import { atRest, gesture } from './hand.ts';
import { FIRST_START, startFirefox, test } from './site.ts';
import { TILES_URL } from './tiles.ts';

test.beforeAll(startFirefox, FIRST_START);

const LINE = '.globe svg circle';
const MIDDLES: readonly Place[] = [
	[5, 48],
	[20, 0],
	[100, 65],
	[-60, -15],
	[0, 85],
	[0, -85],
	[0, 90],
	[0, -90]
];
const WINDOWS = [
	{ width: 1920, height: 1080 },
	{ width: 1280, height: 800 },
	{ width: 360, height: 640 }
] as const;
const network = await networkAt({ far: { at: OPPOSITE } });

/** One frame of the map, as the browser shows it. In pixels. */
interface Frame {
	/** The size of the drawn map. */
	readonly width: number;
	readonly height: number;
	/** The radius of the line. Nothing if there is none. */
	readonly line: number | undefined;
	/** The furthest that the middle of the line is from the edge of the drawn globe, in any direction. */
	readonly beside: number;
}

/** What a picture shows along rays from the middle of the map to the line. In pixels. */
interface Picture {
	/** How many rays meet the line inside of the window, of 360. */
	readonly rays: number;
	readonly thinnest: number;
	readonly widest: number;
	/** The most black between the globe and the line, and the most of the globe outside of the line. */
	readonly gap: number;
	readonly outside: number;
}

interface Tools {
	readonly frames: Frame[];
	measure(png: string): Promise<Picture>;
}

/** Measures every frame of the map from now on, and puts `measure` for pictures into the page. */
async function watchEdge(page: Page): Promise<void> {
	await page.evaluate((selector) => {
		const map = window.__ventusMap;
		const copy = document.createElement('canvas');
		const context = copy.getContext('2d', { willReadFrequently: true });
		if (!map || !context) throw new Error('no map');

		type Ray = readonly [x: number, y: number];
		/** Copies a picture. The result gives the colour at a distance from the middle, from 0 to 1. */
		function read(picture: CanvasImageSource, width: number, height: number) {
			if (!context) throw new Error('no map');
			if (copy.width !== width || copy.height !== height) Object.assign(copy, { width, height });
			context.clearRect(0, 0, width, height);
			context.drawImage(picture, 0, 0, width, height);
			const { data } = context.getImageData(0, 0, width, height);
			return ([x, y]: Ray, distance: number, channel: number) => {
				const [left, top] = [width / 2 + x * distance - 0.5, height / 2 + y * distance - 0.5];
				const [column, row] = [Math.floor(left), Math.floor(top)];
				const pixel = (right: number, down: number) =>
					data[4 * ((row + down) * width + column + right) + channel] ?? 0;
				// Between the four nearest pixels.
				const upper = pixel(0, 0) * (column + 1 - left) + pixel(1, 0) * (left - column);
				const lower = pixel(0, 1) * (column + 1 - left) + pixel(1, 1) * (left - column);
				return (upper * (row + 1 - top) + lower * (top - row)) / 255;
			};
		}
		/** One ray for each degree in which the circle is in the picture. */
		const raysTo = (radius: number, width: number, height: number): Ray[] =>
			Array.from({ length: 360 }, (_, degree) => (degree * Math.PI) / 180)
				.map((angle) => [Math.cos(angle), Math.sin(angle)] as const)
				.filter(([x, y]) => {
					const reach = radius + 6;
					return Math.abs(x) * reach < width / 2 && Math.abs(y) * reach < height / 2;
				});
		/** The distances around the line that are looked at, and how far they are apart. */
		const STEP = 0.25;
		const around = Array.from({ length: 40 }, (_, i) => -5 + (i + 0.5) * STEP);

		const frames: Frame[] = [];
		map.on('render', async () => {
			// Svelte changes the page in microtasks. All of them, and these too, come before the browser
			// shows the frame, while the canvas can still be read.
			for (let i = 0; i < 10; i++) await undefined;
			const canvas = map.getCanvas();
			const { clientWidth: width, clientHeight: height } = canvas;
			const circle = document.querySelector<SVGCircleElement>(selector);
			if (!circle) {
				frames.push({ width, height, line: undefined, beside: 0 });
				return;
			}
			const [x, y, radius] = [circle.cx, circle.cy, circle.r].map((one) => one.baseVal.value) as [
				number,
				number,
				number
			];
			const at = read(canvas, width, height);
			const furthest = raysTo(radius, width, height).map((ray) => {
				// Outside of the globe the canvas is transparent.
				const covered = around.reduce((sum, by) => sum + at(ray, radius + by, 3) * STEP, 0);
				return Math.abs(covered - 5);
			});
			const moved = Math.hypot(x - width / 2, y - height / 2);
			frames.push({ width, height, line: radius, beside: Math.max(0, ...furthest) + moved });
		});

		const token = getComputedStyle(document.documentElement).getPropertyValue(
			'--color-line-strong'
		);
		const [lineRed, , lineBlue] = [1, 3, 5].map(
			(i) => parseInt(token.trim().slice(i, i + 2), 16) / 255
		) as [number, number, number];
		async function measure(png: string): Promise<Picture> {
			const image = new Image();
			image.src = `data:image/png;base64,${png}`;
			await image.decode();
			const { width, height } = image;
			const at = read(image, width, height);
			// The land is red without any blue, so all blue is from the line.
			const line = (ray: Ray, distance: number) => at(ray, distance, 2) / lineBlue;
			const land = (ray: Ray, distance: number) =>
				Math.max(0, at(ray, distance, 0) - line(ray, distance) * lineRed);

			// Towards a corner the edge is in the window for longest.
			const corner = Math.hypot(width, height) / 2;
			const toCorner = [width / 2 / corner, height / 2 / corner] as const;
			let radius = 0;
			for (let distance = 0; distance < corner; distance += STEP) {
				if (line(toCorner, distance) > line(toCorner, radius)) radius = distance;
			}
			const rays = raysTo(radius, width, height).map((ray) => {
				const lines = around.map((by) => line(ray, radius + by));
				const lands = around.map((by) => land(ray, radius + by));
				const peak = lines.indexOf(Math.max(...lines));
				const sum = (values: number[]) => values.reduce((sum, value) => sum + value * STEP, 0);
				return {
					width: sum(lines),
					gap: sum(lines.slice(0, peak).map((one, i) => Math.max(0, 1 - one - (lands[i] ?? 0)))),
					// From half a pixel on: the line itself lets some of the land through.
					outside: sum(lands.slice(peak + 0.5 / STEP))
				};
			});
			return {
				rays: rays.length,
				thinnest: Math.min(...rays.map((ray) => ray.width)),
				widest: Math.max(...rays.map((ray) => ray.width)),
				gap: Math.max(...rays.map((ray) => ray.gap)),
				outside: Math.max(...rays.map((ray) => ray.outside))
			};
		}
		Object.assign(window, { edge: { frames, measure } satisfies Tools });
	}, LINE);
}

/** Leaves only the line and the land, which becomes red: black between the two would be a gap. */
async function onlyLand(page: Page): Promise<void> {
	await page.addStyleTag({
		content: `body * { visibility: hidden } .globe canvas, ${LINE} { visibility: visible }`
	});
	await page.evaluate(() => {
		const map = window.__ventusMap;
		for (const { id } of map?.getStyle().layers ?? []) {
			if (id === 'land') map?.setPaintProperty(id, 'background-color', '#f00');
			else map?.setLayoutProperty(id, 'visibility', 'none');
		}
		// The site switches the visibility of these names itself, but leaves their levels alone.
		map?.setLayerZoomRange('continents', 24, 24);
	});
	await settle(page);
}

/** The frames since the last call. */
function takeFrames(page: Page): Promise<Frame[]> {
	return page.evaluate(async () => {
		// The last one may still be measured.
		await new Promise(requestAnimationFrame);
		return (Reflect.get(window, 'edge') as Tools).frames.splice(0);
	});
}

async function takePicture(page: Page): Promise<Picture> {
	const box = await (await page.$('.globe canvas'))?.boundingBox();
	if (!box) throw new Error('no canvas');
	const png = await page.screenshot({ encoding: 'base64', clip: box });
	return page.evaluate((png) => (Reflect.get(window, 'edge') as Tools).measure(png), png);
}

/** Shows a view and returns its frame, with the radius that the edge should have. */
async function show(page: Page, middle: Place, zoom: number) {
	const { latitude, level } = await page.evaluate(
		async (center, zoom) => {
			const map = window.__ventusMap;
			if (!map) throw new Error('no map');
			const drawn = map.once('render');
			map.jumpTo({ center, zoom });
			map.triggerRepaint();
			await drawn;
			return { latitude: map.getCenter().lat, level: map.getZoom() };
		},
		[...middle] as [number, number],
		zoom
	);
	const frame = (await takeFrames(page)).at(-1);
	if (!frame) throw new Error('no frame');
	return { ...frame, wanted: edgeRadius(globeRadius(level, latitude), frame.height) };
}

/** The line fits in every one of these frames. */
function expectFit(frames: readonly Frame[]): void {
	expect(frames.filter(({ line }) => line === undefined)).toEqual([]);
	expect(frames.filter(({ beside }) => beside > 1)).toEqual([]);
}

/**
 * The line is whole, 1 to 2 pixels wide, and nothing is between it and the globe. Its soft edges alone
 * measure as up to 0.12 pixels of black. Drawn one pixel too large or too small it has more than 0.6.
 */
function expectGood(picture: Picture): void {
	expect(picture.rays).toBeGreaterThan(0);
	expect(picture.thinnest).toBeGreaterThan(1);
	expect(picture.widest).toBeLessThan(2);
	expect(picture.gap).toBeLessThan(0.25);
	expect(picture.outside).toBeLessThan(0.25);
}

test('the line fits the edge at every level and place, in three windows, also after a resize', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite({ network }), { width: 1000, height: 700 });
	await onlyLand(page);
	await watchEdge(page);

	for (const window of WINDOWS) {
		await show(page, [5, 48], 1);
		await page.setViewport(window);
		await page.waitForFunction(
			(width) => (Reflect.get(globalThis, 'edge') as Tools).frames.at(-1)?.width === width,
			{},
			window.width
		);
		// Among them is the first frame of the new size.
		expectFit(await takeFrames(page));

		for (const [i, middle] of MIDDLES.entries()) {
			let steps = 0;
			// Near the poles 85 degrees is tried at every level already.
			const step = Math.abs(middle[1]) === 90 ? 1 : 0.5;
			for (let zoom = lowestZoom(0, middle[1]); ; zoom += step, steps++) {
				const frame = await show(page, middle, zoom);
				const corner = Math.hypot(frame.width, frame.height) / 2;
				if (frame.wanted > corner + 2) {
					expect(frame.line).toBeUndefined();
					break;
				}
				expectFit([frame]);
				expect(Math.abs((frame.line ?? NaN) - frame.wanted)).toBeLessThan(0.5);
				// A picture of the same line looks the same with another place in the middle.
				if (i === 0 && frame.wanted < corner - 10) expectGood(await takePicture(page));
			}
			expect(steps).toBeGreaterThan(step === 1 ? 2 : 4);
		}
	}
}, 90_000);

test('the line fits in every frame while the globe is zoomed and turned', async ({ startSite }) => {
	const page = await openGlobe(await startSite({ network }));
	await onlyLand(page);
	await watchEdge(page);
	const [x, y] = [640, 430];

	const isMoving = () => page.evaluate(() => window.__ventusMap?.isMoving() ?? false);

	/** Does something a few times with a picture after each, and checks these and all frames. */
	async function during(times: number, action: () => Promise<unknown>): Promise<Frame[]> {
		await takeFrames(page);
		let moving = 0;
		for (let i = 0; i < times; i++) {
			await action();
			do {
				if (await isMoving()) moving++;
				expectGood(await takePicture(page));
			} while (i === times - 1 && (await isMoving()));
		}
		await atRest(page);
		expect(moving).toBeGreaterThan(0);
		const frames = await takeFrames(page);
		expectFit(frames);
		return frames;
	}
	const lines = (frames: readonly Frame[]) => new Set(frames.map(({ line }) => line)).size;
	const wheel = (deltaY: number) => () => page.mouse.wheel({ deltaY });
	const click = (label: string) => () =>
		page.$eval(`button[aria-label="${label}"]`, (button) => (button as HTMLElement).click());

	await page.mouse.move(x, y);
	expect(lines(await during(5, wheel(60)))).toBeGreaterThan(4);
	expect(lines(await during(5, wheel(-60)))).toBeGreaterThan(4);
	expect(lines(await during(2, click('Zoom out')))).toBeGreaterThan(2);
	expect(lines(await during(2, click('Zoom in')))).toBeGreaterThan(2);
	// Turning alone changes nothing of the line, although the level changes with the latitude.
	const push = { from: [x, y], speed: [300, 500], moving: 300 } as const;
	expect(lines(await during(1, () => gesture(page, 'mouse', push)))).toBe(1);
}, 60_000);

test('the line is there without tiles', async ({ startSite }) => {
	const page = await openGlobe(await startSite({ network }), {
		answers: [[TILES_URL, 'refused']],
		// MapLibre writes the error as an object, of which the test sees no text.
		expectedErrors: [/JSHandle@error/, /openfreemap/]
	});
	await page.waitForSelector(PARTS.message);
	await onlyLand(page);
	await watchEdge(page);

	for (const middle of MIDDLES) {
		expectFit([await show(page, middle, lowestZoom(1.5, middle[1]))]);
	}
	expectGood(await takePicture(page));
});

test('at rest the line changes nothing, and the mouse reaches the globe through it', async ({
	startSite
}) => {
	const [width, height, zoom] = [1280, 800, 2];
	const horizon = (horizonAngle(globeRadius(zoom, 0), height) * 180) / Math.PI;
	const rim: Place = [horizon - 1, 0];
	const page = await openGlobe(
		await startSite({ network: await networkAt({ rim: { at: rim } }) }),
		{
			width,
			height
		}
	);
	await page.evaluate((zoom) => void window.__ventusMap?.jumpTo({ center: [0, 0], zoom }), zoom);
	await settle(page);

	const changes = await page.evaluate(async () => {
		const map = window.__ventusMap;
		const globe = document.querySelector('.globe');
		if (!map || !globe) throw new Error('no map');
		let count = 0;
		map.on('render', () => count++);
		new MutationObserver((all) => (count += all.length)).observe(globe, {
			attributes: true,
			characterData: true,
			childList: true,
			subtree: true
		});
		await new Promise((resolve) => setTimeout(resolve, 10_000));
		return count;
	});
	expect(changes).toBe(0);

	const line = await page.$eval(LINE, (circle) => {
		const { right, top, bottom } = circle.getBoundingClientRect();
		return { x: right, y: (top + bottom) / 2 };
	});
	const view = () =>
		page.evaluate(() => ({
			lng: window.__ventusMap?.getCenter().lng ?? NaN,
			zoom: window.__ventusMap?.getZoom() ?? NaN
		}));

	await page.mouse.move(line.x, line.y);
	expect(await shownAfterRest(page)).toEqual(['rim']);

	await page.mouse.wheel({ deltaY: -120 });
	await expect.poll(async () => (await view()).zoom).toBeGreaterThan(zoom + 0.1);
	await atRest(page);

	const before = await view();
	const edge = await page.$eval(LINE, (circle) => circle.getBoundingClientRect().right);
	await page.mouse.move(edge, line.y);
	await page.mouse.down();
	await page.mouse.move(edge - 60, line.y, { steps: 4 });
	await expect.poll(async () => (await view()).lng).toBeGreaterThan(before.lng + 5);
	await page.mouse.up();
}, 60_000);
