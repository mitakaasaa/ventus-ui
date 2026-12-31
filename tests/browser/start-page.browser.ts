// The start page, the header and the error page of the built site.
import puppeteer, { type Page } from 'puppeteer-core';
import { describe, expect } from 'vitest';
import { FIRST_START, startFirefox, test } from './site.ts';

test.beforeAll(startFirefox, FIRST_START);

const HEADING = {
	en: 'Current weather from about 19,000 stations',
	ru: 'Текущая погода примерно с 19\u00a0000 станций'
};
const NOT_FOUND = {
	en: 'There is no page at this address',
	ru: 'По этому адресу нет страницы'
};
const LANGS = ['en', 'ru'] as const;

const texts = (page: Page) =>
	page.evaluate(() => ({
		lang: document.documentElement.lang,
		title: document.title,
		heading: document.querySelector('h1')?.textContent,
		navigation: document.querySelector('header nav')?.getAttribute('aria-label')
	}));
const transitionOfEntry = (page: Page) =>
	page.$eval('main li', (entry) => ({
		reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
		// One value for each property that changes.
		duration: [...new Set(getComputedStyle(entry).transitionDuration.split(', '))].join()
	}));
const inLanguage = (lang: 'en' | 'ru') => ({
	lang,
	title: `${HEADING[lang]} – ventus-ui`,
	heading: HEADING[lang],
	navigation: { en: 'Sections', ru: 'Разделы' }[lang]
});

test.for([
	['ru-RU,ru;q=0.9,en;q=0.8', 'ru', 'en'],
	['de-DE,de;q=0.9,ru;q=0.8', 'en', 'ru']
] as const)(
	'the server answers the first visit with Accept-Language %s in %s',
	async ([header, lang, other], { startSite }) => {
		const site = await startSite();

		const answer = await fetch(site.url, { headers: { 'accept-language': header } });
		const html = await answer.text();

		expect(html).toContain(`<html lang="${lang}">`);
		expect(html).toContain(`<title>${HEADING[lang]} – ventus-ui</title>`);
		expect(html).toMatch(/<meta name="description" content="[^"]{50,}"/);
		expect(html).toMatch(new RegExp(`<h1[^>]*>${HEADING[lang]}</h1>`));
		expect(html).not.toContain(HEADING[other]);
	}
);

test('the switch changes all texts without reloading, and the choice is remembered', async ({
	startSite
}) => {
	const site = await startSite();
	const page = await site.open('/', { language: 'ru' });
	expect(await texts(page)).toEqual(inLanguage('ru'));
	await page.evaluate(() => Object.assign(window, { notReloaded: true }));

	await page.click('header button[lang=en]');
	await page.waitForFunction(() => document.documentElement.lang === 'en');

	expect(await texts(page)).toEqual(inLanguage('en'));
	expect(await page.evaluate(() => Reflect.get(window, 'notReloaded'))).toBe(true);
	// Everything but the name of the other language itself.
	const words = await page.$eval('body', (body) => body.innerText.replace('Русский', ''));
	expect(words).not.toMatch(/[а-яё]/i);

	const answer = await page.reload();
	expect(await answer?.text()).toContain(HEADING.en);
	expect(await texts(page)).toEqual(inLanguage('en'));
});

describe('at every width', () => {
	const cases = [360, 639, 640, 1024, 1920].flatMap((width) =>
		LANGS.flatMap((language) => ['/', '/nowhere'].map((path) => ({ width, language, path })))
	);

	test('nothing is cut off or has to be scrolled sideways', async ({ startSite }) => {
		const site = await startSite();
		for (const { width, language, path } of cases) {
			const page = await site.open(path, { width, language, expectedErrors: [/404/] });

			const outside = await page.evaluate(() => ({
				scrolls: document.documentElement.scrollWidth > innerWidth,
				// The header and the content, without the picture.
				elements: [...document.querySelectorAll('header *, main :is(h1, h2, p, a, li, button)')]
					.filter((element) => {
						const { left, right, width } = element.getBoundingClientRect();
						return width === 0 || left < 0 || right > innerWidth;
					})
					.map((element) => element.outerHTML)
			}));

			expect(outside, `${path} in ${language} at ${width}`).toEqual({
				scrolls: false,
				elements: []
			});
			await page.close();
		}
	});
});

test.for(LANGS)(
	'at 360 px in %s the name and the switch share a line',
	async (language, { startSite }) => {
		const site = await startSite();
		const page = await site.open('/', { width: 360, language });

		const sameLine = await page.evaluate(() => {
			const name = document.querySelector('header a')!.getBoundingClientRect();
			const languages = document.querySelector('header [role=group]')!.getBoundingClientRect();
			return languages.top < name.bottom && languages.left > name.right;
		});

		expect(sameLine).toBe(true);
	}
);

