import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import { savedNetwork, type Network, type Row } from './fake-backend.ts';
import { openGlobe, settle, stationsDrawn } from './globe.ts';
import { test } from './site.ts';
import { savedTiles, TILES_URL } from './tiles.ts';

type Place = readonly [lng: number, lat: number];

/** The middle of the first view, and the place on the other side of the globe. */
const MIDDLE: Place = [5, 48];
const OPPOSITE: Place = [-175, -48];

/** A network with one station at each place. Its id is the name that the test gives it. */
async function networkAt(
	places: Readonly<Record<string, { at: Place; temperature?: number }>>
): Promise<Network> {
	const { sources, stations, current } = await savedNetwork();
	const [station, measured] = [stations[0], current.find((row) => row.temperature != null)];
	const rows = Object.entries(places)
		.toSorted(([a], [b]) => (a < b ? -1 : 1))
		.map(([name, { at, temperature = null }]) => ({
			place: { station: name, name, source: 'dmi', lon: at[0], lat: at[1] },
			temperature
		}));
	return {
		sources,
		stations: rows.map(({ place }): Row => ({ ...station, ...place })),
		current: rows.map(({ place, temperature }): Row => ({ ...measured, ...place, temperature }))
	};
}

function jump(page: Page, center: Place, zoom?: number): Promise<void> {
	return page
		.evaluate((to) => void window.__ventusMap?.jumpTo(to), {
			center: [...center] as [number, number],
			...(zoom !== undefined && { zoom })
		})
		.then(() => settle(page));
}

/** The stations that MapLibre finds where this place is on the screen, with their colours. */
function found(page: Page, [lng, lat]: Place): Promise<{ station: string; colour: string }[]> {
	return page.evaluate(
		(place) => {
			const map = window.__ventusMap;
			if (!map) throw new Error('no map');
			return map
				.queryRenderedFeatures(map.project(place), { layers: ['stations'] })
				.map(({ layer, properties }) => {
					// Evaluated for this station, so it is the colour that it is drawn with.
					const { r, g, b } = (layer.paint as Record<string, unknown>)['circle-color'] as {
						[channel in 'r' | 'g' | 'b']: number;
					};
					const hex = [r, g, b].map((c) =>
						Math.round(c * 255)
							.toString(16)
							.padStart(2, '0')
					);
					return { station: String(properties.station), colour: `#${hex.join('')}` };
				});
		},
		[lng, lat] as [number, number]
	);
}

/** The colour on the screen at this place, each channel from 0 to 255. */
function pixel(page: Page, [lng, lat]: Place): Promise<number[]> {
	return page.evaluate(
		(place) =>
			new Promise<number[]>((resolve) => {
				const map = window.__ventusMap;
				const gl = map?.getCanvas().getContext('webgl2');
				if (!map || !gl) throw new Error('no map');
				// What was drawn can be read only until the browser shows it.
				map.once('render', () => {
					const { x, y } = map.project(place);
					const ratio = map.getPixelRatio();
					const colour = new Uint8Array(4);
					const fromBottom = gl.drawingBufferHeight - 1 - Math.floor(y * ratio);
					gl.readPixels(Math.floor(x * ratio), fromBottom, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, colour);
					resolve([...colour.slice(0, 3)]);
				});
				map.triggerRepaint();
			}),
		[lng, lat] as [number, number]
	);
}

/** Whether the stations change what is on the screen at this place. */
async function isDrawn(page: Page, place: Place): Promise<boolean> {
	const show = (all: boolean) =>
		page
			.evaluate((filter) => void window.__ventusMap?.setFilter('stations', filter), all)
			.then(() => settle(page));
	const withStations = await pixel(page, place);
	await show(false);
	const without = await pixel(page, place);
	await show(true);
	return String(withStations) !== String(without);
}

