// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/svelte';
import { expect, test } from 'vitest';
import LayoutWithSwitch from './layout.test.svelte';

test.each([
	['en', 'Language'],
	['ru', 'Язык']
] as const)('the layout gives the language %s of the server to its pages', (lang, label) => {
	render(LayoutWithSwitch, { lang });

	expect(within(screen.getByRole('main')).getByRole('group', { name: label })).toBeTruthy();
});
