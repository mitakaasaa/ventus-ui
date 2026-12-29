// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/svelte';
import { expect, test } from 'vitest';
import { Language, languageContext } from '../lib/i18n';
import Page from './+page.svelte';

test.each([
	['en', 'Current weather from about 19,000 stations', 'Globe', 'Monitoring', 'coming later'],
	['ru', 'Текущая погода примерно с 19\u00a0000 станций', 'Глобус', 'Мониторинг', 'появится позже']
] as const)(
	'the start page in %s says what the project is and leads to the globe, not yet to monitoring',
	(lang, heading, globe, monitoring, later) => {
		render(Page, { context: languageContext(new Language(lang)) });

		expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(heading);
		expect(screen.getByRole('link', { name: globe }).getAttribute('href')).toBe('/globe');
		expect(screen.queryByRole('link', { name: monitoring })).toBeNull();
		const entry = screen.getByRole('heading', { name: monitoring }).closest('li');
		expect(within(entry!).getByText(new RegExp(later))).toBeTruthy();
	}
);
