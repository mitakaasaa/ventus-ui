// @vitest-environment jsdom
import { render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, expect, test, vi } from 'vitest';
import { Language, languageContext } from './language.svelte';
import LanguageSwitch from './LanguageSwitch.svelte';

afterEach(() => {
	vi.restoreAllMocks();
	document.cookie = 'lang=; Max-Age=0; Path=/';
	document.documentElement.removeAttribute('lang');
});

const button = (name: string) => screen.getByRole('button', { name });

test('shows both languages by name and marks the current one', () => {
	render(LanguageSwitch, { context: languageContext(new Language('ru')) });

	expect(screen.getByRole('group', { name: 'Язык' })).toBeTruthy();
	expect(button('Русский').getAttribute('aria-pressed')).toBe('true');
	expect(button('English').getAttribute('aria-pressed')).toBe('false');
});

test('a choice changes the texts, the mark and the language of the document', async () => {
	render(LanguageSwitch, { context: languageContext(new Language('en')) });

	button('Русский').click();
	await tick();

	expect(screen.getByRole('group', { name: 'Язык' })).toBeTruthy();
	expect(button('Русский').getAttribute('aria-pressed')).toBe('true');
	expect(button('English').getAttribute('aria-pressed')).toBe('false');
	expect(document.documentElement.lang).toBe('ru');
});

test('a choice is stored for a year for the whole site', () => {
	const setCookie = vi.spyOn(document, 'cookie', 'set');
	render(LanguageSwitch, { context: languageContext(new Language('en')) });

	button('Русский').click();

	expect(setCookie).toHaveBeenCalledExactlyOnceWith(
		'lang=ru; Max-Age=31536000; Path=/; SameSite=Lax'
	);
	expect(document.cookie).toBe('lang=ru');
});

test('both languages can be reached with the keyboard', () => {
	render(LanguageSwitch, { context: languageContext(new Language('en')) });

	for (const name of ['English', 'Русский']) {
		button(name).focus();
		expect(document.activeElement).toBe(button(name));
	}
});
