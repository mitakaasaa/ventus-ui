// What the tests of the globe and of its stations share.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import type { PageOptions, Site } from './site.ts';
import { savedTiles } from './tiles.ts';

/** Waits until everything on the globe is loaded and drawn. */
export async function settle(page: Page): Promise<void> {
	await page.waitForFunction(() => window.__ventusMap);
	await page.evaluate(
		() =>
			new Promise<void>((resolve) => {
				window.__ventusMap?.once('idle', () => resolve());
				window.__ventusMap?.triggerRepaint();
			})
	);
}

/** Waits until the stations are there too, so that they cannot arrive in the middle of a test. */
export async function stationsDrawn(page: Page): Promise<void> {
	await page.waitForFunction(() => window.__ventusMap?.getLayer('stations'));
	await settle(page);
}

/** Opens the globe with the saved tiles, and waits until it is drawn with its stations. */
export async function openGlobe(site: Site, options: PageOptions = {}): Promise<Page> {
	// A page that comes before the data of our server would wait 5 seconds and ask again.
	await expect
		.poll(async () => (await fetch(`${site.url}/api/network`)).status, { timeout: 15_000 })
		.toBe(200);
	const page = await site.open('/globe', { answers: await savedTiles(), ...options });
	await stationsDrawn(page);
	return page;
}
