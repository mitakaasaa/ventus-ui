// @vitest-environment jsdom
import { render, screen } from '@testing-library/svelte';
import { expect, test, vi } from 'vitest';
import { Language, languageContext } from '../lib/i18n';
import ErrorPage from './+error.svelte';

const state = vi.hoisted(() => ({ page: { status: 404 } }));
vi.mock('$app/state', () => state);

test.each([
	[404, 'en', 'There is no page at this address', 'Error 404'],
	[404, 'ru', 'По этому адресу нет страницы', 'Ошибка 404'],
	[500, 'en', 'This page could not be shown', 'Error 500'],
	[500, 'ru', 'Не удалось показать страницу', 'Ошибка 500']
] as const)('the error page for %d in %s says what happened', (status, lang, heading, code) => {
	state.page.status = status;
	render(ErrorPage, { context: languageContext(new Language(lang)) });

	expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(heading);
	expect(screen.getByText(code)).toBeTruthy();
	expect(screen.getByRole('link').getAttribute('href')).toBe('/');
	// Trying again helps after a failure, not at a wrong address.
	expect(screen.queryAllByRole('button')).toHaveLength(status === 404 ? 0 : 1);
});