test('a page gets the whole rest of the window', async ({ startSite }) => {
	const site = await startSite();
	const page = await site.open('/', { width: 1920, height: 1000 });

	const rest = await page.evaluate(() => {
		const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
		return {
			gapBelowHeader: box('main').top - box('header').bottom,
			bottom: box('main > *').bottom,
			width: box('main > *').width,
			scrolls: document.documentElement.scrollHeight > innerHeight
		};
	});

	expect(rest).toEqual({ gapBelowHeader: 0, bottom: 1000, width: 1920, scrolls: false });
});

test('the keyboard reaches everything in order, with a visible focus', async ({ startSite }) => {
	const site = await startSite();
	const page = await site.open('/');

	const reached: unknown[] = [];
	for (let i = 0; i < 7; i++) {
		await page.keyboard.press('Tab');
		reached.push(
			await page.evaluate(() => {
				const element = document.activeElement!;
				const { outlineStyle, outlineWidth } = getComputedStyle(element);
				const { width, height } = element.getBoundingClientRect();
				const visible = width > 1 && height > 1 && outlineStyle === 'solid';
				return [element.textContent?.trim(), visible && outlineWidth];
			})
		);
	}

	expect(reached).toEqual([
		['Skip to the content', '2px'],
		['ventus-ui', '2px'],
		['Globe', '2px'],
		['English', '2px'],
		['Русский', '2px'],
		['ventus-meteo on GitHub', '2px'],
		['Globe', '2px']
	]);
});

test('the skip link leads past the header', async ({ startSite }) => {
	const site = await startSite();
	const page = await site.open('/');

	await page.keyboard.press('Tab');
	await page.keyboard.press('Enter');
	await page.waitForFunction(() => location.hash === '#content');
	await page.keyboard.press('Tab');

	expect(await page.evaluate(() => document.activeElement?.closest('main') !== null)).toBe(true);
});

test('nothing moves by itself, and an action moves only lines and glow', async ({ startSite }) => {
	const site = await startSite();
	const page = await site.open('/');

	expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
	expect(await transitionOfEntry(page)).toEqual({ reduced: false, duration: '0.12s' });
});

test('with reduced motion an action moves nothing', async ({ startSite }) => {
	const site = await startSite();
	// Puppeteer cannot emulate this in Firefox, so it needs a browser with another setting.
	const browser = await puppeteer.launch({
		browser: 'firefox',
		executablePath: process.env.FIREFOX_PATH || '/usr/bin/firefox',
		headless: true,
		extraPrefsFirefox: {
			'ui.prefersReducedMotion': 1,
			// A proxy that does not exist: this browser reaches nothing but the site.
			'network.proxy.type': 1,
			'network.proxy.http': '127.0.0.1',
			'network.proxy.http_port': 1,
			'network.proxy.ssl': '127.0.0.1',
			'network.proxy.ssl_port': 1
		}
	});
	try {
		const page = await browser.newPage();
		await page.goto(site.url);

		expect(await transitionOfEntry(page)).toEqual({ reduced: true, duration: '0s' });
	} finally {
		await browser.close();
	}
});

test('the start page loads no code of the globe, and has an icon', async ({ startSite }) => {
	const site = await startSite();
	const page = await site.open('/');

	const loaded = await page.evaluate(async () => {
		const scripts = performance
			.getEntriesByType('resource')
			.map(({ name }) => name)
			.filter((name) => new URL(name).pathname.endsWith('.js'));
		const sources = await Promise.all(scripts.map(async (url) => (await fetch(url)).text()));
		const icon = await fetch(document.querySelector<HTMLLinkElement>('link[rel=icon]')!.href);
		return {
			scripts: scripts.length,
			withGlobe: scripts.filter((_, i) => /maplibre/i.test(sources[i] ?? '')),
			icon: [icon.status, icon.headers.get('content-type')]
		};
	});

	expect(loaded.scripts).toBeGreaterThan(0);
	expect(loaded.withGlobe).toEqual([]);
	expect(loaded.icon).toEqual([200, 'image/svg+xml']);
});

test.for(LANGS)(
	'an unknown address shows an error page in %s with the header',
	async (language, { startSite }) => {
		const site = await startSite();
		const page = await site.open('/nowhere/at/all', { language, expectedErrors: [/404/] });

		expect(await texts(page)).toEqual({
			...inLanguage(language),
			title: `${NOT_FOUND[language]} – ventus-ui`,
			heading: NOT_FOUND[language]
		});

		await page.click('main a');
		await page.waitForFunction(() => location.pathname === '/');
		await page.waitForFunction(
			(text) => document.querySelector('h1')?.textContent === text,
			{},
			HEADING[language]
		);
		expect(await texts(page)).toEqual(inLanguage(language));
	}
);
