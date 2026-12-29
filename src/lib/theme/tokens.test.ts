import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { fontFaces, tokenNames } from './index';

const tokensCss = readFileSync(join(import.meta.dirname, 'tokens.css'), 'utf8');
const appCss = readFileSync(join(import.meta.dirname, '../../app.css'), 'utf8');

const tokens = new Map(
	[...tokensCss.matchAll(/^\t--([a-z0-9-]+):\s*([^;]+);/gm)].map(([, name = '', value = '']) => [
		name,
		value
	])
);
const colours = [...tokens.keys()].filter((name) => name.startsWith('color-'));
const backgrounds = colours.filter((name) => /^color-(background|surface)/.test(name));

function channels(name: string): number[] {
	const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(tokens.get(name) ?? '');
	if (!hex) throw new Error(`--${name} is not a colour of the form #rrggbb`);
	return hex.slice(1).map((channel) => parseInt(channel, 16));
}

/** Relative luminance and contrast as WCAG 2 defines them. */
function luminance(name: string): number {
	const [r = 0, g = 0, b = 0] = channels(name).map((channel) => {
		const c = channel / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(one: string, other: string): number {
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
		expect(contrast(name, background)).toBeGreaterThanOrEqual(4.5);
	});

	// WCAG asks for 3:1 for the edge that shows where a control is.
	test.each(backgrounds)('the edge of controls has a contrast of at least 3 on %s', (name) => {
		expect(contrast('color-line-strong', name)).toBeGreaterThanOrEqual(3);
	});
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
