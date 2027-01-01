import type { Page } from 'puppeteer-core';
import { beforeAll, expect } from 'vitest';
import { LABEL_LAYERS } from '../../src/lib/globe/style.ts';
import { globeRadius } from '../../src/lib/globe/view.ts';
import { openGlobe, settle } from './globe.ts';
import { turn } from './hand.ts';
import { FIRST_START, startFirefox, test } from './site.ts';
import { savedTiles, TILES_URL } from './tiles.ts';

test.beforeAll(startFirefox, FIRST_START);

let tiles: Awaited<ReturnType<typeof savedTiles>>;
beforeAll(async () => {
	tiles = await savedTiles();
});

const size = ([, latitude = NaN, zoom = NaN]: readonly number[]) => globeRadius(zoom, latitude);

/** The places of the camera while `action` moves it: longitude, latitude and zoom. */
async function movesDuring(page: Page, action: () => Promise<void>) {
	await page.evaluate(() => {
		const map = window.__ventusMap;
		if (!map) throw new Error('no map');
		const moves: number[][] = [];
		const note = () => {
			const { lng, lat } = map.getCenter();
			moves.push([lng, lat, map.getZoom()]);
		};
		note();
		map.on('move', note);
		const ended = new Promise<void>((resolve) => map.once('moveend', () => resolve()));
		Object.assign(window, { moves, ended });
	});
	await action();
	await page.evaluate(() => Reflect.get(window, 'ended') as Promise<void>);
	await settle(page);
	const places = await page.evaluate(() => Reflect.get(window, 'moves') as number[][]);
	const [from, to] = [places[0], places.at(-1)] as [number[], number[]];
	return {
		// Step by step, because after a push the globe may turn by more than half.
		east: places
			.slice(1)
			.reduce((sum, place, i) => sum + turn(places[i]?.[0] ?? NaN, place[0] ?? NaN), 0),
		north: (to[1] ?? NaN) - (from[1] ?? NaN),
		// Of the size of the globe. The level alone also changes with the latitude in the middle.
		zoom: Math.log2(size(to) / size(from)),
		/** How many different places it was drawn at, without the first. */
		steps: new Set(places.map(String)).size - 1
	};
}

/** Where the camera looks: a pitch of 0 is straight down, a bearing of 0 has north at the top. */
function direction(page: Page) {
	return page.evaluate(() => ({
		pitch: window.__ventusMap?.getPitch(),
		bearing: window.__ventusMap?.getBearing()
	}));
}

async function middle(page: Page): Promise<[x: number, y: number]> {
	const box = await (await page.$('canvas'))?.boundingBox();
	if (!box) throw new Error('no canvas');
	return [box.x + box.width / 2, box.y + box.height / 2];
}

async function dragRight(page: Page): Promise<void> {
	const [x, y] = await middle(page);
	await page.mouse.move(x, y);
	await page.mouse.down();
	await page.mouse.move(x + 60, y, { steps: 4 });
	await page.mouse.up();
}

async function turnWheel(page: Page, deltaY: number): Promise<void> {
	const [x, y] = await middle(page);
	await page.mouse.move(x, y);
	await page.mouse.wheel({ deltaY });
}

/** The names on the globe that are really drawn, by kind of place. */
async function shownNames(page: Page): Promise<Record<string, string[]>> {
	return page.evaluate(
		(layers) => {
			const names: Record<string, Set<string>> = {};
			for (const feature of window.__ventusMap?.queryRenderedFeatures({ layers }) ?? []) {
				// Evaluated for this feature, so it is what the label says.
				const { layout } = feature.layer as unknown as {
					layout: { 'text-field': { sections: { text: string }[] } };
				};
				const text = layout['text-field'].sections.map((section) => section.text).join('');
				(names[String(feature.properties.class)] ??= new Set()).add(text);
			}
			return Object.fromEntries(Object.entries(names).map(([kind, set]) => [kind, [...set]]));
		},
		[...LABEL_LAYERS]
	);
}

function jump(page: Page, center: [number, number], zoom: number): Promise<void> {
	return page
		.evaluate((to) => void window.__ventusMap?.jumpTo(to), { center, zoom })
		.then(() => settle(page));
}

