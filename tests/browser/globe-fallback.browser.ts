// The globe without the tile server, and the page without WebGL2.
import type { Page } from 'puppeteer-core';
import { beforeAll, expect } from 'vitest';
import type { TileWaits } from '../../src/lib/globe/tiles.ts';
import { savedNetwork } from './fake-backend.ts';
import { overlaps, PARTS, stationsDrawn } from './globe.ts';
import {
	FIRST_START,
	startFirefox,
	test as base,
	type Answer,
	type PageOptions,
	type Site
} from './site.ts';
import {
	savedTiles,
	startTileServer,
	TILES_URL,
	type TileBehaviour,
	type TileServer
} from './tiles.ts';

type Answers = NonNullable<PageOptions['answers']>;

/** Also gives real tile servers, which are stopped after the test. */
const test = base.extend(
	'serveTiles',
	// Vitest reads from the pattern which fixtures are needed: here none.
	// eslint-disable-next-line no-empty-pattern
	async ({}, { onCleanup }) => {
		const servers: TileServer[] = [];
		onCleanup(async () => {
			await Promise.all(servers.map((server) => server.stop()));
		});
		return async (behaviour: TileBehaviour): Promise<TileServer> => {
			const server = await startTileServer(behaviour);
			servers.push(server);
			return server;
		};
	}
);

test.beforeAll(startFirefox, FIRST_START);

let tiles: Answers;
beforeAll(async () => {
	tiles = await savedTiles();
});

const NO_TILES = {
	en: 'The detailed map cannot be loaded at the moment. Without it the globe shows only the outlines of the countries.',
	ru: 'Подробная карта сейчас недоступна. Пока её нет, глобус показывает только контуры стран.'
};

const EVERY_TILE = /^https:\/\/tiles\.openfreemap\.org\/planet\/.+\.pbf$/;
const never = () => new Promise<never>(() => {});

function tileJson(): Answer {
	const [first] = tiles;
	if (!first) throw new Error('no TileJSON');
	return first[1] as Answer;
}

/** The TileJSON always answers. The tiles do while `works`, all with the same saved content. */
function withTiles(
	works: () => boolean,
	otherwise: (address: string) => Answer | Promise<never>
): Answers {
	const saved = tiles.find(([address]) => String(address).endsWith('/1/1/0.pbf'))?.[1] as Answer;
	return [
		[TILES_URL, tileJson()],
		[EVERY_TILE, (address) => (works() ? saved : otherwise(address))]
	];
}

/** Opens the globe, adds a layer in place of the stations, and shortens the waiting times if given. */
async function openGlobe(
	site: Site,
	answers: Answers,
	waits: Partial<TileWaits> = {},
	options: PageOptions = {}
): Promise<Page> {
	const page = await site.open('/', {
		answers,
		// Firefox and MapLibre write failed requests to the console; the test sees MapLibre's as an object.
		expectedErrors: [/JSHandle@error/, /Cross-Origin Request Blocked/],
		...options
	});
	await page.evaluateOnNewDocument((given) => {
		Object.assign(window, { __ventusTileWaits: given });
	}, waits);
	await page.goto(`${site.url}/globe`);
	await page.waitForFunction(() => window.__ventusMap);
	await page.evaluate(() => {
		const map = window.__ventusMap;
		map?.addSource('own', { type: 'geojson', data: { type: 'Point', coordinates: [5, 48] } });
		map?.addLayer({ id: 'own', type: 'circle', source: 'own' }, 'places');
	});
	return page;
}

const message = (page: Page) =>
	page.$eval('.globe [role=status]', (element) => element.textContent?.trim());

async function waitForMessage(page: Page, text: string): Promise<void> {
	await page.waitForFunction(
		(wanted) => document.querySelector('.globe [role=status]')?.textContent?.trim() === wanted,
		{},
		text
	);
}

/** Waits until a line of this layer is drawn somewhere. */
async function waitForLines(page: Page, layer: string): Promise<void> {
	await page.waitForFunction(
		(id) => {
			const map = window.__ventusMap;
			return map?.getLayer(id) && map.queryRenderedFeatures({ layers: [id] }).length > 0;
		},
		{},
		layer
	);
}

/** Waits until the layer that stands for the stations is drawn at its place. */
async function waitForStation(page: Page): Promise<void> {
	await page.waitForFunction(() => {
		const map = window.__ventusMap;
		return map?.queryRenderedFeatures(map.project([5, 48]), { layers: ['own'] }).length === 1;
	});
}