/** Whether a place is more than 90° away from `OPPOSITE`. From there it can never be seen. */
function isBehind([lng, lat]: readonly [number, number]): boolean {
	const radians = (degrees: number) => (degrees * Math.PI) / 180;
	const [a, b] = [radians(lat), radians(OPPOSITE[1])];
	const cosine =
		Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos(radians(lng - OPPOSITE[0]));
	return cosine < 0;
}

/** The temperatures of the map's own copy of the data, by station. */
function sourceData(page: Page): Promise<Record<string, number | null>> {
	return page.evaluate(async () => {
		// What layer.ts gives to the map.
		const source = window.__ventusMap?.getSource('stations') as unknown as {
			getData(): Promise<{ features: { properties: { station: string; temperature?: number } }[] }>;
		};
		const { features } = await source.getData();
		return Object.fromEntries(
			features.map(({ properties }) => [properties.station, properties.temperature ?? null])
		);
	});
}

test('every station of the saved network is on the globe, with its temperature', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite());

	const onGlobe = await sourceData(page);

	const { stations, current } = await savedNetwork();
	const temperatures = new Map(current.map((row) => [row.station, row.temperature]));
	const wrong = stations.filter(
		({ station }) => onGlobe[station] !== (temperatures.get(station) ?? null)
	);
	expect(wrong.map(({ station }) => station)).toEqual([]);
	expect(Object.keys(onGlobe)).toHaveLength(stations.length);
	expect(await page.$eval('section', (legend) => legend.textContent)).toContain('18,720 stations');
});

test('a point has the colour of its temperature, also at 0 °C, and is grey without one', async ({
	startSite
}) => {
	const places = { cold: [5, 48], zero: [5.3, 48], warm: [5, 48.2], none: [5.3, 48.2] } as const;
	const network = await networkAt({
		cold: { at: places.cold, temperature: -20 },
		zero: { at: places.zero, temperature: 0 },
		warm: { at: places.warm, temperature: 25 },
		none: { at: places.none }
	});
	const page = await openGlobe(await startSite({ network }));
	await jump(page, MIDDLE, 8);

	const seen: Record<string, string | undefined> = {};
	for (const [name, place] of Object.entries(places)) {
		const [point, ...others] = await found(page, place);
		expect([point?.station, others]).toEqual([name, []]);
		seen[name] = point?.colour;
		// The middle of the point on the screen is this colour, a little darkened by the glow.
		const hex = point?.colour ?? '';
		const drawnColour = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
		(await pixel(page, place)).forEach((channel, i) => {
			expect(channel).toBeGreaterThan((drawnColour[i] ?? NaN) * 0.8);
			expect(channel).toBeLessThanOrEqual((drawnColour[i] ?? NaN) + 1);
		});
	}
	// The scale names colours for -20, -5, 5 and 25 °C. 0 °C lies half way between two of them.
	expect(seen).toEqual({ cold: '#4a68ff', zero: '#ab8be9', warm: '#ffd052', none: '#6b757e' });
});

test('stations behind the globe are not drawn and do not react', async ({ startSite }) => {
	const network = await networkAt({
		here: { at: MIDDLE, temperature: 25 },
		behind: { at: OPPOSITE, temperature: 25 }
	});
	const page = await openGlobe(await startSite({ network }));

	for (const [name, place] of [
		['here', MIDDLE],
		['behind', OPPOSITE]
	] as const) {
		await jump(page, place);
		expect((await found(page, place)).map(({ station }) => station)).toEqual([name]);
		expect(await isDrawn(page, place)).toBe(true);
	}

	// Turned a little, so that the two do not lie one behind the other.
	await jump(page, [MIDDLE[0] + 3, MIDDLE[1]]);
	expect(await found(page, OPPOSITE)).toEqual([]);
	expect(await isDrawn(page, OPPOSITE)).toBe(false);
});

