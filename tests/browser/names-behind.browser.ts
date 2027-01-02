// No name is seen through the globe or beyond its edge: what MapLibre draws, pixel by pixel, in every frame.
import { VectorTile } from '@mapbox/vector-tile';
import type { ExpressionSpecification } from 'maplibre-gl';
import { PbfReader } from 'pbf';
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import { MOVED_COUNTRIES, withMovedNames } from '../../src/lib/globe/moved-names.ts';
import { edgeRadius, globeRadius, horizonAngle, lowestZoom } from '../../src/lib/globe/view.ts';
import { savedTiles as savedFiles } from '../saved-tiles.ts';
import { jump, openGlobe, reopenWithReducedMotion, settle, type Place } from './globe.ts';
import { atRest, gesture, pass, steadyClock } from './hand.ts';
import { FIRST_START, startFirefox, test, type Site, type SiteOptions } from './site.ts';
import { savedTiles, serveSavedTiles } from './tiles.ts';

test.beforeAll(startFirefox, FIRST_START);

const tiles = await serveSavedTiles();
test.afterAll(() => tiles.stop());

/** Every frame of a movement is read, which takes its time. */
const slow = { timeout: 120_000 };
const SIZE = { width: 1000, height: 700 };
const MIDDLE = [500, 380] as const;

const KINDS = { continent: 'continent', country: 'country', city: 'city', town: 'city' } as const;
type Kind = (typeof KINDS)[keyof typeof KINDS];

interface Name {
	readonly kind: Kind;
	/** The fields `class` and `name:en` of the tiles. */
	readonly key: string;
	/** As `symbol-sort-key` in style.ts: the lowest gets room first. */
	readonly order: number;
	/** Where it is. Each level of the tiles rounds its place in another way. */
	readonly places: readonly Place[];
}

/** All names of the saved tiles up to level 4, read from the files. */
function readNames(): Name[] {
	const names = new Map<string, Name & { places: Place[] }>();
	for (const tile of savedFiles()) {
		if (tile.z > 4) continue;
		const layer = new VectorTile(new PbfReader(withMovedNames(tile.bytes, tile))).layers.place;
		for (let i = 0; i < (layer?.length ?? 0); i++) {
			const feature = layer?.feature(i);
			if (!feature) continue;
			const { class: type, moved, iso_a2, rank, 'name:en': name } = feature.properties;
			const { geometry } = feature.toGeoJSON(tile.x, tile.y, tile.z);
			const kind = (KINDS as Readonly<Record<string, Kind>>)[String(type)];
			// The tiles also have the moved names at their old places, where they are not drawn.
			const isOld = kind === 'country' && !moved && MOVED_COUNTRIES.includes(String(iso_a2));
			if (!kind || isOld || geometry.type !== 'Point') continue;
			const key = `${String(type)} ${String(name ?? '')}`;
			const order = Number(rank) + (kind === 'country' ? 0 : 1.5);
			const known = names.get(key) ?? { kind, key, order, places: [] };
			known.places.push([geometry.coordinates[0] ?? NaN, geometry.coordinates[1] ?? NaN]);
			names.set(key, known);
		}
	}
	return [...names.values()];
}

const names = readNames();

/** One frame of the map with nothing but names. In pixels. */
interface Picture {
	readonly height: number;
	readonly zoom: number;
	readonly lng: number;
	readonly lat: number;
	/** How visible all names are meant to be, from 0 to 1: they fade while a hand turns the globe. */
	readonly fade: number;
	/** How strong the strongest pixel of each name is, from 0 to 1, by its index in `names`. */
	readonly seen: readonly (readonly [name: number, opacity: number])[];
	/** How far the furthest pixel that is not empty is from the middle of the map. */
	readonly reach: number;
}

