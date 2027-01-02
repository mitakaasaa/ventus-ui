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
export async function openGlobe(
	site: Site,
	options: PageOptions = {},
	path = '/globe'
): Promise<Page> {
	// A page that comes before the data of our server would wait 5 seconds and ask again.
	await expect
		.poll(async () => (await fetch(`${site.url}/api/network`)).status, { timeout: 15_000 })
		.toBe(200);
	const page = await site.open(path, { answers: await savedTiles(), ...options });
	await stationsDrawn(page);
	return page;
}

/** Opens the globe again in this page, for somebody who prefers reduced motion. */
export async function reopenWithReducedMotion(site: Site, page: Page): Promise<void> {
	// Firefox cannot be told by the test to prefer it for one page.
	await page.evaluateOnNewDocument(() => {
		const original = window.matchMedia.bind(window);
		window.matchMedia = (query) =>
			original(query.includes('prefers-reduced-motion') ? 'all' : query);
	});
	await page.goto(`${site.url}/globe`);
	await stationsDrawn(page);
}

/** Which of the elements at these selectors cover each other. Throws if one is not there. */
export function overlaps(page: Page, selectors: Readonly<Record<string, string>>) {
	return page.evaluate((all) => {
		const found = Object.entries(all).map(([name, selector]) => {
			const box = document.querySelector(selector)?.getBoundingClientRect();
			if (!box?.width) throw new Error(`no ${name}`);
			return { name, box };
		});
		// Boxes that touch may overlap by a rounding error.
		return found.flatMap(({ name, box: a }, i) =>
			found
				.slice(i + 1)
				.filter(
					({ box: b }) =>
						Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
						Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
				)
				.map((other) => `${name} and ${other.name}`)
		);
	}, selectors);
}

/** The parts that lie on the globe while the detailed map is missing and no station is chosen. */
export const PARTS = {
	message: '.globe [role=status] p',
	panel: '.scale',
	buttons: '.globe div:has(> button[aria-label])',
	credit: '.globe p:has(a)'
};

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

/** In pixels from the left and the top of the window. */
export type Spot = readonly [x: number, y: number];

/** Where a place on the globe is in the window. */
export function spotOf(page: Page, place: Place): Promise<Spot> {
	return page.evaluate(
		(place) => {
			const map = window.__ventusMap;
			if (!map) throw new Error('no map');
			const { left, top } = map.getContainer().getBoundingClientRect();
			const { x, y } = map.project(place);
			return [left + x, top + y] as const;
		},
		[...place] as [number, number]
	);
}

/** The stations in the panel, after what has just been done had its effect. */
export function shown(page: Page): Promise<string[]> {
	return page.evaluate(async () => {
		for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame);
		return [...document.querySelectorAll('.panel h3')].map((name) => name.textContent);
	});
}

/** The same once a mouse that stands still now has rested long enough to show a station. */
export async function shownAfterRest(page: Page): Promise<string[]> {
	await page.evaluate(async () => {
		await new Promise(requestAnimationFrame);
		await new Promise((resolve) => setTimeout(resolve, 110));
	});
	return shown(page);
}

/** The same once a station that the mouse has just left is no longer shown. */
export async function shownAfterLeaving(page: Page): Promise<string[]> {
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
	return shown(page);
}

/** Rests the mouse on a place of the globe, `by` pixels beside it. */
export async function restAt(page: Page, place: Place, by: Spot = [0, 0]): Promise<string[]> {
	const [x, y] = await spotOf(page, place);
	await page.mouse.move(x + by[0], y + by[1]);
	return shownAfterRest(page);
}

/** Clicks on a place of the globe, `by` pixels beside it, which fixes a station there. */
export async function clickAt(page: Page, place: Place, by: Spot = [0, 0]): Promise<string[]> {
	const [x, y] = await spotOf(page, place);
	await page.mouse.click(x + by[0], y + by[1]);
	return shown(page);
}