test('on the far side none of the saved stations reacts at its place', async ({ startSite }) => {
	const page = await openGlobe(await startSite());
	await jump(page, OPPOSITE);

	const { stations } = await savedNetwork();
	const far = stations.map(({ lon, lat }) => [lon, lat] as [number, number]).filter(isBehind);
	const reacting = await page.evaluate((places) => {
		const map = window.__ventusMap;
		if (!map) throw new Error('no map');
		return places.filter(
			(place) => map.queryRenderedFeatures(map.project(place), { layers: ['stations'] }).length > 0
		);
	}, far);

	expect(far.length).toBeGreaterThan(18_000);
	expect(reacting).toEqual([]);
});

test('a station on the edge of the tiles of the map is drawn', async ({ startSite }) => {
	const places: Record<string, Place> = {
		corner: [0, 0],
		'just west': [-0.000001, 20],
		'just north': [20, 0.000001],
		'date line east': [180, 40],
		'date line west': [-180, -40]
	};
	const network = await networkAt(
		Object.fromEntries(
			Object.entries(places).map(([name, at]) => [name, { at, temperature: 25 }] as const)
		)
	);
	const page = await openGlobe(await startSite({ network }));

	for (const [name, place] of Object.entries(places)) {
		await jump(page, place);
		expect((await pixel(page, place))[0], name).toBeGreaterThan(200);
	}
});

test('the stations appear although the tile server fails', async ({ startSite }) => {
	const network = await networkAt({ here: { at: MIDDLE, temperature: 25 } });
	const page = await openGlobe(await startSite({ network }), {
		answers: [[TILES_URL, { status: 500 }]],
		// MapLibre writes the error as an object, of which the test sees no text.
		expectedErrors: [/JSHandle@error/]
	});

	expect((await found(page, MIDDLE)).map(({ station }) => station)).toEqual(['here']);
	expect((await pixel(page, MIDDLE))[0]).toBeGreaterThan(200);
});

test('the page says that our server has no data yet, and shows the stations when it has', async ({
	startSite
}) => {
	const network = await networkAt({ here: { at: MIDDLE, temperature: 25 } });
	const site = await startSite({ network, behaviour: { kind: 'limit', retryAfterSecs: 1 } });
	const page = await site.open('/globe', { answers: await savedTiles() });
	await page.waitForFunction(() =>
		document
			.querySelector('main')
			?.textContent?.includes('The server has not read the stations yet')
	);

	site.backend.behaviour = { kind: 'answer' };

	await stationsDrawn(page);
	expect((await found(page, MIDDLE)).map(({ station }) => station)).toEqual(['here']);
	expect(await page.$eval('main', (main) => main.textContent)).not.toContain('has not read');
});

test('after an error the button loads the stations', async ({ startSite }) => {
	const network = await networkAt({ here: { at: MIDDLE, temperature: 25 } });
	const site = await startSite({ network });
	const page = await site.open('/', {
		language: 'ru',
		answers: await savedTiles(),
		expectedErrors: [/no connection/, /JSHandle@error/]
	});
	await page.evaluateOnNewDocument(() => {
		const original = window.fetch.bind(window);
		let failed = false;
		const failOnce = (input: string, init?: RequestInit) => {
			if (failed || !input.endsWith('/api/network')) return original(input, init);
			failed = true;
			return Promise.reject(new TypeError('no connection'));
		};
		Object.assign(window, { fetch: failOnce });
	});
	await page.goto(`${site.url}/globe`);
	await page.waitForSelector('main [role=alert]');
	expect(await page.$eval('main [role=alert]', (text) => text.textContent)).toMatch(
		/^Не удалось загрузить станции\./
	);

	await page.click('main [role=alert] + button');

	await stationsDrawn(page);
	expect((await found(page, MIDDLE)).map(({ station }) => station)).toEqual(['here']);
	expect(await page.$('main [role=alert]')).toBeNull();
});

