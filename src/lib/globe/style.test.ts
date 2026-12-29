import {
	createExpression,
	featureFilter,
	validateStyleMin,
	type StyleSpecification
} from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, test } from 'vitest';
import type { Lang } from '../i18n';
import { globeStyle, LABEL_LAYERS, setLabelLanguage, type GlobeColours } from './style';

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
			expect(layer(id).layout).not.toHaveProperty('text-ignore-placement');
		}
	});
});

describe('what is drawn', () => {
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
