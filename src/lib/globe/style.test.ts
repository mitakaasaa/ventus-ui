import {
	createExpression,
	featureFilter,
	validateStyleMin,
	type StyleSpecification
} from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, test, vi } from 'vitest';
import type { Lang } from '../i18n';
import {
	globeStyle,
	hideOutlines,
	LABEL_LAYERS,
	renewTiles,
	setLabelLanguage,
	showContinents,
	showOutlines,
	type GlobeColours
} from './style';
import { MAX_ZOOM } from './view';
import outlines from '../../../static/globe/outlines.json';

const colours: GlobeColours = {
	land: '#000001',
	sea: '#000002',
	coast: '#000003',
	border: '#000004',
	continent: '#000005',
	country: '#000006',
	city: '#000007'
};
const fonts = { Onest: 'https://site.test/onest.woff2', Tektur: 'https://site.test/tektur.woff2' };
const tilesUrl = 'https://tiles.test/planet';

const styleIn = (lang: Lang): StyleSpecification => globeStyle({ colours, fonts, lang, tilesUrl });

type Properties = Record<string, string | number>;

function layer(id: string, style = styleIn('en')) {
	const found = style.layers.find((one) => one.id === id);
	if (!found || found.type === 'background') throw new Error(`no layer ${id} with features`);
	return found;
}

/** The text that a label layer shows for a feature with these properties. */
function shownName(textField: unknown, properties: Properties): unknown {
	const expression = createExpression(textField, 'text-field');
	if (expression.result === 'error') throw new Error(String(expression.value));
	return expression.value.evaluate({ zoom: 2 }, { type: 'Point', properties });
}

function isDrawn(id: string, zoom: number, properties: Properties): boolean {
	const { filter } = featureFilter(layer(id).filter, 'filter');
	return filter({ zoom }, { type: 'Point', properties });
}