test('with all stations the globe draws no frames for 10 seconds while nobody touches it', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite());

	const frames = await page.evaluate(async () => {
		const map = window.__ventusMap;
		if (!map) throw new Error('no map');
		let count = 0;
		map.on('render', () => count++);
		await new Promise((resolve) => setTimeout(resolve, 10_000));
		const idle = count;
		// So that a count of 0 cannot come from an event that never arrives.
		map.triggerRepaint();
		await map.once('render');
		return { idle, afterwards: count };
	});

	expect(frames).toEqual({ idle: 0, afterwards: 1 });
});

test('the switch changes names, legend and accessible names, and keeps the stations', async ({
	startSite
}) => {
	const page = await openGlobe(await startSite(), { language: 'ru' });
	const { stations, current } = await savedNetwork();
	const measured = new Set(current.flatMap((r) => (r.temperature != null ? [r.station] : [])));
	const places = [...measured].slice(0, 20).map((id): Place => {
		const row = stations.find(({ station }) => station === id);
		return [Number(row?.lon), Number(row?.lat)];
	});
	const state = async () => {
		const colours = [];
		for (const place of places) colours.push(await found(page, place));
		return page.evaluate(
			(colours) => {
				const map = window.__ventusMap;
				const text = (selector: string) => document.querySelector(selector)?.textContent ?? '';
				return {
					kept: {
						colours,
						paint: map?.getPaintProperty('stations', 'circle-color'),
						loads: performance
							.getEntriesByType('resource')
							.filter(({ name }) => name.endsWith('/api/network')).length
					},
					names: JSON.stringify(map?.getLayoutProperty('places', 'text-field')),
					canvas: map?.getCanvas().ariaLabel,
					scale: document.querySelector('section [role=img]')?.ariaLabel,
					legend: text('section').replace(/\s+/g, ' ')
				};
			},
			colours as { station: string; colour: string }[][]
		);
	};
	const before = await state();
	const stationsBefore = await sourceData(page);
	expect(before.kept.colours.every((points) => points.length > 0)).toBe(true);
	expect(before.kept.loads).toBe(1);
	expect(before.names).toContain('name:ru');
	expect(before.canvas).toMatch(/^Глобус\. /);
	expect(before.scale).toMatch(/^Цвета от синего при -60,0/);
	expect(before.legend).toMatch(/18 720 станций.*Получено: .* г\., \d\d:\d\d (GMT|UTC)/);

	await page.click('header button[lang=en]');
	await settle(page);

	const after = await state();
	expect(after.kept).toEqual(before.kept);
	expect(await sourceData(page)).toEqual(stationsBefore);
	expect(after.names).not.toContain('name:ru');
	expect(after.canvas).toMatch(/^Globe\. /);
	expect(after.scale).toMatch(/^Colours from blue at -60\.0/);
	expect(after.legend).toMatch(/18,720 stations.*Data read: .* [AP]M (GMT|UTC)/);
});

test.for([
	[1920, 1080, 'en'],
	[360, 640, 'ru']
] as const)(
	'at %i × %i the globe fills the window below the header, and nothing scrolls (%s)',
	async ([width, height, language], { startSite }) => {
		const page = await openGlobe(await startSite(), { width, height, language });

		const { globe, header, legend, ...others } = await page.evaluate(() => {
			const box = (selector: string) =>
				document.querySelector(selector)?.getBoundingClientRect().toJSON() as DOMRect;
			const { scrollHeight, scrollWidth } = document.documentElement;
			return {
				globe: box('.globe canvas'),
				header: box('header'),
				legend: box('section'),
				buttons: box('.globe button').top,
				scrolls: scrollHeight > innerHeight || scrollWidth > innerWidth
			};
		});

		expect(globe).toMatchObject({ left: 0, right: width, top: header.bottom, bottom: height });
		expect(others.scrolls).toBe(false);
		expect(legend.top).toBeGreaterThan(header.bottom);
		expect(legend.left).toBeGreaterThan(0);
		expect(legend.right).toBeLessThan(width);
		expect(legend.bottom).toBeLessThan(others.buttons);
	}
);