async function expectOutlines(page: Page): Promise<void> {
	await waitForMessage(page, NO_TILES.en);
	await waitForLines(page, 'outlines');
	await waitForStation(page);
	const kinds = await page.evaluate(() => {
		const map = window.__ventusMap;
		const features = map?.queryRenderedFeatures({ layers: ['outlines'] }) ?? [];
		return [...new Set(features.map(({ properties }) => String(properties.kind)))];
	});
	expect(kinds).toEqual(expect.arrayContaining(['coast', 'border']));
	// The stations lie above the lines.
	const order = await page.evaluate(() => window.__ventusMap?.getLayersOrder() ?? []);
	expect(order.indexOf('outlines')).toBeLessThan(order.indexOf('own'));
}

async function expectDetailedMap(page: Page): Promise<void> {
	await waitForMessage(page, '');
	await waitForLines(page, 'borders');
	expect(
		await page.evaluate(() => ({
			layer: window.__ventusMap?.getLayer('outlines'),
			source: window.__ventusMap?.getSource('outlines')
		}))
	).toEqual({ layer: undefined, source: undefined });
	await waitForStation(page);
}

/** Waits until each tile in view has data. A failed tile would count as loaded for MapLibre. */
async function expectNoTileMissing(page: Page): Promise<void> {
	await page.waitForFunction(() => {
		const map = window.__ventusMap;
		if (!map?.getSource('tiles') || !map.isSourceLoaded('tiles')) return false;
		const drawn = new Set(
			map.querySourceFeatures('tiles', { sourceLayer: 'water' }).map((feature) => {
				// Set by MapLibre, but missing in its types.
				const { x, y, z } = Reflect.get(feature, 'tile') as Record<'x' | 'y' | 'z', number>;
				return `${z}/${x}/${y}`;
			})
		);
		return map
			.coveringTiles({ tileSize: 512, maxzoom: 10 })
			.every(({ canonical: { z, x, y } }) => drawn.has(`${z}/${x}/${y}`));
	});
}

/** Counts from now on the frames, once the globe has drawn none for a second. */
async function countFrames(page: Page): Promise<() => Promise<number>> {
	await page.evaluate(
		() =>
			new Promise<void>((resolve) => {
				const map = window.__ventusMap;
				let timer = setTimeout(resolve, 1_000);
				map?.on('render', () => {
					clearTimeout(timer);
					timer = setTimeout(resolve, 1_000);
				});
			})
	);
	await page.evaluate(() => {
		Object.assign(window, { frames: 0 });
		window.__ventusMap?.on('render', () => {
			Object.assign(window, { frames: Number(Reflect.get(window, 'frames')) + 1 });
		});
	});
	return () => page.evaluate(() => Number(Reflect.get(window, 'frames')));
}

test.for<[string, Answers]>([
	['refuses the request', [[TILES_URL, 'refused']]],
	['answers with an error 500', [[TILES_URL, { status: 500 }]]]
])(
	'if the tile server %s, outlines and stations are drawn and a message says so',
	async ([, answers], { startSite }) => {
		await expectOutlines(await openGlobe(await startSite(), answers));
	}
);

test('if the tile server does not answer, the outlines and the message come after 10 seconds', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite(), [[TILES_URL, never]]);

	expect(await message(page)).toBe('');
	await expectOutlines(page);
	const seconds = await page.evaluate(() => performance.now() / 1000);
	expect(seconds).toBeGreaterThan(10);
});

test('if only the tiles fail, the outlines and the message appear too', async ({ startSite }) => {
	const [tileJson] = tiles;
	if (!tileJson) throw new Error('no TileJSON');
	await expectOutlines(
		await openGlobe(await startSite(), [tileJson, [EVERY_TILE, { status: 500 }]])
	);
});

test('an answer that comes late removes the message and the outlines', async ({ startSite }) => {
	const { promise: released, resolve: release } = Promise.withResolvers<void>();
	const [tileJson, ...rest] = tiles;
	if (!tileJson) throw new Error('no TileJSON');
	const late = async () => {
		await released;
		return tileJson[1] as { body: string };
	};
	const page = await openGlobe(await startSite(), [[TILES_URL, late], ...rest], { answer: 500 });
	await expectOutlines(page);

	release();

	await expectDetailedMap(page);
});

test('a server that works at a later attempt brings the detailed map and is then left alone', async ({
	startSite
}) => {
	const [tileJson, ...rest] = tiles;
	if (!tileJson) throw new Error('no TileJSON');
	let works = false;
	let asked = 0;
	const answer = () => {
		asked++;
		return works ? (tileJson[1] as { body: string }) : { status: 500 };
	};
	const page = await openGlobe(await startSite(), [[TILES_URL, answer], ...rest], { retry: 500 });
	await expectOutlines(page);
	await expect.poll(() => asked).toBeGreaterThanOrEqual(3);
	expect(await message(page)).toBe(NO_TILES.en);

	works = true;

	await expectDetailedMap(page);
	const before = asked;
	await Bun.sleep(1_500);
	expect(asked).toBe(before);
});

