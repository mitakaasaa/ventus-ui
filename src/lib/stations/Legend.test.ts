// @vitest-environment jsdom
import { render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Language, languageContext, type Lang } from '../i18n';
import Legend from './Legend.svelte';

beforeEach(() => vi.stubEnv('TZ', 'Europe/Berlin'));
afterEach(() => vi.unstubAllEnvs());

const plainSpaces = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();

function open(lang: Lang, count = 18720) {
	const language = new Language(lang);
	const { container } = render(Legend, {
		props: { count, readAt: '2026-12-29T19:26:00.000Z' },
		context: languageContext(language)
	});
	return { language, text: () => plainSpaces(container.textContent) };
}

const english =
	/^Temperature, °C No temperature.*18,720 stations Data read: Dec 29, 2026, 8:26 PM GMT\+1$/;
const russian =
	/^Температура, °C Без температуры.*18 720 станций Получено: 29 дек\. 2026 г\., 20:26 GMT\+1$/;

test('names the scale, the grey points, the number of stations and the time with its zone', () => {
	expect(open('en').text()).toMatch(english);
	expect(screen.getByRole('region', { name: 'Temperature, °C' })).toBeTruthy();
	expect(document.querySelector('time')?.dateTime).toBe('2026-12-29T19:26:00.000Z');
});

test('all of it follows the language', async () => {
	const { language, text } = open('en');

	language.choose('ru');
	await tick();

	expect(text()).toMatch(russian);
	expect(screen.getByRole('region', { name: 'Температура, °C' })).toBeTruthy();
	expect(plainSpaces(screen.getByRole('img').ariaLabel)).toBe(
		'Цвета от синего при -60,0 °C через розовый до жёлтого при 40,0 °C'
	);
});

test('the numbers stand at their places on the scale', () => {
	open('en');
	const marks = [...screen.getByRole('img').querySelectorAll('span')].map((mark) => [
		plainSpaces(mark.textContent),
		mark.style.left
	]);

	expect(marks).toEqual([
		['-60', '0%'],
		['-40', '20%'],
		['-20', '40%'],
		['0', '60%'],
		['20', '80%'],
		['40', '100%']
	]);
});

test.each([
	['en', 1, '1 station'],
	['ru', 1, '1 станция'],
	['ru', 0, '0 станций']
] as const)('in %s the number %i reads "%s"', (lang, count, text) => {
	open(lang, count);
	expect(screen.getByText(text)).toBeTruthy();
});
