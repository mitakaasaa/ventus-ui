// The tiles are read back with the library with which MapLibre reads them. The names on the drawn globe:
// tests/browser/moved-names.browser.ts.
import {
	createExpression,
	featureFilter,
	type SymbolLayerSpecification
} from '@maplibre/maplibre-gl-style-spec';
import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';
import type { AddProtocolAction } from 'maplibre-gl';
import { readdirSync, readFileSync } from 'node:fs';
import { PbfReader } from 'pbf';
import { afterEach, describe, expect, test, vi } from 'vitest';
import countryLevels from './country-levels.json';
import {
	addMovedNames,
	MOVED_COUNTRIES,
	requestTile,
	withMovedNames,
	type CountryName
} from './moved-names';
import { writeField } from './protobuf';
import { globeStyle } from './style';

const FIXTURES = new URL('../../../tests/fixtures/tiles/', import.meta.url);

interface Tile {
	readonly z: number;
	readonly x: number;
	readonly y: number;
	readonly bytes: Uint8Array<ArrayBuffer>;
}

const saved: Tile[] = ['./', 'near/'].flatMap((folder) =>
	readdirSync(new URL(folder, FIXTURES))
		.filter((file) => file.endsWith('.pbf.gz'))
		.map((file) => {
			const [z = NaN, x = NaN, y = NaN] = file.split(/[-.]/).map(Number);
			return { z, x, y, bytes: Bun.gunzipSync(readFileSync(new URL(folder + file, FIXTURES))) };
		})
);

const moved = Object.entries<CountryName>(countryLevels).flatMap(([code, { moved: to }]) =>
	to ? [{ code, ...to }] : []
);

const read = (bytes: Uint8Array) => new VectorTile(new PbfReader(bytes));
const addressOf = ({ z, x, y }: Omit<Tile, 'bytes'>) => `https://tiles.test/v1/${z}/${x}/${y}.pbf`;

function featuresOf(bytes: Uint8Array, layerName = 'place'): VectorTileFeature[] {
	const layer = read(bytes).layers[layerName];
	return Array.from({ length: layer?.length ?? 0 }, (_, i) => layer?.feature(i)).filter(
		(feature) => feature !== undefined
	);
}

/** Where a place lies: the tile of a level, and how far from its left and upper edge, from 0 to 1. */
function find({ lng, lat }: { lng: number; lat: number }, z: number) {
	const down = Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);
	const [across, below] = [((lng + 180) / 360) * 2 ** z, (0.5 - down) * 2 ** z];
	const [x, y] = [Math.floor(across), Math.floor(below)];
	return { z, x, y, right: across - x, down: below - y };
}

/** What the layer `places` makes of a feature. */
const places = globeStyle({
	colours: {
		land: '#000001',
		sea: '#000002',
		coast: '#000003',
		border: '#000004',
		continent: '#000005',
		country: '#000006',
		city: '#000007'
	},
	fonts: {},
	lang: 'en',
	tilesUrl: ''
}).layers.find((layer): layer is SymbolLayerSpecification => layer.id === 'places');

function isDrawn({ properties }: VectorTileFeature, zoom: number): boolean {
	return featureFilter(places?.filter, 'filter').filter({ zoom }, { type: 'Point', properties });
}

const countriesDrawn = (bytes: Uint8Array, zoom: number) =>
	featuresOf(bytes).filter((one) => one.properties.class === 'country' && isDrawn(one, zoom));

afterEach(() => vi.unstubAllGlobals());

