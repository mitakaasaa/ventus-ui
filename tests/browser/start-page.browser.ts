import { expect } from 'vitest';
import { test } from './site.ts';

test('the start page of the built site opens in Firefox', async ({ startSite }) => {
	const site = await startSite();

	const page = await site.open('/');

	expect(await page.$eval('h1', (heading) => heading.textContent)).toBe('ventus-ui');
});
