// The first Firefox of a computer is slow. A file of browser tests that opens one starts it before
// its first test, with a time limit of its own: `startFirefox` in tests/browser/site.ts.
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const FOLDER = fileURLToPath(new URL('../tests/browser/', import.meta.url));
/** A file opens Firefox with what site.ts gives, or with Puppeteer itself. */
const OPENS_FIREFOX = /from '\.\/site\.ts'|^import puppeteer\b/m;
const STARTS_FIRST = /^test\.beforeAll\(startFirefox, FIRST_START\);$/m;

test('every file of browser tests that opens Firefox starts it before its first test', async () => {
	const names = (await readdir(FOLDER)).filter((name) => name.endsWith('.browser.ts'));
	const files = await Promise.all(
		names.map(async (name) => ({ name, text: await readFile(`${FOLDER}${name}`, 'utf8') }))
	);
	const opening = files.filter(({ text }) => OPENS_FIREFOX.test(text));

	// Otherwise the list below would also be empty if the search found no file at all.
	expect(opening.map(({ name }) => name)).toContain('site.browser.ts');
	expect(opening.filter(({ text }) => !STARTS_FIRST.test(text)).map(({ name }) => name)).toEqual(
		[]
	);
});
