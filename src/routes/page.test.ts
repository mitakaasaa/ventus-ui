// @vitest-environment jsdom
import { render, screen } from '@testing-library/svelte';
import { expect, test } from 'vitest';
import Page from './+page.svelte';

test('the start page shows the name of the project as its heading', () => {
	render(Page);

	expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('ventus-ui');
});