/** Leaves only the names, each with its halo in a colour of its own, and reads every frame. */
async function watchNames(page: Page): Promise<void> {
	await page.evaluate(
		(keys) => {
			const map = window.__ventusMap;
			const gl = map?.getCanvas().getContext('webgl2');
			if (!map || !gl) throw new Error('no map');
			// Three digits from 0 to 10, one for each of red, green and blue.
			const [BASE, STEP] = [11, 25];
			const colours = keys.flatMap((key, i) => {
				const digits = [i + 1, (i + 1) / BASE, (i + 1) / BASE ** 2];
				return [key, `rgb(${digits.map((one) => (Math.floor(one) % BASE) * STEP).join()})`];
			});
			const key = ['concat', ['get', 'class'], ' ', ['get', 'name:en']];
			const colour = ['match', key, ...colours, '#fff'] as unknown as ExpressionSpecification;
			for (const { id, type } of map.getStyle().layers) {
				if (type === 'symbol') {
					map.setPaintProperty(id, 'text-color', colour);
					// With it even the thinnest letter covers some pixels wholly, unless it is fading.
					map.setPaintProperty(id, 'text-halo-color', colour);
				} else map.setLayoutProperty(id, 'visibility', 'none');
			}

			const pictures: Picture[] = [];
			Object.assign(window, { pictures });
			let bytes = new Uint8Array();
			map.on('render', () => {
				const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
				if (bytes.length !== width * height * 4) bytes = new Uint8Array(width * height * 4);
				// What was drawn can be read until the browser shows it.
				gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
				const pixels = new Uint32Array(bytes.buffer);
				const fade = Number(map.getPaintProperty('places', 'text-opacity') ?? 1);
				// A weaker pixel does not tell its colour exactly enough.
				const weakest = Math.max(40, 64 * fade);
				const seen = new Map<number, number>();
				let reach = 0;
				for (let i = 0; i < pixels.length; i++) {
					if (pixels[i] === 0) continue;
					const [x, y] = [(i % width) + 0.5, Math.floor(i / width) + 0.5];
					reach = Math.max(reach, Math.hypot(x - width / 2, y - height / 2));
					const alpha = bytes[i * 4 + 3] ?? 0;
					if (alpha < weakest) continue;
					// Of a name that the window cuts off, perhaps only the blurred edge is left.
					const isCut = [x, width - x, y, height - y].includes(0.5);
					const digit = (channel: number) =>
						Math.round(((bytes[i * 4 + channel] ?? 0) * 255) / alpha / STEP);
					const name = digit(0) + digit(1) * BASE + digit(2) * BASE ** 2 - 1;
					seen.set(name, Math.max(seen.get(name) ?? 0, isCut ? fade : alpha / 255));
				}
				const { lng, lat } = map.getCenter();
				pictures.push({ height, zoom: map.getZoom(), lng, lat, fade, seen: [...seen], reach });
			});
		},
		names.map(({ key }) => key)
	);
	await settle(page);
}

/** Opens the globe with nothing but names, and a clock that goes by the frames. */
async function openNames(
	startSite: (options: SiteOptions) => Promise<Site>,
	language = 'en',
	reducedMotion = false
): Promise<Page> {
	const site = await startSite({ tilesUrl: tiles.url });
	const page = await openGlobe(site, { ...SIZE, language, direct: true });
	if (reducedMotion) await reopenWithReducedMotion(site, page);
	await watchNames(page);
	await steadyClock(page);
	// The first of them still have the colours of the site.
	await takePictures(page);
	return page;
}

/** The pictures since the last call. */
const takePictures = (page: Page): Promise<Picture[]> =>
	page.evaluate(() => (Reflect.get(window, 'pictures') as Picture[]).splice(0));

/** Every frame from before a movement until the globe rests. After it, no other is drawn. */
async function during(page: Page, move: () => Promise<unknown>): Promise<Picture[]> {
	await takePictures(page);
	await move();
	await atRest(page);
	const pictures = await takePictures(page);
	expect(pictures.length).toBeGreaterThan(0);
	await pass(page, 1_000);
	expect(await takePictures(page)).toEqual([]);
	return pictures;
}