test('the globe is turned by dragging', async ({ startSite }) => {
	const page = await openGlobe(await startSite());

	const dragged = await movesDuring(page, () => dragRight(page));

	expect(dragged.east).toBeLessThan(-5);
	expect(dragged.zoom).toBeCloseTo(0, 1);
});

test('the globe is zoomed by the wheel and the buttons', async ({ startSite }) => {
	const page = await openGlobe(await startSite());

	expect((await movesDuring(page, () => turnWheel(page, -120))).zoom).toBeGreaterThan(0.1);
	expect((await movesDuring(page, () => turnWheel(page, 120))).zoom).toBeLessThan(-0.1);

	const click = (label: string) => () => page.click(`button[aria-label="${label}"]`);
	expect((await movesDuring(page, click('Zoom in'))).zoom).toBeCloseTo(1);
	expect((await movesDuring(page, click('Zoom out'))).zoom).toBeCloseTo(-1);
});

test('a mouse released over the legend lets go of the globe', async ({ startSite }) => {
	const page = await openGlobe(await startSite());
	const isMoving = () => page.evaluate(() => window.__ventusMap?.isMoving());
	// After the release the globe glides on for some seconds.
	const timeout = 10_000;
	const legend = await (await page.$('main section'))?.boundingBox();
	if (!legend) throw new Error('no legend');

	await page.mouse.move(...(await middle(page)));
	await page.mouse.down();
	await page.mouse.move(legend.x + 20, legend.y + 20, { steps: 4 });
	await expect.poll(isMoving, { timeout }).toBe(true);
	await page.mouse.up();

	await expect.poll(isMoving, { timeout }).toBe(false);
});

test('the keyboard turns and zooms the globe, but never tilts or rotates it', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite());
	await page.focus('canvas');
	const press = (key: 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | '+' | '-') =>
		movesDuring(page, () => page.keyboard.press(key));
	const before = await direction(page);

	expect((await press('ArrowRight')).east).toBeGreaterThan(5);
	expect((await press('ArrowLeft')).east).toBeLessThan(-5);
	expect((await press('ArrowUp')).north).toBeGreaterThan(5);
	expect((await press('ArrowDown')).north).toBeLessThan(-5);
	expect((await press('+')).zoom).toBeCloseTo(1);
	expect((await press('-')).zoom).toBeCloseTo(-1);

	// With Shift the arrows do nothing at all.
	const place = () => page.evaluate(() => window.__ventusMap?.getCenter().toArray());
	const turned = await place();
	await page.keyboard.down('Shift');
	await page.keyboard.press('ArrowUp');
	await page.keyboard.press('ArrowRight');
	await page.keyboard.up('Shift');
	await settle(page);
	expect(await place()).toEqual(turned);
	expect(await direction(page)).toEqual(before);
	expect(before.bearing).toBe(0);
});

test('the globe looks upright, and nothing tilts it', async ({ startSite }) => {
	const page = await openGlobe(await startSite());
	const before = await direction(page);
	const [north, south] = await page.evaluate(() => {
		const map = window.__ventusMap;
		if (!map) throw new Error('no map');
		const { lng, lat } = map.getCenter();
		const middle = map.project([lng, lat]);
		const fromMiddle = (by: number) => {
			const { x, y } = map.project([lng, lat + by]);
			return { right: x - middle.x, up: middle.y - y };
		};
		return [fromMiddle(30), fromMiddle(-30)] as const;
	});
	// Of a tilted globe, the half that is turned away looks smaller. In pixels.
	expect(north.up).toBeGreaterThan(100);
	expect(Math.abs(north.up + south.up)).toBeLessThan(0.5);
	expect(Math.abs(north.right)).toBeLessThan(0.5);
	expect(Math.abs(south.right)).toBeLessThan(0.5);

	const [x, y] = await middle(page);
	await page.mouse.move(x, y);
	await page.mouse.down({ button: 'right' });
	await page.mouse.move(x + 50, y - 100, { steps: 4 });
	await page.mouse.up({ button: 'right' });
	await settle(page);
	expect(await direction(page)).toEqual(before);

	await page.evaluate(() => void window.__ventusMap?.setPitch(30));
	expect(await direction(page)).toEqual(before);
});

