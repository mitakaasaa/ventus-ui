import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { NO_TEMPERATURE_COLOUR, temperatureColour } from '../stations/temperature';
import { fontFaces, tokenNames } from './index';

const tokensCss = readFileSync(join(import.meta.dirname, 'tokens.css'), 'utf8');
const appCss = readFileSync(join(import.meta.dirname, '../../app.css'), 'utf8');

const variables = (css: string) =>
	new Map(
		[...css.matchAll(/^\t--([a-z0-9-]+):\s*([^;]+);/gm)].map(([, name = '', value = '']) => [
			name,
			value
		])
	);
const [themeCss = '', glassCss = ''] = tokensCss.split('@utility glass {');
const tokens = variables(themeCss);
const colours = [...tokens.keys()].filter((name) => name.startsWith('color-'));
const backgrounds = colours.filter((name) => /^color-(background|surface)/.test(name));

function parse(colour: string): number[] {
	const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(colour);
	if (!hex) throw new Error(`${colour} is not a colour of the form #rrggbb`);
	return hex.slice(1).map((channel) => parseInt(channel, 16));
}

const channels = (name: string) => parse(tokens.get(name) ?? `--${name}`);

/** Relative luminance and contrast as WCAG 2 defines them. */
function luminance(colour: readonly number[]): number {
	const [r = 0, g = 0, b = 0] = colour.map((channel) => {
		const c = channel / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(one: readonly number[], other: readonly number[]): number {
	const [dark = 0, light = 0] = [luminance(one), luminance(other)].toSorted((a, b) => a - b);
	return (light + 0.05) / (dark + 0.05);
}

describe('colours', () => {
	test.each(backgrounds)('%s is black or nearly black', (name) => {
		expect(Math.max(...channels(name))).toBeLessThanOrEqual(0x20);
	});

	test('there are exactly two accents', () => {
		expect(colours.filter((name) => name.startsWith('color-accent'))).toEqual([
			'color-accent',
			'color-accent-second'
		]);
	});

	test.each(
		['text', 'text-muted', 'accent', 'accent-second', 'alert'].flatMap((name) =>
			backgrounds.map((background) => [`color-${name}`, background] as const)
		)
	)('%s has a contrast of at least 4.5 on %s', (name, background) => {
		expect(contrast(channels(name), channels(background))).toBeGreaterThanOrEqual(4.5);
	});

	// WCAG asks for 3:1 for the edge that shows where a control is.
	test.each(backgrounds)('the edge of controls has a contrast of at least 3 on %s', (name) => {
		expect(contrast(channels('color-line-strong'), channels(name))).toBeGreaterThanOrEqual(3);
	});
});

describe('glass', () => {
	/** Lays a colour of the form #rrggbbaa upon another one. */
	const upon = (below: readonly number[], layer: string) => {
		const density = parseInt(layer.slice(7), 16) / 255;
		return parse(layer.slice(0, 7)).map(
			(channel, i) => channel * density + (below[i] ?? NaN) * (1 - density)
		);
	};
	/** What is seen through it, without any blur. */
	const through = (below: readonly number[]) =>
		['color-glass', 'color-glass-tint'].map((name) => tokens.get(name) ?? '').reduce(upon, below);

	/** The colours that take the places of others on it. */
	const replaced = variables(glassCss);
	const onGlass = (name: string) =>
		channels(/^var\(--(.+)\)$/.exec(replaced.get(name) ?? '')?.[1] ?? name);

	test('it is tinted with #696969, and that can be seen over black land', () => {
		expect(tokens.get('color-glass-tint')).toMatch(/^#696969[0-9a-f]{2}$/);
		expect(Math.min(...through([0, 0, 0]))).toBeGreaterThanOrEqual(0x69 / 2);
	});

	/** Everything that shines on the globe: the points, then the names, the lines and the ring. */
	const drawn = [
		...JSON.stringify(temperatureColour)
			.matchAll(/#[0-9a-f]{6}/g)
			.map(([colour]) => parse(colour)),
		...['text', 'text-muted', 'accent-second', 'line-strong', 'accent'].map((name) =>
			channels(`color-${name}`)
		)
	];
	/** Brighter than each of them, and than whatever comes of several that lie upon each other. */
	const brightest = [0, 1, 2].map((i) => Math.max(...drawn.map((colour) => colour[i] ?? NaN)));

	test('the points are among what the globe draws', () => {
		expect(drawn).toContainEqual(parse('#fffcb4'));
		expect(drawn).toContainEqual(parse(NO_TEMPERATURE_COLOUR));
	});

	test.each(['text', 'text-muted', 'accent', 'accent-second', 'alert'])(
		'%s has a contrast of at least 4.5 on it, over the brightest and the darkest of the globe',
		(name) => {
			for (const below of [brightest, ...drawn, [0, 0, 0]]) {
				expect(
					contrast(onGlass(`color-${name}`), through(below)),
					String(below)
				).toBeGreaterThanOrEqual(4.5);
			}
		}
	);

	test('the edge of controls has a contrast of at least 3 on it', () => {
		for (const below of [brightest, [0, 0, 0]]) {
			expect(contrast(onGlass('color-line-strong'), through(below))).toBeGreaterThanOrEqual(3);
		}
	});

	test.each(['background', 'surface-raised'])(
		'its edges have a contrast of at least 3 to %s, which is land or sea',
		(name) => {
			for (const edge of ['color-glass-edge', 'color-glass-shine']) {
				expect(contrast(channels(edge), channels(`color-${name}`))).toBeGreaterThanOrEqual(3);
			}
		}
	);
});

test('readToken knows exactly the tokens of tokens.css', () => {
	expect([...tokenNames]).toEqual([...tokens.keys()]);
});

test('code gets the same font files and ranges as the pages', () => {
	const inCss = [...tokensCss.matchAll(/@font-face \{([^}]+)\}/g)].map(([, rule = '']) => ({
		family: /font-family: '([^']+)'/.exec(rule)?.[1],
		file: /url\('\.\/fonts\/([^']+)'\)/.exec(rule)?.[1],
		ranges: /unicode-range:([^;]+)/.exec(rule)?.[1]?.trim().split(/,\s*/)
	}));
	const inCode = Object.entries(fontFaces).flatMap(([family, files]) =>
		files.map((file) => ({
			family,
			file: file.url.split('/').at(-1),
			ranges: file['unicode-range']
		}))
	);

	expect(inCss).toHaveLength(6);
	expect(inCode).toEqual(inCss);
});

test('the styles contain no address of another host', () => {
	expect(tokensCss + appCss).not.toMatch(/https?:|url\(\s*['"]?\/\/|@import\s+url/);
});

test('keyboard focus has an outline in the accent colour', () => {
	expect(appCss).toMatch(/\n\t:focus-visible \{\s*outline: 2px solid var\(--color-accent\);/);
});

test('reduced motion turns every animation and transition off', () => {
	const rule = /@media \(prefers-reduced-motion: reduce\) \{\s*([^{]+)\{([^}]+)\}/.exec(appCss);

	expect(rule?.[1]?.split(',').map((selector) => selector.trim())).toEqual([
		'*',
		'::before',
		'::after',
		'::backdrop'
	]);
	expect(rule?.[2]).toContain('animation: none !important;');
	expect(rule?.[2]).toContain('transition: none !important;');
});
