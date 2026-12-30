import { expect, test } from 'vitest';
import { detectLang } from './detect';

test.each([
	['ru', 'ru'],
	['ru-RU,ru;q=0.9,en;q=0.8', 'ru'],
	['RU-ru', 'ru'],
	['en;q=0.5, ru;q=0.9', 'ru'],
	['en-US,en;q=0.9,ru;q=0.8', 'en'],
	['de,ru;q=0.9', 'en'],
	['en,ru', 'en'],
	['*,ru;q=0.5', 'en'],
	['ru;q=0', 'en'],
	['rue', 'en']
])('the first visit with "%s" is in %s', (header, lang) => {
	expect(detectLang(undefined, header)).toBe(lang);
});

test.each([null, undefined, '', ',;=,', 'ru;q=abc', 'ru;q=2', 'ру', '\u0000%E0%A4%A'])(
	'the unreadable header %j gives English',
	(header) => {
		expect(detectLang(undefined, header)).toBe('en');
	}
);

test('the remembered choice wins over the browser', () => {
	expect(detectLang('en', 'ru')).toBe('en');
	expect(detectLang('ru', 'en')).toBe('ru');
});

test.each(['', 'de', 'RU', '%E0%A4%A', 'toString'])('the cookie %j is ignored', (cookie) => {
	expect(detectLang(cookie, null)).toBe('en');
	expect(detectLang(cookie, 'ru')).toBe('ru');
});