test('a button that cannot zoom further is off', async ({ startSite }) => {
	const page = await openGlobe(await startSite());
	const disabled = () =>
		page.$$eval('button[aria-label^="Zoom"]', (buttons) =>
			buttons.map((button) => (button as HTMLButtonElement).disabled)
		);
	expect(await disabled()).toEqual([false, false]);

	await jump(page, [5, 48], 12);
	expect(await disabled()).toEqual([true, false]);

	await jump(page, [5, 48], 2);
	for (const latitude of [0, 48]) {
		await jump(page, [5, latitude], 0.1);
		expect(await disabled()).toEqual([false, false]);
		await jump(page, [5, latitude], -5);
		expect(await disabled()).toEqual([false, true]);
	}
});

test.for([
	[1280, 800],
	[360, 640]
] as const)(
	'at %i × %i the globe fills the window below the header and shows Europe, whole',
	async ([width, height], { startSite }) => {
		const page = await openGlobe(await startSite(), { width, height });

		const sizes = await page.evaluate(() => ({
			globe: document.querySelector('.globe')?.getBoundingClientRect().toJSON(),
			header: document.querySelector('header')?.getBoundingClientRect().bottom,
			scrolls: document.documentElement.scrollHeight > innerHeight
		}));
		expect(sizes).toEqual({
			globe: expect.objectContaining({ left: 0, right: width, top: sizes.header, bottom: height }),
			header: expect.any(Number),
			scrolls: false
		});

		// A point beside the globe has no place on it, so it does not come back to itself.
		const onGlobe = await page.evaluate(() => {
			const map = window.__ventusMap;
			if (!map) throw new Error('no map');
			const { clientWidth, clientHeight } = map.getContainer();
			return [0.44, 0.46].map((part) => {
				const x = clientWidth / 2 + part * Math.min(clientWidth, clientHeight);
				const back = map.project(map.unproject([x, clientHeight / 2]));
				return Math.hypot(back.x - x, back.y - clientHeight / 2) < 1;
			});
		});
		expect(onGlobe).toEqual([true, false]);
		expect((await shownNames(page)).continent).toContain('Europe');
	}
);

test('from afar there are borders, countries and continents, and cities after zooming', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite());

	const afar = await shownNames(page);
	expect(afar.continent).toEqual(expect.arrayContaining(['Europe', 'Africa']));
	expect(afar.country).toEqual(expect.arrayContaining(['Greenland', 'Russia']));
	// Its name is larger than the country at this level.
	expect(afar.country).not.toContain('France');
	expect(afar.city).toBeUndefined();
	const borders = await page.evaluate(
		() => window.__ventusMap?.queryRenderedFeatures({ layers: ['borders', 'border-glow'] }).length
	);
	expect(borders).toBeGreaterThan(0);

	await jump(page, [10, 49], 3.5);
	const near = await shownNames(page);
	expect(near.city).toEqual(expect.arrayContaining(['Paris', 'Moscow']));
	expect(near.country).toEqual(expect.arrayContaining(['France', 'Italy']));
	expect(near.continent).toBeUndefined();
});

