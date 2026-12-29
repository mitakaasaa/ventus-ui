import { expect, test } from 'vitest';
import { pageTitle } from './title';

test.each([
	['en', '/', 200, 'Current weather from about 19,000 stations – ventus-ui'],
	['ru', '/', 200, 'Текущая погода примерно с 19\u00a0000 станций – ventus-ui'],
	['en', '/globe', 200, 'Globe – ventus-ui'],
	['ru', '/globe', 200, 'Глобус – ventus-ui'],
	['en', '/globe', 500, 'This page could not be shown – ventus-ui'],
	['ru', '/nowhere', 404, 'По этому адресу нет страницы – ventus-ui'],
	['en', '/new-section', 200, 'ventus-ui']
] as const)('the title in %s of %s with status %d is "%s"', (lang, path, status, title) => {
	expect(pageTitle(lang, path, status)).toBe(title);
});