describe('a moved name', () => {
	test('is written into the one tile of each level that has its place, from the first level on', () => {
		expect(moved.length).toBeGreaterThan(50);
		for (const name of moved) {
			for (let z = 0; z <= 10; z++) {
				const { right, down, ...id } = find(name, z);
				const added = featuresOf(withMovedNames(new Uint8Array(), id)).filter(
					({ properties }) => properties.iso_a2 === name.code
				);

				const label = `${name.code} at level ${z}`;
				// The tiles have a country from the level before its rank on.
				expect(added.length, label).toBe(z >= name.rank - 1 ? 1 : 0);
				const [feature] = added;
				if (!feature) continue;
				expect(feature.type, label).toBe(1);
				const [point] = feature.loadGeometry().flat();
				expect(Math.abs((point?.x ?? NaN) - right * 4096), label).toBeLessThanOrEqual(1);
				expect(Math.abs((point?.y ?? NaN) - down * 4096), label).toBeLessThanOrEqual(1);
				const others = [
					{ ...id, x: id.x + 1 },
					{ ...id, y: id.y - 1 }
				].flatMap((other) => featuresOf(withMovedNames(new Uint8Array(), other)));
				expect(
					others.map(({ properties }) => properties.iso_a2),
					label
				).not.toContain(name.code);
			}
		}
	});

	test('is drawn like the original: text, size, importance and colour in both languages', () => {
		const originals = new Map(
			saved
				.flatMap(({ bytes }) => featuresOf(bytes))
				.filter(({ properties }) => properties.class === 'country')
				.map(({ properties }) => [properties.iso_a2, properties])
		);
		const [en, ru] = (['en', 'ru'] as const).map(
			(lang) =>
				globeStyle({ colours: {} as never, fonts: {}, lang, tilesUrl: '' }).layers.find(
					({ id }) => id === 'places'
				)?.layout as SymbolLayerSpecification['layout']
		);
		const expressions = {
			en: en?.['text-field'],
			ru: ru?.['text-field'],
			size: places?.layout?.['text-size'],
			importance: places?.layout?.['symbol-sort-key'],
			colour: places?.paint?.['text-color']
		};
		const lookOf = (properties: VectorTileFeature['properties']) =>
			Object.fromEntries(
				Object.entries(expressions).map(([name, expression]) => {
					const parsed = createExpression(expression, name === 'size' ? 'text-size' : name);
					if (parsed.result === 'error') throw new Error(`${name} is not understood`);
					return [name, parsed.value.evaluate({ zoom: 4 }, { type: 'Point', properties })];
				})
			);

		const compared = moved.flatMap((name) => {
			const original = originals.get(name.code);
			if (!original) return [];
			const id = find(name, 10);
			const [copy] = featuresOf(withMovedNames(new Uint8Array(), id));
			expect(lookOf(copy?.properties ?? {}), name.code).toEqual(lookOf(original));
			return [name.code];
		});

		expect(compared.length).toBeGreaterThan(30);
	});

	test('takes the place of the original: no saved tile draws a country twice', () => {
		const codes = saved.flatMap((tile) => {
			const drawn = countriesDrawn(withMovedNames(tile.bytes, tile), Math.min(tile.z, 6));
			const inTile = drawn.filter((feature) => {
				const [point] = feature.loadGeometry().flat();
				return point && point.x >= 0 && point.x < 4096 && point.y >= 0 && point.y < 4096;
			});
			const found = inTile.map(({ properties }) => String(properties.iso_a2));
			expect(found, `${tile.z}/${tile.x}/${tile.y}`).toEqual([...new Set(found)]);
			return found;
		});

		expect(codes).toEqual(expect.arrayContaining(['ID', 'GB', 'DK', 'DE', 'FR']));
	});

	test('comes with its tile: without it a country has no name at the old place either', () => {
		const whole = saved.find(({ z }) => z === 0);
		if (!whole) throw new Error('no tile of the whole world');
		const names = (bytes: Uint8Array) =>
			countriesDrawn(bytes, 0).map(({ properties }) => properties['name:en']);

		expect(featuresOf(whole.bytes).map(({ properties }) => properties['name:en'])).toContain(
			'Indonesia'
		);
		expect(names(whole.bytes)).not.toContain('Indonesia');
		expect(names(withMovedNames(whole.bytes, whole))).toContain('Indonesia');
	});
});

describe('a tile with moved names', () => {
	test('has everything else that it had before', () => {
		const contents = (bytes: Uint8Array) =>
			Object.fromEntries(
				Object.keys(read(bytes).layers).map((name) => [
					name,
					featuresOf(bytes, name)
						.filter(({ properties }) => !properties.moved)
						.map((one) => [one.id, one.type, one.properties, one.loadGeometry()])
				])
			);
		// Larger ones take seconds.
		const changed = saved.filter(
			(tile) => tile.bytes.length < 300_000 && withMovedNames(tile.bytes, tile) !== tile.bytes
		);

		expect(changed.length).toBeGreaterThan(5);
		for (const tile of changed) {
			expect(contents(withMovedNames(tile.bytes, tile))).toEqual(contents(tile.bytes));
		}
	});

	test('gets a layer for the names if it has none', () => {
		const water = Uint8Array.from(writeField(3, writeField(1, 'water')));
		const id = find(moved[0] ?? { lng: NaN, lat: NaN }, 10);

		const tile = withMovedNames(water, id);

		expect(tile.subarray(0, water.length)).toEqual(water);
		expect(featuresOf(tile).map(({ properties }) => properties.iso_a2)).toEqual([moved[0]?.code]);
	});

	test('keeps to the steps of the layer that is there', () => {
		const name = moved[0] ?? { lng: NaN, lat: NaN };
		const { right, ...id } = find(name, 10);
		const layer = [...writeField(1, 'place'), ...writeField(5, 512), ...writeField(15, 2)];

		const [feature] = featuresOf(withMovedNames(Uint8Array.from(writeField(3, layer)), id));

		expect(feature?.extent).toBe(512);
		expect(feature?.loadGeometry()[0]?.[0]?.x).toBeCloseTo(right * 512, -1);
	});

	test.each([
		['is cut off', (bytes: Uint8Array<ArrayBuffer>) => bytes.slice(0, 40_000)],
		['is no tile', () => new TextEncoder().encode('<!doctype html><title>Error</title>')]
	])('stays as it is if it %s, so that MapLibre reports it', (_case, broken) => {
		const whole = saved.find(({ z }) => z === 0);
		const bytes = broken(whole?.bytes ?? new Uint8Array());

		expect(withMovedNames(bytes, { z: 0, x: 0, y: 0 })).toBe(bytes);
	});
});

