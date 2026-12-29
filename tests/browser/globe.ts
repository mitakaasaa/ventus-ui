// What the tests of the globe and of its stations share.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import { savedNetwork, type Network, type Row } from './fake-backend.ts';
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

export type Place = readonly [lng: number, lat: number];

/** The middle of the first view, and the place on the other side of the globe. */
export const MIDDLE: Place = [5, 48];
export const OPPOSITE: Place = [-175, -48];

/** A network with one station at each place. Its id is the name that the test gives it. */
export async function networkAt(
	places: Readonly<Record<string, { at: Place; temperature?: number }>>
): Promise<Network> {
	const { sources, stations, current } = await savedNetwork();
	const [station, measured] = [stations[0], current.find((row) => row.temperature != null)];
	const rows = Object.entries(places)
		.toSorted(([a], [b]) => (a < b ? -1 : 1))
		.map(([name, { at, temperature = null }]) => ({
			place: { station: name, name, source: 'dmi', lon: at[0], lat: at[1] },
			temperature
		}));
	return {
		sources,
		stations: rows.map(({ place }): Row => ({ ...station, ...place })),
		current: rows.map(({ place, temperature }): Row => ({ ...measured, ...place, temperature }))
	};
}

export function jump(page: Page, center: Place, zoom?: number): Promise<void> {
	return page
		.evaluate((to) => void window.__ventusMap?.jumpTo(to), {
			center: [...center] as [number, number],
			...(zoom !== undefined && { zoom })
		})
		.then(() => settle(page));
}
