import { expect } from 'vitest';
import { test } from '../site.ts';

test('passes', async ({ startSite }) => {
	const site = await startSite();
	const page = await site.open('/');

	expect(page.url()).toBe(`${site.url}/`);
});