/**
 * Turns the globe without a hand, so that its names stay, and keeps its size as a hand does. By so many
 * pixels per second in its middle, to the right and down. A gliding one is slower and slower.
 */
function turn(
	page: Page,
	[right, down]: readonly [number, number],
	ms: number,
	gliding = false
): Promise<void> {
	return page.evaluate(
		async (right, down, ms, gliding) => {
			const map = window.__ventusMap;
			if (!map) throw new Error('no map');
			const cos = (degrees: number) => Math.cos((degrees * Math.PI) / 180);
			const [{ lng, lat }, zoom] = [map.getCenter(), map.getZoom()];
			const pixelsPerDegree = (512 * 2 ** zoom) / 360 / cos(lat);
			const start = performance.now();
			for (let part = 0; part < 1;) {
				await new Promise((resolve) => requestAnimationFrame(resolve));
				part = Math.min(1, (performance.now() - start) / ms);
				const way = ((gliding ? part * (1 - part / 2) : part) * ms) / 1000 / pixelsPerDegree;
				const to = lat + down * way;
				map.jumpTo({
					center: [lng - (right * way) / cos(lat), to],
					zoom: zoom + Math.log2(cos(to) / cos(lat))
				});
			}
		},
		right,
		down,
		ms,
		gliding
	);
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const degrees = (radians: number) => (radians * 180) / Math.PI;

/** From the middle of the map to a name, as an angle at the middle of the globe. */
function angleTo({ lng, lat }: Picture, { places }: Name): number {
	const angles = places.map(([toLng, toLat]) => {
		const [from, to] = [radians(lat), radians(toLat)];
		const across = Math.cos(from) * Math.cos(to) * Math.cos(radians(toLng - lng));
		return Math.acos(Math.min(1, Math.sin(from) * Math.sin(to) + across));
	});
	return Math.min(...angles);
}

const edgeOf = ({ zoom, lat, height }: Picture) => edgeRadius(globeRadius(zoom, lat), height);

/** How far a name is behind the horizon, in degrees. Less than 0 in front of it. */
function degreesBehind(picture: Picture, name: Name): number {
	const horizon = horizonAngle(globeRadius(picture.zoom, picture.lat), picture.height);
	return degrees(angleTo(picture, name) - horizon);
}

/** Whether a name is in the middle third of the globe, as it is seen. */
function isInMiddle(picture: Picture, name: Name): boolean {
	const [radius, angle] = [globeRadius(picture.zoom, picture.lat), angleTo(picture, name)];
	const camera = picture.height / 2 / Math.tan(radians(36.87) / 2);
	const fromMiddle =
		(camera * radius * Math.sin(angle)) / (camera + radius * (1 - Math.cos(angle)));
	return degreesBehind(picture, name) < 0 && fromMiddle < edgeOf(picture) / 3;
}

/** In every picture all names lie whole on the globe, and none of them fades by itself. */
function expectOnGlobe(pictures: readonly Picture[]): void {
	const wrong = pictures.flatMap((picture, frame) => {
		const beyond = picture.reach - edgeOf(picture);
		const { fade } = picture;
		// Two letters beside each other, and the halo of each: together they let less through than one.
		const strongest = 1 - (1 - fade) ** 4;
		return [
			...(beyond > 0 ? [`frame ${frame}: ${beyond} pixels beyond the edge`] : []),
			...(fade === 0 && picture.reach > 0 ? [`frame ${frame}: names that are switched off`] : []),
			...picture.seen.flatMap(([index, opacity]) => {
				const name = names[index];
				if (!name) return [`frame ${frame}: an unknown name`];
				const behind = degreesBehind(picture, name);
				return [
					...(behind > 0.1 ? [`frame ${frame}: ${name.key} ${behind} degrees behind`] : []),
					...(opacity < fade * 0.95 || opacity > strongest + 0.05
						? [`frame ${frame}: ${name.key} is fading: ${opacity} instead of ${fade}`]
						: [])
				];
			})
		];
	});
	expect(wrong).toEqual([]);
}

/** The kinds of the names that were seen and later were behind the globe. */
function kindsGone(pictures: readonly Picture[]): Set<Kind> {
	const gone = names.filter((name, index) => {
		const first = pictures.findIndex(({ seen }) => seen.some(([one]) => one === index));
		return first >= 0 && pictures.slice(first).some((one) => degreesBehind(one, name) > 0.1);
	});
	return new Set(gone.map(({ kind }) => kind));
}

/** The names in the middle third that go or come, and do the opposite again within half a second. */
function flickers(pictures: readonly Picture[]): string[] {
	return names.flatMap((name, index) => {
		const drawn = pictures.map(({ seen }) => seen.some(([one]) => one === index));
		const changes = drawn.flatMap((now, i) => (i > 0 && now !== drawn[i - 1] ? [i] : []));
		return changes.flatMap((at, i) => {
			const [before = -Infinity, picture] = [changes[i - 1], pictures[at]];
			if (at - before > 30 || !picture || !isInMiddle(picture, name)) return [];
			return [`${name.key} changes in the frames ${before} and ${at}`];
		});
	});
}

/** The names that are seen in the middle third at some time. */
const inMiddle = (pictures: readonly Picture[]) =>
	new Set(
		pictures.flatMap((picture) =>
			picture.seen.flatMap(([index]) => {
				const name = names[index];
				return name && isInMiddle(picture, name) ? [name.key] : [];
			})
		)
	);

const TURNS = [
	['slow', 'countries and continents', [5, 30], 1.2, [-180, 0], 2_500, ['continent', 'country']],
	[
		'quick',
		'countries and continents',
		[5, 30],
		1.2,
		[-1_600, 100],
		2_500,
		['continent', 'country']
	],
	['slow', 'cities', [-30, 15], 3, [150, 0], 2_500, ['city', 'country']],
	['quick', 'cities', [-30, 15], 3, [1_500, 0], 2_500, ['city', 'country']]
] as const;

test.for(TURNS)(
	'in no frame of a %s turn %s are seen through the globe or beyond its edge',
	slow,
	async ([kind, , center, zoom, speed, moving, gone], { startSite }) => {
		const page = await openNames(startSite);
		await jump(page, center, zoom);

		const pictures = await during(page, () => turn(page, speed, moving, kind === 'quick'));

		expect(pictures.length).toBeGreaterThan(100);
		expect(pictures.filter(({ fade }) => fade !== 1)).toEqual([]);
		expectOnGlobe(pictures);
		for (const kind of gone) expect(kindsGone(pictures)).toContain(kind);
		if (kind === 'quick') return;
		expect(flickers(pictures)).toEqual([]);
		// Nor do they go too early. MapLibre counts some room around the letters as a part of the name.
		expect(Math.min(...pictures.map((one) => edgeOf(one) - one.reach))).toBeLessThan(10);
	}
);

test.for([
	['countries and continents', [5, 30], 1.2, [-2_000, 300], 'country'],
	['cities', [-30, 15], 3, [3_000, 0], 'city']
] as const)(
	'while a push by hand lets %s fade out and in, none is seen through the globe or beyond its edge',
	slow,
	async ([, center, zoom, speed, gone], { startSite }) => {
		const page = await openNames(startSite);
		await jump(page, center, zoom);

		const pictures = await during(page, () =>
			gesture(page, 'mouse', { from: MIDDLE, speed, moving: 250 })
		);

		expectOnGlobe(pictures);
		const [first, last] = [
			pictures.findIndex(({ fade }) => fade === 0),
			pictures.findLastIndex(({ fade }) => fade === 0)
		];
		const [out, back] = [pictures.slice(0, first), pictures.slice(last + 1)];
		// They went behind it while the others were still seen.
		expect(kindsGone(out)).toContain(gone);
		for (const fading of [out, back.filter(({ fade }) => fade < 1)]) {
			expect(fading.length).toBeGreaterThan(15);
			expect(fading.filter(({ seen }) => seen.length > 0).length).toBeGreaterThan(10);
		}
		expect(pictures.at(-1)?.fade).toBe(1);
	}
);

test(
	'in no frame of zooming are names seen through the globe or beyond its edge, and some are always there',
	slow,
	async ({ startSite }) => {
		const page = await openNames(startSite);
		await jump(page, [30, 20], 1.5);
		// What is under the mouse stays there, so the other side of the globe goes behind it.
		await page.mouse.move(MIDDLE[0] + 200, MIDDLE[1]);
		const wheel = (deltaY: number) => async () => {
			for (let i = 0; i < 6; i++) {
				await page.mouse.wheel({ deltaY });
				await pass(page, 100);
			}
		};
		const click = (label: string) => () =>
			page.$eval(`button[aria-label="${label}"]`, (button) => (button as HTMLElement).click());

		for (const [moves, isIn] of [
			[[wheel(-240)], true],
			[[wheel(240)], false],
			[[click('Zoom in'), click('Zoom in'), click('Zoom in')], true],
			[[click('Zoom out'), click('Zoom out'), click('Zoom out')], false]
		] as const) {
			const pictures: Picture[] = [];
			for (const move of moves) pictures.push(...(await during(page, move)));

			const [from, to] = [pictures[0]?.zoom ?? NaN, pictures.at(-1)?.zoom ?? NaN];
			expect(isIn ? to - from : from - to).toBeGreaterThan(1.5);
			expectOnGlobe(pictures);
			if (moves.length === 1 && isIn) expect(kindsGone(pictures)).toContain('country');
			expect(pictures.filter(({ seen }) => seen.length === 0)).toEqual([]);
			expect(flickers(pictures)).toEqual([]);
			expect(inMiddle(pictures).size).toBeGreaterThan(1);
		}
	}
);

test(
	'within a level a name in the middle goes only if a more important one comes',
	slow,
	async ({ startSite }) => {
		const page = await openNames(startSite);
		await jump(page, [15, 48], 3.05);
		const first = (await takePictures(page)).slice(-1);

		// Zooming out again also brings names together that have no room beside each other.
		const pictures = await during(page, () =>
			page.evaluate(() => void window.__ventusMap?.easeTo({ zoom: 3.95, duration: 1_500 }))
		);

		expect(pictures.at(-1)?.zoom).toBeCloseTo(3.95);
		expect(pictures.length).toBeGreaterThan(75);
		const namesIn = ({ seen }: Picture) => seen.flatMap(([index]) => names[index] ?? []);
		const wrong = pictures.flatMap((picture, frame) => {
			const before = namesIn(pictures[frame - 1] ?? picture);
			const now = namesIn(picture);
			const best = Math.min(
				...now.filter((name) => !before.includes(name)).map(({ order }) => order)
			);
			return before
				.filter((name) => !now.includes(name) && isInMiddle(picture, name) && best > name.order)
				.map(({ key }) => `frame ${frame}: ${key}`);
		});
		expect(wrong).toEqual([]);
		// In the end all of them that are still in the middle are there again.
		const [start, end] = [first[0], pictures.at(-1)];
		if (!start || !end) throw new Error('no pictures');
		const wanted = namesIn(start).filter((name) => isInMiddle(end, name));
		expect(wanted.length).toBeGreaterThan(3);
		expect(namesIn(end)).toEqual(expect.arrayContaining(wanted));
	}
);

test('with reduced motion nothing fades either', slow, async ({ startSite }) => {
	const page = await openNames(startSite, 'en', true);
	await jump(page, [5, 30], 1.2);
	await page.mouse.move(...MIDDLE);

	const byHand = await during(page, () =>
		gesture(page, 'mouse', { from: MIDDLE, speed: [-1_500, 300], moving: 250 })
	);
	// The hand hides the names at once. So that some go behind the globe, this turns it without one.
	await jump(page, [5, 30], 1.2);
	const turned = await during(page, () => turn(page, [-300, 0], 1_500));
	const pictures = [
		...byHand,
		...turned,
		...(await during(page, () => page.mouse.wheel({ deltaY: -240 })))
	];

	expectOnGlobe(pictures);
	expect(kindsGone(pictures)).toContain('country');
	expect(pictures.filter(({ fade }) => fade > 0 && fade < 1)).toEqual([]);
});

const CENTERS: readonly Place[] = [
	...[-150, -100, -50, 0, 50, 100].map((lng) => [lng, 20] as const),
	...[-120, -40, 20, 90].map((lng) => [lng, 55] as const),
	...[-60, 25, 135].map((lng) => [lng, -30] as const)
];

test.for(['en', 'ru'])(
	'in 100 views and during a turn no name reaches beyond the edge (%s)',
	slow,
	async (language, { startSite }) => {
		const page = await openNames(startSite, language);
		const views: Picture[] = [];
		for (const center of CENTERS) {
			for (let zoom = -0.5; zoom <= 4; zoom += 0.5) {
				if (zoom < lowestZoom(0, center[1])) continue;
				await jump(page, center, zoom);
				const pictures = await takePictures(page);
				// Also those that are drawn while the tiles of the view arrive.
				expectOnGlobe(pictures);
				views.push(...pictures.slice(-1));
			}
		}

		expect(views.length).toBeGreaterThan(100);
		expect(views.filter(({ seen }) => seen.length > 0).length).toBeGreaterThan(80);

		await jump(page, [-20, 0], 3.2);
		const turned = await during(page, () => turn(page, [200, 0], 2_500));
		expectOnGlobe(turned);
		expect(kindsGone(turned)).toContain('country');
	}
);

test(
	'names that are enlarged while the tiles of a level load do not reach beyond the edge',
	slow,
	async ({ startSite }) => {
		const page = await openGlobe(await startSite(), {
			...SIZE,
			language: 'ru',
			answers: [
				// Nothing comes for the levels from 2 on, so the names of level 1 stay.
				[/\/(?:[2-9]|1\d)\/\d+\/\d+\.pbf$/, () => new Promise<never>(() => {})],
				...(await savedTiles())
			]
		});
		await watchNames(page);
		// Large enough for the edge at a level at which the names are much larger than at level 2.
		const larger = { width: 2000, height: 1200 };
		await page.setViewport(larger);
		await page.waitForFunction(
			(width) => window.__ventusMap?.getCanvas().clientWidth === width,
			{},
			larger.width
		);
		await steadyClock(page);
		// Level with the middle of the map a name reaches the edge with its whole width. Of the names of
		// level 1 that can get there, this is the widest.
		const name = 'country Australia';
		await page.evaluate(() => void window.__ventusMap?.jumpTo({ center: [85, -38], zoom: 4 }));
		await pass(page, 100);
		await takePictures(page);

		const pictures = await during(page, () => turn(page, [80, 0], 1_500));

		expectOnGlobe(pictures);
		const isSeen = ({ seen }: Picture) => seen.some(([index]) => names[index]?.key === name);
		expect(pictures.slice(0, 1).map(isSeen)).toEqual([true]);
		expect(pictures.slice(-1).map(isSeen)).toEqual([false]);
	}
);

test.for([
	// To the south, or the level would fall below 2, where most of these names are not drawn.
	[2, [20, 45], [60, -80]],
	[4, [15, 50], [60, -60]]
] as const)(
	'names in the middle do not flicker during a slow turn at level %i',
	slow,
	async ([zoom, center, speed], { startSite }) => {
		const page = await openNames(startSite);
		await jump(page, center, zoom);

		const pictures = await during(page, () => turn(page, speed, 2_500));

		expect(flickers(pictures)).toEqual([]);
		expect(inMiddle(pictures).size).toBeGreaterThan(3);
	}
);
