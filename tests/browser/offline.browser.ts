// The page of `bun run offline`. That the command starts and ends: scripts/offline.test.ts.
import type { Page } from 'puppeteer-core';
import { expect, onTestFinished } from 'vitest';
import { savedNetwork } from './fake-backend.ts';
import { jump, stationsDrawn, type Place } from './globe.ts';
import { startOffline } from './offline.ts';
import { FIRST_START, startFirefox, test } from './site.ts';

test.beforeAll(startFirefox, FIRST_START);

const SWITZERLAND: Place = [8.23, 46.8];

/** Which tiles the map and the names within 300 pixels of the middle come from, by layer. */
function tilesInTheMiddle(page: Page): Promise<Record<string, string[]>> {
	return page.evaluate(() => {
		const map = window.__ventusMap;
		if (!map) throw new Error('no map');
		const { clientWidth: width, clientHeight: height } = map.getContainer();
		const found: Record<string, Set<string>> = {};
		for (const feature of map.queryRenderedFeatures(
			[
				[width / 2 - 300, height / 2 - 300],
				[width / 2 + 300, height / 2 + 300]
			],
			{ layers: ['borders', 'places', 'sea'] }
		)) {
			// Not in the types: the tile that the feature was drawn for.
			const tile = ['_z', '_x', '_y'].map((name) => String(Reflect.get(feature, name))).join('/');
			(found[feature.layer.id] ??= new Set()).add(tile);
		}
		return Object.fromEntries(Object.entries(found).map(([layer, tiles]) => [layer, [...tiles]]));
	});
}

test('the globe is complete, fine from nearby, and asks only 127.0.0.1', async ({ browsers }) => {
	const site = await startOffline();
	const context = await (await browsers.get('mouse', true)).createBrowserContext();
	onTestFinished(() => context.close());
	const page = await context.newPage();
	const requests: string[] = [];
	const answers = new Map<string, number>();
	const errors: string[] = [];
	page.on('request', (request) => void requests.push(request.url()));
	page.on('response', (answer) => void answers.set(answer.url(), answer.status()));
	page.on('console', (line) => void (line.type() === 'error' && errors.push(line.text())));
	page.on('pageerror', (error) => void errors.push(String(error)));
	await page.evaluateOnNewDocument(() => void Object.assign(window, { __ventusTest: true }));
	await page.setViewport({ width: 1280, height: 800 });

	await page.goto(`${site.url}/globe`);
	await stationsDrawn(page);

	const { stations } = await savedNetwork();
	const onGlobe = await page.evaluate(async () => {
		const source = window.__ventusMap?.getSource('stations') as unknown as {
			getData(): Promise<{ features: unknown[] }>;
		};
		return (await source.getData()).features.length;
	});
	expect(onGlobe).toBe(stations.length);
	expect(await page.$eval('section', (legend) => legend.textContent)).toContain('18,720 stations');
	expect(await tilesInTheMiddle(page)).toMatchObject({
		borders: expect.arrayContaining([expect.any(String)]),
		places: expect.arrayContaining([expect.any(String)])
	});

	const tiles = new URL(site.tilesUrl).origin;
	for (const [tile, layer] of [
		['3/4/2', 'borders'],
		['4/8/5', 'borders'],
		['5/16/11', 'borders'],
		['6/33/22', 'borders'],
		['7/66/45', 'borders'],
		['8/133/90', 'borders'],
		// No border goes through these two, only lakes are there.
		['9/267/180', 'sea'],
		['10/535/361', 'sea']
	] as const) {
		await jump(page, SWITZERLAND, Number(tile.split('/')[0]));

		// MapLibre enlarges a lower level only for a tile that answers 404.
		expect(answers.get(`${tiles}/${tile}.pbf`), tile).toBe(200);
		expect((await tilesInTheMiddle(page))[layer], tile).toContain(tile);
	}

	const servers = requests
		.filter((url) => url.startsWith('http'))
		.map((url) => new URL(url).origin);
	expect([...new Set(servers)].toSorted()).toEqual([site.url, tiles].toSorted());
	expect(servers.every((origin) => new URL(origin).hostname === '127.0.0.1')).toBe(true);
	// What the page does not tell of, such as a socket, ends at the proxy of Firefox.
	expect(browsers.takeEscaped()).toEqual([]);
	expect(site.escaped).toEqual([]);
	expect(errors).toEqual([]);
}, 60_000);
