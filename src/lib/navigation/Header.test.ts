// @vitest-environment jsdom
import { render, screen } from '@testing-library/svelte';
import { expect, test } from 'vitest';
import { Language, languageContext } from '../i18n';
import Header from './Header.svelte';

function open(pathname: string): void {
	render(Header, { props: { pathname }, context: languageContext(new Language('en')) });
}

test('the header leads to the start page and the globe, and only names monitoring', () => {
	open('/');

	const links = screen
		.getAllByRole('link')
		.map((link) => [link.textContent, link.getAttribute('href')]);
	expect(links.map(([text, href]) => [text?.trim(), href])).toEqual([
		['ventus-ui', '/'],
		['Globe', '/globe']
	]);
	expect(screen.getByText(/^Monitoring/).textContent).toBe('Monitoring (coming later)');
});

test.each([
	['/', ['ventus-ui']],
	['/globe', ['Globe']],
	['/nowhere', []]
])('at %s the links marked as current are %j', (pathname, marked) => {
	open(pathname);

	const current = screen.queryAllByRole('link', { current: 'page' });
	expect(current.map((link) => link.textContent?.trim())).toEqual(marked);
});