test.for<[string, () => Answer | Promise<never>]>([
	['fail', () => ({ status: 500 })],
	['do not exist', () => ({ status: 404 })],
	['get no answer', never]
])(
	'tiles that %s at first and work at a later attempt bring the detailed map',
	async ([, outcome], { startSite }) => {
		let works = false;
		const page = await openGlobe(
			await startSite(),
			withTiles(() => works, outcome),
			{
				answer: 500,
				retry: 500
			}
		);
		await expectOutlines(page);
		const order = await page.evaluate(() => window.__ventusMap?.getLayersOrder() ?? []);

		works = true;

		await expectDetailedMap(page);
		await expectNoTileMissing(page);
		// The layers are where they were, without the outlines.
		expect(await page.evaluate(() => window.__ventusMap?.getLayersOrder())).toEqual(
			order.filter((id) => id !== 'outlines')
		);
	}
);

test.for<[string, () => Answer | Promise<never>]>([
	['failed', () => ({ status: 503 })],
	['got no answer', never]
])(
	'if moving the globe brings the first tile, those in view that %s are loaded too',
	async ([, outcome], { startSite }) => {
		let works = false;
		/** The tiles that were asked for while the server did not work. */
		const lost = new Set<string>();
		const lose = (address: string) => {
			lost.add(address.replace(/^.*\/(\d+\/\d+\/\d+)\.pbf$/, '$1'));
			return outcome();
		};
		const page = await openGlobe(
			await startSite(),
			withTiles(() => works, lose),
			{
				answer: 1_000,
				// No attempt comes to help.
				retry: 600_000
			}
		);
		await expectOutlines(page);
		// `void`: the answer to the test would otherwise be the whole map, which takes seconds to send.
		await page.evaluate(() => {
			void window.__ventusMap?.jumpTo({ center: [45, 45], zoom: 4 }).redraw();
		});
		const view = () =>
			page.evaluate(
				() =>
					window.__ventusMap
						?.coveringTiles({ tileSize: 512, maxzoom: 10 })
						.map(({ canonical: { z, x, y } }) => `${z}/${x}/${y}`) ?? []
			);
		const before = await view();
		await expect
			.poll(() => before.filter((tile) => !lost.has(tile)), { timeout: 10_000 })
			.toEqual([]);
		// The map has heard of the failures too. A tile without an answer never counts as loaded.
		if (outcome !== never) {
			await page.waitForFunction(() => window.__ventusMap?.isSourceLoaded('tiles'));
		}

		works = true;
		await page.evaluate(() => void window.__ventusMap?.jumpTo({ center: [15, 45] }));

		// Some tiles are new, and some are left over: else this would test nothing.
		const after = await view();
		expect(after.some((tile) => !before.includes(tile))).toBe(true);
		expect(after.some((tile) => before.includes(tile))).toBe(true);
		await expectNoTileMissing(page);
		await expectDetailedMap(page);
	}
);

const refused = () => 'refused' as const;
const broken = () => ({ status: 500 });
test.for<[string, () => Answer | 'refused' | Promise<never>, 'TileJSON' | 'tiles']>([
	['TileJSON fails', broken, 'TileJSON'],
	['TileJSON gets no answer', never, 'TileJSON'],
	['tiles fail', broken, 'tiles'],
	['tiles do not exist', () => ({ status: 404 }), 'tiles'],
	['tiles are refused', refused, 'tiles'],
	['tiles get no answer', never, 'tiles']
])(
	'while the %s, no frames are drawn, also during further attempts',
	async ([, outcome, part], { startSite }) => {
		let asked = 0;
		const answer = () => {
			asked++;
			return part === 'TileJSON' ? outcome() : tileJson();
		};
		const page = await openGlobe(
			await startSite(),
			[
				[TILES_URL, answer],
				[EVERY_TILE, outcome]
			],
			{
				answer: 500,
				retry: 500
			}
		);
		await expectOutlines(page);
		const frames = await countFrames(page);

		const before = asked;
		await expect.poll(() => asked, { timeout: 10_000 }).toBeGreaterThanOrEqual(before + 4);

		expect(await frames()).toBe(0);
		// So that a count of 0 cannot come from an event that never arrives.
		await page.evaluate(async () => {
			window.__ventusMap?.triggerRepaint();
			await window.__ventusMap?.once('render');
		});
		expect(await frames()).toBe(1);
	}
);