test('the switch changes names and accessible names, and keeps the map with its layers', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite(), { language: 'ru' });
	const accessibleNames = () =>
		page.$$eval('.globe :is(canvas, button)', (all) => all.map((element) => element.ariaLabel));
	const russian = await shownNames(page);
	expect(russian.continent).toContain('Европа');
	expect(russian.country).toEqual(expect.arrayContaining(['Гренландия', 'Россия']));
	expect(await accessibleNames()).toEqual([
		expect.stringMatching(/^Глобус\. /),
		'Приблизить',
		'Отдалить'
	]);
	const layers = () =>
		page.evaluate(() => window.__ventusMap?.getStyle().layers.map((layer) => layer.id));
	await page.evaluate(() => {
		const map = window.__ventusMap;
		map?.addSource('own', { type: 'geojson', data: { type: 'Point', coordinates: [5, 48] } });
		map?.addLayer({ id: 'own', type: 'circle', source: 'own' }, 'places');
		Object.assign(window, { firstMap: map });
	});
	const before = await layers();
	expect(before).toContain('own');

	await page.click('header button[lang=en]');
	await settle(page);

	const english = await shownNames(page);
	expect(english.continent).toContain('Europe');
	expect(english.country).toEqual(expect.arrayContaining(['Greenland', 'Russia']));
	expect(english.country).not.toContain('Россия');
	expect(await accessibleNames()).toEqual([
		expect.stringMatching(/^Globe\. /),
		'Zoom in',
		'Zoom out'
	]);
	expect(await layers()).toEqual(before);
	expect(
		await page.evaluate(() => {
			const map = window.__ventusMap;
			return {
				same: map === Reflect.get(window, 'firstMap'),
				own: map?.queryRenderedFeatures(map.project([5, 48]), { layers: ['own'] }).length
			};
		})
	).toEqual({ same: true, own: 1 });
});

