import onestCyrillic from './fonts/onest-cyrillic.woff2?url';
import onestLatinExt from './fonts/onest-latin-ext.woff2?url';
import onestLatin from './fonts/onest-latin.woff2?url';
import tekturCyrillic from './fonts/tektur-cyrillic.woff2?url';
import tekturLatinExt from './fonts/tektur-latin-ext.woff2?url';
import tekturLatin from './fonts/tektur-latin.woff2?url';

/** Every token of tokens.css, without the two leading dashes. */
export const tokenNames = [
	'color-background',
	'color-surface',
	'color-surface-raised',
	'color-line',
	'color-line-strong',
	'color-text',
	'color-text-muted',
	'color-accent',
	'color-accent-second',
	'color-alert',
	'color-glass',
	'color-glass-tint',
	'color-glass-shine',
	'color-glass-edge',
	'color-glass-line',
	'color-glass-text-muted',
	'color-glass-accent-second',
	'color-glass-alert',
	'backdrop-glass',
	'font-sans',
	'font-display',
	'text-sm',
	'text-sm--line-height',
	'text-base',
	'text-base--line-height',
	'text-lg',
	'text-lg--line-height',
	'text-xl',
	'text-xl--line-height',
	'text-2xl',
	'text-2xl--line-height',
	'spacing',
	'spacing-panel',
	'spacing-page',
	'spacing-panel-gap',
	'spacing-panel-width',
	'radius-control',
	'radius-panel',
	'radius-glass',
	'shadow-glow',
	'shadow-glow-second',
	'shadow-glow-alert',
	'text-shadow-glow',
	'transition-duration-fast',
	'transition-duration-normal',
	'default-transition-duration'
] as const;

export type TokenName = (typeof tokenNames)[number];

/**
 * The value of a token, for code that cannot use CSS variables, such as the map.
 * Works only in the browser, after the styles of the page have been loaded.
 */
export function readToken(name: TokenName): string {
	const value = getComputedStyle(document.documentElement).getPropertyValue(`--${name}`).trim();
	if (value === '')
		throw new Error(`The design token --${name} is missing: src/app.css is not loaded`);
	return value;
}

// The same ranges as in tokens.css.
const cyrillic = [
	'U+20',
	'U+A0',
	'U+301',
	'U+401-40C',
	'U+40E-44F',
	'U+451-45C',
	'U+45E-45F',
	'U+490-491',
	'U+4B0-4B1',
	'U+2116'
];
const latinExt = [
	'U+20',
	'U+A0',
	'U+100-130',
	'U+132-151',
	'U+154-17F',
	'U+181',
	'U+186-18A',
	'U+18E-194',
	'U+196-199',
	'U+19D',
	'U+1A0-1A1',
	'U+1A4-1A5',
	'U+1AC-1AD',
	'U+1AF-1B0',
	'U+1B2-1B4',
	'U+1B7',
	'U+1CD-1DD',
	'U+1E6-1E7',
	'U+1F0',
	'U+1F8-1F9',
	'U+218-21B',
	'U+237',
	'U+244-245',
	'U+24C-24D',
	'U+253-254',
	'U+256-257',
	'U+259',
	'U+25B',
	'U+260',
	'U+263',
	'U+268-269',
	'U+272',
	'U+289',
	'U+28B-28C',
	'U+292',
	'U+294',
	'U+2B7',
	'U+2BC',
	'U+2C7',
	'U+2DD',
	'U+300-301',
	'U+303-304',
	'U+308-309',
	'U+323',
	'U+329',
	'U+1E04-1E05',
	'U+1E0C-1E0D',
	'U+1E24-1E25',
	'U+1E32-1E3B',
	'U+1E3E-1E3F',
	'U+1E42-1E47',
	'U+1E56-1E57',
	'U+1E5A-1E5D',
	'U+1E62-1E63',
	'U+1E6C-1E6D',
	'U+1E80-1E85',
	'U+1E90-1E93',
	'U+1E9E',
	'U+1EF2-1EF9',
	'U+20B4',
	'U+20B8',
	'U+20BA',
	'U+20BC-20BD',
	'U+A78B-A78C'
];
const latin = [
	'U+20-7E',
	'U+A0-A3',
	'U+A5',
	'U+A7-AB',
	'U+AE-B4',
	'U+B6-FF',
	'U+131',
	'U+152-153',
	'U+1D5-1D8',
	'U+1DB-1DC',
	'U+2BB-2BC',
	'U+2C6',
	'U+2DA',
	'U+2DC',
	'U+300-304',
	'U+308-309',
	'U+323',
	'U+329',
	'U+1EA0-1EA1',
	'U+1EA4-1EAD',
	'U+1EB8-1EB9',
	'U+1EBE-1EC7',
	'U+1ECC-1ECD',
	'U+1ED0-1ED9',
	'U+2009',
	'U+2013-2014',
	'U+2018-201A',
	'U+201C-201E',
	'U+2022',
	'U+2026',
	'U+2039-203A',
	'U+2044',
	'U+20AC',
	'U+2122',
	'U+2191',
	'U+2193',
	'U+2212'
];

export interface FontFile {
	readonly url: string;
	readonly 'unicode-range': string[];
}

/** The font files by family, in the form that the style property `font-faces` of MapLibre takes. */
export const fontFaces = {
	Onest: [
		{ url: onestCyrillic, 'unicode-range': cyrillic },
		{ url: onestLatinExt, 'unicode-range': latinExt },
		{ url: onestLatin, 'unicode-range': latin }
	],
	Tektur: [
		{ url: tekturCyrillic, 'unicode-range': cyrillic },
		{ url: tekturLatinExt, 'unicode-range': latinExt },
		{ url: tekturLatin, 'unicode-range': latin }
	]
} satisfies Record<string, FontFile[]>;