describe('the requests', () => {
	const withName = { z: 0, x: 0, y: 0 };
	/** In the Pacific, west of South America. */
	const withoutName = { z: 5, x: 5, y: 20 };

	test('only tiles that get a name are loaded in a different way', () => {
		expect(requestTile(addressOf(withName), 'Tile')).toEqual({
			url: `moved-names://${addressOf(withName)}`
		});
		expect(requestTile(addressOf(withoutName), 'Tile')).toBeUndefined();
		expect(requestTile(addressOf(withName), 'Source')).toBeUndefined();
		expect(requestTile('https://tiles.test/planet', 'Tile')).toBeUndefined();
	});

	test.each([
		'https://tiles.openfreemap.org/planet/20261227_080001_pt/0/0/0.pbf',
		'https://tiles.test/0/0/0',
		'https://tiles.test/0/0/0@2x.mvt?key=1/2/3',
		'http://127.0.0.1:3000/5/20/0/0/0.pbf'
	])('the tile is read from the address %s', (address) => {
		expect(requestTile(address, 'Tile')).toBeDefined();
	});

	class AJAXError extends Error {
		constructor(
			readonly status: number,
			readonly statusText: string,
			readonly url: string,
			readonly body: Blob
		) {
			super(statusText);
		}
	}

	/** Loads a tile as MapLibre does it, with this answer of the server. */
	function load(answer: () => Promise<Response>, abort = new AbortController()) {
		const fetching = vi.fn<(address: string, options: RequestInit) => Promise<Response>>(answer);
		vi.stubGlobal('fetch', fetching);
		const protocols = new Map<string, AddProtocolAction>();
		addMovedNames({
			addProtocol: (name, action) => void protocols.set(name, action),
			AJAXError
		});
		const { url } = requestTile(addressOf(withName), 'Tile') ?? { url: '' };
		const action = protocols.get(url.slice(0, url.indexOf('://')));
		if (!action) throw new Error('nobody loads this address');
		return { loaded: action({ url, headers: { Accept: 'x' } }, abort), fetching };
	}

	test('a tile comes from its own address and has the moved names', async () => {
		const whole = saved.find(({ z }) => z === 0);
		const { loaded, fetching } = load(() => Promise.resolve(new Response(whole?.bytes)));

		const { data } = await loaded;

		expect(fetching).toHaveBeenCalledOnce();
		expect(fetching.mock.calls[0]).toMatchObject([
			addressOf(withName),
			{ headers: { Accept: 'x' } }
		]);
		const names = featuresOf(new Uint8Array(data as ArrayBuffer)).filter(
			({ properties }) => properties.moved
		);
		expect(names.map(({ properties }) => properties.iso_a2)).toContain('ID');
	});

	test('a tile that the server does not have fails with its status, as without moved names', async () => {
		const { loaded } = load(() => Promise.resolve(new Response('', { status: 404 })));

		await expect(loaded).rejects.toMatchObject({ status: 404, url: addressOf(withName) });
		await expect(loaded).rejects.toBeInstanceOf(AJAXError);
	});

	test('a server that cannot be reached is an error with the status 0', async () => {
		const { loaded } = load(() => Promise.reject(new TypeError('NetworkError')));

		await expect(loaded).rejects.toMatchObject({ status: 0, url: addressOf(withName) });
	});

	test('a request that is not needed any more is cancelled, which is no error of the server', async () => {
		const abort = new AbortController();
		const { loaded, fetching } = load(
			() =>
				new Promise((_, reject) => {
					abort.signal.addEventListener('abort', () => reject(abort.signal.reason as Error));
				}),
			abort
		);

		abort.abort();

		await expect(loaded).rejects.toMatchObject({ name: 'AbortError' });
		expect(fetching.mock.calls[0]?.[1].signal).toBe(abort.signal);
	});
});

test('the countries with moved names are those of country-levels.json', () => {
	expect(MOVED_COUNTRIES).toEqual(moved.map(({ code }) => code));
});