test('all colours of the map are tokens, except those of the data', async ({ startSite }) => {
	const page = await openGlobe(await startSite());

	const { used, tokens } = await page.evaluate(() => {
		const coloursIn = (value: unknown): string[] => {
			if (typeof value === 'string') return /^(#|rgb|hsl)/.test(value) ? [value] : [];
			return typeof value === 'object' && value ? Object.values(value).flatMap(coloursIn) : [];
		};
		const root = getComputedStyle(document.documentElement);
		const layers = window.__ventusMap?.getStyle().layers;
		return {
			// The stations have colours of data, from src/lib/stations/temperature.ts.
			used: coloursIn(layers?.filter(({ id }) => id !== 'stations')),
			tokens: [
				'background',
				'surface-raised',
				'line-strong',
				'text',
				'text-muted',
				'accent-second'
			].map((name) => root.getPropertyValue(`--color-${name}`).trim())
		};
	});

	expect(new Set(used)).toEqual(new Set(tokens));
});

test.for([
	['en', 1280],
	['ru', 360]
] as const)(
	'the credit is readable without a click (%s, %i px wide)',
	async ([language, width], { startSite }) => {
		const page = await openGlobe(await startSite(), { language, width, height: 640 });

		const links = await page.$$eval('.globe a', (all) =>
			all.map((link) => {
				const { left, right, top, bottom } = link.getClientRects()[0] ?? new DOMRect();
				const above = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
				return [link.textContent, (link as HTMLAnchorElement).href, link.contains(above)];
			})
		);

		const people = {
			en: '©\u00a0OpenStreetMap contributors',
			ru: '©\u00a0участники OpenStreetMap'
		};
		expect(links).toEqual([
			['OpenFreeMap', 'https://openfreemap.org/', true],
			['©\u00a0OpenMapTiles', 'https://www.openmaptiles.org/', true],
			[people[language], 'https://www.openstreetmap.org/copyright', true]
		]);
	}
);

test('the names are drawn with the fonts of the site', async ({ startSite }) => {
	const site = await startSite();
	const page = await openGlobe(site);

	const fonts = await page.evaluate(() => ({
		// MapLibre registers each file that it draws with under a name of its own.
		loaded: [...document.fonts].filter(
			({ family, status }) => family.includes('maplibre-gl-font-face') && status === 'loaded'
		).length,
		files: performance
			.getEntriesByType('resource')
			.map(({ name }) => name)
			.filter((name) => name.endsWith('.woff2'))
	}));

	expect(fonts.loaded).toBeGreaterThanOrEqual(2);
	expect(fonts.files).toEqual(
		expect.arrayContaining([
			expect.stringContaining('/onest-latin.'),
			expect.stringContaining('/tektur-latin.')
		])
	);
	for (const file of fonts.files) expect(new URL(file).origin).toBe(site.url);
});

test('layers can be added although the tile server fails', async ({ startSite }) => {
	const site = await startSite();
	const page = await site.open('/globe', {
		answers: [[TILES_URL, { status: 500 }]],
		// MapLibre writes the error as an object, of which the test sees no text.
		expectedErrors: [/JSHandle@error/]
	});

	await page.waitForFunction(() => window.__ventusMap);
	await page.evaluate(() => {
		const map = window.__ventusMap;
		map?.addSource('own', { type: 'geojson', data: { type: 'Point', coordinates: [5, 48] } });
		map?.addLayer({ id: 'own', type: 'circle', source: 'own' });
	});

	await page.waitForFunction(() => {
		const map = window.__ventusMap;
		return map?.queryRenderedFeatures(map.project([5, 48]), { layers: ['own'] }).length === 1;
	});
});

test('the start page does not load the code of the globe', async ({ startSite }) => {
	const site = await startSite();
	const scriptsWithMap = async (page: Page) => {
		const files = await page.evaluate(() =>
			performance.getEntriesByType('resource').map(({ name }) => name)
		);
		const texts = await Promise.all(
			files.filter((file) => /\.m?js$/.test(file)).map(async (file) => (await fetch(file)).text())
		);
		expect(texts.length).toBeGreaterThan(0);
		return texts.filter((text) => text.includes('maplibregl')).length;
	};

	expect(await scriptsWithMap(await site.open('/'))).toBe(0);
	expect(await scriptsWithMap(await openGlobe(site))).toBeGreaterThan(0);
});

test('leaving removes the map, and after ten visits there is one canvas', async ({ startSite }) => {
	const site = await startSite();
	const page = await site.open('/', { answers: tiles });

	for (let visit = 1; visit <= 10; visit++) {
		await page.click('header a[href="/globe"]');
		await page.waitForFunction(() => window.__ventusMap);
		expect(await page.$$eval('canvas', (all) => all.length)).toBe(1);
		if (visit === 10) break;
		await page.evaluate(() => {
			window.__ventusMap?.once('remove', () => {
				const removed = (Reflect.get(window, 'removed') ?? 0) as number;
				Object.assign(window, { removed: removed + 1 });
			});
		});
		await page.click('header a[href="/"]');
		await page.waitForFunction(() => location.pathname === '/' && !window.__ventusMap);
		expect(await page.$$eval('canvas', (all) => all.length)).toBe(0);
		expect(await page.evaluate(() => Reflect.get(window, 'removed'))).toBe(visit);
	}

	await settle(page);
	expect((await shownNames(page)).continent).toContain('Europe');
	expect(await page.evaluate(() => performance.getEntriesByType('navigation').length)).toBe(1);
});

test('with reduced motion the globe jumps instead of gliding', async ({ startSite }) => {
	const site = await startSite();
	const measure = async (page: Page) => {
		await page.focus('canvas');
		const key = await movesDuring(page, () => page.keyboard.press('ArrowRight'));
		const wheel = await movesDuring(page, () => turnWheel(page, -120));
		const button = await movesDuring(page, () => page.click('button[aria-label="Zoom in"]'));
		expect(key.east).toBeGreaterThan(5);
		expect(key.zoom).toBeCloseTo(0, 5);
		expect(wheel.zoom).toBeGreaterThan(0.1);
		expect(button.zoom).toBeCloseTo(1);
		return { steps: [key.steps, wheel.steps, button.steps], byKey: key.east };
	};

	const usual = await measure(await openGlobe(site));
	for (const steps of usual.steps) expect(steps).toBeGreaterThan(1);

	const page = await site.open('/', { answers: tiles });
	// Firefox cannot be told by the test to prefer reduced motion for one page.
	await page.evaluateOnNewDocument(() => {
		const original = window.matchMedia.bind(window);
		window.matchMedia = (query) =>
			original(query.includes('prefers-reduced-motion') ? 'all' : query);
	});
	await page.goto(`${site.url}/globe`);
	await settle(page);
	const reduced = await measure(page);
	expect(reduced.steps).toEqual([1, 1, 1]);
	// A key turns the globe as far, to half a degree.
	expect(Math.abs(reduced.byKey - usual.byKey)).toBeLessThan(0.5);
});
