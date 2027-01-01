// The tiles are read back with the library with which MapLibre reads them. The names on the drawn globe:
// tests/browser/moved-names.browser.ts.
import {
	createExpression,
	featureFilter,
	type SymbolLayerSpecification
} from '@maplibre/maplibre-gl-style-spec';
import { VectorTile, type VectorTileFeature } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { describe, expect, test } from 'vitest';
import { savedTiles } from '../../../tests/saved-tiles';
import countryLevels from './country-levels.json';
import { MOVED_COUNTRIES, withMovedNames, type CountryName } from './moved-names';
import { writeField } from './protobuf';
import { globeStyle } from './style';
import { MAX_ZOOM } from './view';

const saved = savedTiles();

const moved = Object.entries<CountryName>(countryLevels).flatMap(([code, { moved: to }]) =>
	to ? [{ code, ...to }] : []
);

const read = (bytes: Uint8Array) => new VectorTile(new PbfReader(bytes));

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
			// At the closest level every country has its name.
			const drawn = countriesDrawn(withMovedNames(tile.bytes, tile), MAX_ZOOM);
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
			countriesDrawn(bytes, MAX_ZOOM).map(({ properties }) => properties['name:en']);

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

test('the countries with moved names are those of country-levels.json', () => {
	expect(MOVED_COUNTRIES).toEqual(moved.map(({ code }) => code));
});
