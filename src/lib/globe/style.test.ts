import {
	createExpression,
	featureFilter,
	v8,
	validateStyleMin,
	type StylePropertySpecification,
	type StyleSpecification
} from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, test, vi } from 'vitest';
import type { Lang } from '../i18n';
import countryLevels from './country-levels.json';
import type { CountryName } from './moved-names';
import {
	globeStyle,
	hideOutlines,
	LABEL_LAYERS,
	outgrown,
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

function isDrawn(id: string, zoom: number, properties: Properties, lang: Lang = 'en'): boolean {
	const { filter } = featureFilter(layer(id, styleIn(lang)).filter, 'filter');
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

	test('no name is drawn larger than what is known about enlarged tiles says', () => {
		const { layout } = layer('places') as { layout: { 'text-size': unknown } };
		const size = createExpression(layout['text-size'], 'text-size');
		if (size.result === 'error') throw new Error(String(size.value));
		const sizeAt = (zoom: number, properties: Properties) =>
			Number(size.value.evaluate({ zoom }, { type: 'Point', properties }));
		const country = { class: 'country', rank: 1 };

		for (let tile = 0; tile <= MAX_ZOOM; tile++) {
			for (let level = tile; level <= MAX_ZOOM; level += 0.25) {
				const growth = outgrown(tile, level);
				expect(growth).toBeCloseTo(Math.max(1, sizeAt(level, country) / sizeAt(tile + 1, country)));
				for (const rank of [1, 10]) {
					const city = { class: 'city', rank };
					expect(sizeAt(level, city) / sizeAt(tile + 1, city)).toBeLessThan(growth + 1e-9);
				}
			}
		}
		expect(outgrown(1, 2)).toBe(1);
		expect(outgrown(1, 6)).toBeCloseTo(18 / 13.2);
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
			},
			setFilter(id: string, filter: unknown) {
				changed[`${id} filter`] = filter;
			}
		};

		setLabelLanguage(map as never, 'ru');

		const wanted = LABEL_LAYERS.map((id) => {
			const { layout } = layer(id, styleIn('ru')) as { layout: { 'text-field': unknown } };
			return [`${id} text-field`, layout['text-field']];
		});
		const { layout } = layer('places', styleIn('ru')) as { layout: Record<string, unknown> };
		expect(changed).toEqual({
			...Object.fromEntries(wanted),
			'places text-variable-anchor-offset': layout['text-variable-anchor-offset'],
			'places filter': layer('places', styleIn('ru')).filter
		});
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

	describe('countries', () => {
		const LEVELS = Array.from({ length: MAX_ZOOM + 1 }, (_, level) => level);

		/** The levels at which a country has its name. */
		function namedAt(properties: Properties, lang: Lang): number[] {
			return LEVELS.filter((level) =>
				isDrawn('places', level, { class: 'country', rank: 1, ...properties }, lang)
			);
		}

		test.each<[string, Properties, Lang, number]>([
			['Australia', { iso_a2: 'AU' }, 'en', 1],
			['Bolivia', { iso_a2: 'BO' }, 'en', 2],
			['Bolivia, whose Russian name is longer', { iso_a2: 'BO' }, 'ru', 3],
			['Norway, whose name is moved', { iso_a2: 'NO', moved: 1 }, 'en', 3],
			['Norway, whose Russian name is longer', { iso_a2: 'NO', moved: 1 }, 'ru', 4],
			['Switzerland', { iso_a2: 'CH' }, 'en', 5],
			['Luxembourg, which has level 9', { iso_a2: 'LU' }, 'en', 9],
			['Andorra, which has level 10', { iso_a2: 'AD' }, 'ru', 9],
			['the Maldives, which have level 12', { iso_a2: 'MV', moved: 1 }, 'en', 9],
			['Vatican City, whose name fits at no level', { iso_a2: 'VA' }, 'ru', 9],
			['a country that is not in the file', { iso_a2: 'XX' }, 'en', 9],
			['a country without a code', {}, 'en', 9]
		])('%s (%o, %s) is named from level %i to the closest', (_name, properties, lang, from) => {
			expect(namedAt(properties, lang)).toEqual(LEVELS.filter((level) => level >= from));
		});

		test('no country is named at a level at which its name does not fit, except from 9 on', () => {
			for (const [code, name] of Object.entries<CountryName>(countryLevels)) {
				const properties = { iso_a2: code, ...(name.moved && { moved: 1 }) };
				for (const lang of ['en', 'ru'] as const) {
					const fits = LEVELS.filter((level) => level >= 9 || level >= (name[lang] ?? Infinity));
					expect(namedAt(properties, lang), `${code} ${lang}`).toEqual(fits);
				}
			}
		});

		test.each<[string, Properties, boolean]>([
			['Switzerland, which has level 5', { class: 'country', iso_a2: 'CH' }, false],
			['Luxembourg, which has level 9', { class: 'country', iso_a2: 'LU' }, false],
			['Andorra, which has level 10', { class: 'country', iso_a2: 'AD' }, true],
			['Anguilla, which has level 11', { class: 'country', iso_a2: 'AI', moved: 1 }, true],
			['the Maldives, which have level 12', { class: 'country', iso_a2: 'MV', moved: 1 }, true],
			['Vatican City, which fits at no level', { class: 'country', iso_a2: 'VA' }, true],
			['a country that is not in the file', { class: 'country', iso_a2: 'XX' }, true],
			['a city', { class: 'city' }, false]
		])('%s (%o) may stand above or below its point: %s', (_name, properties, expected) => {
			for (const lang of ['en', 'ru'] as const) {
				const { layout } = layer('places', styleIn(lang)) as { layout: Record<string, unknown> };
				const parsed = createExpression(
					layout['text-variable-anchor-offset'],
					'text-variable-anchor-offset',
					v8.layout_symbol['text-variable-anchor-offset'] as unknown as StylePropertySpecification
				);
				if (parsed.result === 'error') throw new Error(String(parsed.value));
				for (const zoom of [9, 10, 11, 12]) {
					const { values } = parsed.value.evaluate({ zoom }, { type: 'Point', properties }) as {
						values: unknown[];
					};
					const places = values.filter((value) => typeof value === 'string');
					expect(places, `${lang} at level ${zoom}`).toEqual(
						expected ? ['center', 'bottom', 'top'] : ['center']
					);
				}
			}
		});

		test('a moved name is not shown at its old place, at any level', () => {
			expect(namedAt({ iso_a2: 'NO' }, 'en')).toEqual([]);
			expect(namedAt({ iso_a2: 'MV' }, 'en')).toEqual([]);
		});
	});

	test('cities and towns have their names from level 3 on, other places at no level', () => {
		const drawnAt = (zoom: number) =>
			['city', 'town', 'state', 'village'].filter((kind) =>
				isDrawn('places', zoom, { class: kind, rank: 1 })
			);

		for (const level of [0, 2]) expect(drawnAt(level)).toEqual([]);
		for (const level of [3, 7, MAX_ZOOM]) expect(drawnAt(level)).toEqual(['city', 'town']);
	});
});

test('the cover of the coast at 85° north begins north of all land', () => {
	const source = styleIn('en').sources.pole;
	if (source?.type !== 'geojson') throw new Error('no cover');
	const { coordinates } = source.data as unknown as { coordinates: [number, number][][] };

	// The most northern land is Kaffeklubben Island at 83.7°.
	const latitudes = coordinates.flat().map(([, latitude]) => latitude);
	expect(Math.min(...latitudes)).toBeGreaterThan(83.7);
	expect(Math.min(...latitudes)).toBeLessThan(85);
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
		expect(layer('pole', style).paint).toMatchObject({ 'fill-color': colours.sea });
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