test.for<TileBehaviour>(['silent', 'stalled', 'cut'])(
	'a real server whose tiles are %s at first brings the detailed map once it works',
	async (behaviour, { startSite, serveTiles }) => {
		const server = await serveTiles(behaviour);
		const site = await startSite({ tilesUrl: server.url });
		const page = await openGlobe(site, [], { answer: 1_000, retry: 500 }, { direct: true });
		await expectOutlines(page);
		// An attempt has failed too: its requests leave traces in the cache like those of the map.
		const attempts = () => server.requests.filter((path) => path === '/planet').length;
		await expect.poll(attempts, { timeout: 10_000 }).toBeGreaterThanOrEqual(3);

		server.behaviour = 'answer';

		await expectDetailedMap(page);
		await expectNoTileMissing(page);
	}
);

test('a real server that is slow brings the detailed map although each tile takes longer than the waiting time', async ({
	startSite,
	serveTiles
}) => {
	const server = await serveTiles('silent');
	const site = await startSite({ tilesUrl: server.url });
	const page = await openGlobe(site, [], { answer: 1_000, retry: 500 }, { direct: true });
	await expectOutlines(page);

	server.behaviour = 'slow';

	await expectDetailedMap(page);
	await expectNoTileMissing(page);
});

test('while the tiles of a real server break off, no frames are drawn, also during further attempts', async ({
	startSite,
	serveTiles
}) => {
	const server = await serveTiles('cut');
	const site = await startSite({ tilesUrl: server.url });
	const page = await openGlobe(site, [], { answer: 500, retry: 500 }, { direct: true });
	await expectOutlines(page);
	const frames = await countFrames(page);

	const before = server.requests.length;
	const attempts = () => server.requests.slice(before).filter((path) => path === '/planet').length;
	await expect.poll(attempts, { timeout: 10_000 }).toBeGreaterThanOrEqual(4);

	expect(await frames()).toBe(0);
	// The attempts did ask for tiles.
	expect(server.requests.slice(before).some((path) => path.endsWith('.pbf'))).toBe(true);
});

test.for([
	[1280, 800],
	[360, 640]
] as const)(
	'at %i × %i the message, the panel and the buttons do not cover each other',
	async ([width, height], { startSite }) => {
		// With the stations, which bring the scale into the panel.
		const site = await startSite({ network: await savedNetwork() });
		const page = await openGlobe(site, [[TILES_URL, 'refused']], {}, { width, height });
		await stationsDrawn(page);
		for (const language of ['ru', 'en'] as const) {
			await page.click(`header button[lang=${language}]`);
			await waitForMessage(page, NO_TILES[language]);

			expect(await overlaps(page, PARTS)).toEqual([]);
		}
	}
);

test('the message follows the switch and does not cover the globe', async ({ startSite }) => {
	const site = await startSite();
	for (const [width, height] of [
		[1280, 800],
		[360, 640]
	] as const) {
		const page = await openGlobe(site, [[TILES_URL, 'refused']], {}, { width, height });
		for (const language of ['ru', 'en'] as const) {
			await page.click(`header button[lang=${language}]`);
			await waitForMessage(page, NO_TILES[language]);

			// The distance of the corner of the message that is nearest to the middle of the globe.
			const { distance, radius } = await page.evaluate(() => {
				const map = window.__ventusMap;
				const text = document.querySelector('.globe [role=status] p')?.getBoundingClientRect();
				const canvas = map?.getCanvas().getBoundingClientRect();
				if (!text || !canvas) throw new Error('no message or no globe');
				const [middleX, middleY] = [canvas.left + canvas.width / 2, canvas.top + canvas.height / 2];
				const x = Math.max(middleX - text.right, text.left - middleX);
				const y = Math.max(middleY - text.bottom, text.top - middleY);
				return {
					distance: Math.hypot(Math.max(x, 0), Math.max(y, 0)),
					radius: 0.45 * Math.min(canvas.width, canvas.height)
				};
			});
			expect(distance).toBeGreaterThan(radius);
		}
	}
});

test('without WebGL2 the page says so in the chosen language and loads no map', async ({
	startSite
}) => {
	const site = await startSite();
	const page = await site.open('/globe', { webGl: false });
	const text = () => page.$eval('.globe [role=alert]', (element) => element.textContent?.trim());
	await page.waitForSelector('.globe [role=alert]');

	expect(await text()).toMatch(/^This browser cannot draw the globe: it needs WebGL 2/);
	expect(await page.$('canvas')).toBeNull();

	await page.click('header button[lang=ru]');
	await expect.poll(text).toMatch(/^Этот браузер не может нарисовать глобус: нужен WebGL 2/);
});