/** Every value in the style that is written like a colour. */
function coloursIn(value: unknown): string[] {
	if (typeof value === 'string') return /^(#|rgb|hsl)/.test(value) ? [value] : [];
	return typeof value === 'object' && value ? Object.values(value).flatMap(coloursIn) : [];
}

test('the style is valid and draws a globe', () => {
	expect(validateStyleMin(styleIn('ru'))).toEqual([]);
	expect(styleIn('ru').projection).toEqual({ type: 'globe' });
});

test('uses the given colours and no others', () => {
	expect(new Set(coloursIn(styleIn('en').layers))).toEqual(new Set(Object.values(colours)));
});

test('contacts only the tile address, and takes fonts only from the given files', () => {
	const style = styleIn('en');
	const { 'font-faces': fontFaces, ...rest } = style;

	expect(fontFaces).toEqual(fonts);
	expect(JSON.stringify(rest).match(/https?:[^"]*/g)).toEqual([tilesUrl]);
	const used = style.layers.flatMap((one) =>
		one.type === 'symbol' ? (one.layout?.['text-font'] as string[]) : []
	);
	expect(used.length).toBeGreaterThan(0);
	for (const family of used) expect(Object.keys(fonts)).toContain(family);
});

test('has no sky, fog, terrain, buildings, streets or pictures', () => {
	const style = styleIn('en');

	expect(style).not.toHaveProperty('sky');
	expect(style).not.toHaveProperty('terrain');
	expect(style).not.toHaveProperty('sprite');
	const drawn = style.layers.flatMap((one) =>
		'source-layer' in one ? [one['source-layer'] ?? ''] : []
	);
	expect(new Set(drawn)).toEqual(new Set(['water', 'boundary', 'place']));
});

describe('names', () => {
	const moscow = { name: 'Москва', 'name:en': 'Moscow', 'name:ru': 'Москва' };
	const vienna = { name: 'Wien', 'name:en': 'Vienna', 'name:ru': 'Вена' };

	test.each<[string, Lang, Properties, string]>([
		['the Russian name', 'ru', vienna, 'Вена'],
		['the English name', 'en', vienna, 'Vienna'],
		['the English name of a Russian city', 'en', moscow, 'Moscow'],
		['without a Russian name the local one', 'ru', { name: 'Zug', 'name:en': 'Zoug' }, 'Zug'],
		['with only an English name that one', 'ru', { 'name:en': 'Zoug' }, 'Zoug'],
		['without an English name the local one', 'en', { name: 'Zug', 'name:ru': 'Цуг' }, 'Zug']
	])('%s is shown (%s)', (_situation, lang, properties, expected) => {
		for (const id of LABEL_LAYERS) {
			const { layout } = layer(id, styleIn(lang)) as { layout: { 'text-field': unknown } };
			expect(shownName(layout['text-field'], properties)).toBe(expected);
		}
	});

	test('all layers with names are label layers, so that a change of language reaches them', () => {
		const symbols = styleIn('en').layers.filter((one) => one.type === 'symbol');

		expect(symbols.map((one) => one.id)).toEqual([...LABEL_LAYERS]);
	});

	test('changing the language gives every layer the names of a style in that language', () => {
		const changed: Record<string, unknown> = {};
		const map = {
			setLayoutProperty(id: string, property: string, value: unknown) {
				changed[`${id} ${property}`] = value;
			}
		};

		setLabelLanguage(map as never, 'ru');

		const wanted = LABEL_LAYERS.map((id) => {
			const { layout } = layer(id, styleIn('ru')) as { layout: { 'text-field': unknown } };
			return [`${id} text-field`, layout['text-field']];
		});
		expect(changed).toEqual(Object.fromEntries(wanted));
	});

	test('may not lie on top of each other', () => {
		for (const id of LABEL_LAYERS) {
			expect(layer(id).layout).not.toHaveProperty('text-allow-overlap');
			expect(layer(id).layout).not.toHaveProperty('text-overlap');
			expect(layer(id).layout).not.toHaveProperty('text-ignore-placement');
		}
	});
});

describe('what is drawn', () => {
	test('names of continents have no highest level: the window decides when they go', () => {
		expect(layer('continents')).not.toHaveProperty('maxzoom');
		expect(layer('continents')).not.toHaveProperty('minzoom');
	});

	test.each([
		[true, 'visible'],
		[false, 'none']
	])('showContinents(%s) sets the visibility of their names to %s', (visible, visibility) => {
		const setLayoutProperty = vi.fn();

		showContinents({ setLayoutProperty }, visible);

		expect(setLayoutProperty.mock.calls).toEqual([['continents', 'visibility', visibility]]);
	});

	test.each([
		['a border between countries', { admin_level: 2, disputed: 0, maritime: 0 }, true],
		['a disputed border', { admin_level: 2, disputed: 1, maritime: 0 }, true],
		['a border at sea', { admin_level: 2, disputed: 0, maritime: 1 }, false],
		['a border inside a country', { admin_level: 4, disputed: 0, maritime: 0 }, false]
	])('%s: %o %s', (_name, properties, expected) => {
		expect(isDrawn('borders', 3, properties)).toBe(expected);
		expect(isDrawn('border-glow', 3, properties)).toBe(expected);
	});

	test.each([
		['Europe', true],
		['Eurasia', false],
		['Afro-Eurasia', false],
		['Americas', false]
	])('the continent %s: %s', (name, expected) => {
		expect(isDrawn('continents', 1, { class: 'continent', 'name:en': name })).toBe(expected);
	});

	test('countries from afar, cities too from level 3, only cities from level 7', () => {
		const drawnAt = (zoom: number) =>
			['country', 'city', 'town', 'state', 'village'].filter((kind) =>
				isDrawn('places', zoom, { class: kind, rank: 1 })
			);

		expect(drawnAt(0)).toEqual(['country']);
		expect(drawnAt(2)).toEqual(['country']);
		expect(drawnAt(3)).toEqual(['country', 'city', 'town']);
		expect(drawnAt(7)).toEqual(['city', 'town']);
	});
});

describe('the cover of coasts that do not exist', () => {
	/** The parts of the cover at this level, as `[west, south, east, north]`, without the pole. */
	function strips(level: number) {
		const { filter } = featureFilter(layer('false-coasts').filter, 'filter');
		const source = styleIn('en').sources['false-coasts'];
		if (source?.type !== 'geojson') throw new Error('no cover');
		const { features } = source.data as unknown as {
			features: {
				properties: Properties;
				geometry: { coordinates: [number, number][][][] };
			}[];
		};
		const shown = features.filter(({ properties }) =>
			filter({ zoom: level }, { type: 'Polygon', properties })
		);
		const [pole, ...rest] = shown;
		expect(pole?.properties).toEqual({});
		return rest.flatMap(({ geometry }) =>
			geometry.coordinates.map(([ring = []]) => {
				const [lngs, lats] = [ring.map(([lng]) => lng), ring.map(([, lat]) => lat)];
				return [
					Math.min(...lngs),
					Math.min(...lats),
					Math.max(...lngs),
					Math.max(...lats)
				] as const;
			})
		);
	}
	const levels = Array.from({ length: MAX_ZOOM + 1 }, (_, level) => level);

	test.each(levels)('at level %i lies on both sides of 180° at sea, and not on land', (level) => {
		const sidesAt = (latitude: number) =>
			new Set(
				strips(level)
					.filter(([, south, , north]) => south < latitude && latitude < north)
					.map(([west]) => (west < 0 ? 'east of it' : 'west of it'))
			).size;

		// The coast of Fiji is at 16.97° S. At level 2 the strip begins a quarter of a pixel, 0.04°, below.
		for (const sea of [-17.02, -40, -70, -77.6]) expect(sidesAt(sea)).toBe(2);
		// Wrangel Island, Chukotka, Fiji and Antarctica.
		for (const land of [71.2, 67, -16.3, -84.9]) expect(sidesAt(land)).toBe(0);
		// Another island of Fiji and the Ross Ice Shelf are only in tiles of higher levels.
		if (level >= 2) expect(sidesAt(-16.85)).toBe(0);
		if (level >= 6) expect(sidesAt(-80)).toBe(0);
	});

	test.each(levels)('at level %i is wider than half a pixel only where all is sea', (level) => {
		for (const [west, , east] of strips(level)) {
			const pixels = ((east - west) / 360) * 512 * 2 ** level;
			if (west > 0) expect(pixels).toBeLessThanOrEqual(0.5);
			// The nearest land in the east is Scott Island, 0.08° from 180°.
			else expect(pixels <= 0.5 || east + 180 <= 0.05 + 1e-9).toBe(true);
		}
	});
});

test('loading the tiles anew keeps every layer in its place, also those of others', () => {
	const style = styleIn('ru');
	const own = { id: 'own', type: 'circle', source: 'own' } as const;
	style.layers.splice(5, 0, own);
	const before = structuredClone(style);
	const calls: string[] = [];

	renewTiles({
		getStyle: () => structuredClone(style),
		removeLayer: (id) => {
			style.layers = style.layers.filter((one) => one.id !== id);
		},
		removeSource: (id) => {
			// MapLibre refuses to remove a source in use.
			expect(style.layers.filter((one) => 'source' in one && one.source === id)).toEqual([]);
			delete style.sources[id];
			calls.push(`remove ${id}`);
		},
		addSource: (id, source) => {
			style.sources[id] = source as StyleSpecification['sources'][string];
			calls.push(`add ${id}`);
		},
		addLayer: (added, beforeId) => {
			const index = beforeId
				? style.layers.findIndex((one) => one.id === beforeId)
				: style.layers.length;
			expect(index).toBeGreaterThanOrEqual(0);
			style.layers.splice(index, 0, added as StyleSpecification['layers'][number]);
		}
	} as Parameters<typeof renewTiles>[0]);

	expect(calls).toEqual(['remove tiles', 'add tiles']);
	expect(style).toEqual(before);
});

describe('the outlines', () => {
	/** A map that changes a style as MapLibre does. */
	function mapWith(style: StyleSpecification) {
		const at = (id: string) => {
			const index = style.layers.findIndex((one) => one.id === id);
			if (index < 0) throw new Error(`no layer ${id}`);
			return index;
		};
		return {
			addSource: (id: string, source: never) => void (style.sources[id] = source),
			removeSource: (id: string) => void delete style.sources[id],
			addLayer: (added: never, before: string) => void style.layers.splice(at(before), 0, added),
			removeLayer: (id: string) => void style.layers.splice(at(id), 1),
			setPaintProperty(id: string, property: string, value: unknown) {
				Object.assign(style.layers[at(id)]?.paint ?? {}, { [property]: value });
			}
		} as never;
	}

	test('give a valid style with one colour for the globe, and leave no trace when they go', () => {
		const style = styleIn('en');

		showOutlines(mapWith(style), colours, 'https://site.test/outlines.json');

		expect(validateStyleMin(style)).toEqual([]);
		expect(style.layers[0]?.paint).toEqual({ 'background-color': colours.sea });
		expect(layer('false-coasts', style).paint).toMatchObject({ 'fill-color': colours.sea });
		expect(style.layers.map((one) => one.id)).toContain('outlines');

		hideOutlines(mapWith(style), colours);

		expect(style).toEqual(styleIn('en'));
	});

	test('are only lines with at most two decimals, with a kind that the layer knows', () => {
		expect(outlines.features.map(({ properties }) => properties)).toEqual([
			{ kind: 'coast' },
			{ kind: 'border' },
			{ kind: 'disputed' }
		]);
		for (const { geometry } of outlines.features) {
			expect(geometry.type).toBe('MultiLineString');
			for (const value of geometry.coordinates.flat(2)) {
				expect(value).toBe(Number(value.toFixed(2)));
			}
		}
	});

	test('are at most 100 kB when compressed', () => {
		expect(Bun.gzipSync(JSON.stringify(outlines)).length).toBeLessThan(100_000);
	});
});
