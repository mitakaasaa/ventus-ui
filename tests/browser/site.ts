// Everything a browser test needs: `test` with `startSite`, which starts the fake backend, the
// built site and Firefox, and stops them after the test, also after a failed one.
import { fileURLToPath } from 'node:url';
import puppeteer, {
	type Browser,
	type ConsoleMessage,
	type HTTPRequest,
	type Page
} from 'puppeteer-core';
import { inject, test as base } from 'vitest';
import { shellEnvironment } from './environment.ts';
import {
	savedNetwork,
	startFakeBackend,
	type Behaviour,
	type FakeBackend,
	type Network
} from './fake-backend.ts';

type Input = 'mouse' | 'touch';

export interface Answer {
	readonly status?: number;
	readonly headers?: Readonly<Record<string, string>>;
	readonly body?: string | Uint8Array;
}

/** `refused` is a server that cannot be reached. */
type Outcome = Answer | 'refused';

export interface PageOptions {
	/** The language of the browser, as in `Accept-Language`. */
	readonly language?: string;
	readonly width?: number;
	readonly height?: number;
	readonly input?: Input;
	/** `false` opens the page in a Firefox whose WebGL is switched off. */
	readonly webGl?: boolean;
	/**
	 * Answers for other hosts than the site. A string is the whole address. The first match counts;
	 * a request without a match is aborted and makes the test fail. A function is called for each
	 * request, with its address; as long as its promise is open, the request stays without an answer.
	 */
	readonly answers?: readonly (readonly [
		address: string | RegExp,
		answer: Outcome | ((address: string) => Outcome | Promise<Outcome>)
	])[];
	/**
	 * Lets the requests of the page go to the servers on 127.0.0.1 by themselves, so that the cache
	 * and the connections behave as for a user. `answers` then has no effect. Other hosts still
	 * cannot be reached, and asking for them makes the test fail.
	 */
	readonly direct?: boolean;
	/** Errors in the console that do not make the test fail. */
	readonly expectedErrors?: readonly RegExp[];
}

export interface Site {
	readonly url: string;
	readonly backend: FakeBackend;
	/** Opens a path of the site in a browser context of its own: no cookies or storage are shared. */
	open(path: string, options?: PageOptions): Promise<Page>;
}

export interface SiteOptions {
	/** The saved network if not given. */
	readonly network?: Network;
	/** How the backend behaves from the first request on. Later: `site.backend.behaviour = ...`. */
	readonly behaviour?: Behaviour;
	/** The address of the TileJSON, if it is not that of OpenFreeMap. */
	readonly tilesUrl?: string;
}

/** Firefox asks these itself, not the page. They do not get out either. */
const FIREFOX_ITSELF = /(^|\.)(mozilla\.(com|net|org)|firefox\.com)$/;

/** At most one Firefox for each kind of input, with and without WebGL, started when a test needs it. */
class Browsers {
	readonly #running = new Map<string, Promise<Browser>>();
	readonly #escaped: string[] = [];
	/**
	 * The proxy of Firefox for everything but 127.0.0.1. It lets nothing out: what the
	 * interception of a page does not see (popups, shared workers) ends here.
	 */
	readonly #guard = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		fetch: (request) => {
			// For https this is CONNECT, whose address is only host:port.
			const url = URL.canParse(request.url) ? new URL(request.url) : undefined;
			const address = url?.host ? url.href : `https://${request.url}`;
			if (!FIREFOX_ITSELF.test(new URL(address).hostname)) this.#escaped.push(address);
			return new Response(null, { status: 502 });
		}
	});

	get(input: Input, webGl: boolean): Promise<Browser> {
		const kind = `${input} ${webGl}`;
		const running = this.#running.get(kind) ?? this.#launch(input, webGl);
		this.#running.set(kind, running);
		return running;
	}

	/** Addresses that only the proxy has stopped since the last call. */
	takeEscaped(): string[] {
		return this.#escaped.splice(0);
	}

	async close(): Promise<void> {
		await Promise.allSettled([...this.#running.values()].map(async (b) => (await b).close()));
		await this.#guard.stop(true);
	}

	#launch(input: Input, webGl: boolean): Promise<Browser> {
		const port = this.#guard.port;
		return puppeteer.launch({
			browser: 'firefox',
			executablePath: process.env.FIREFOX_PATH || '/usr/bin/firefox',
			headless: true,
			extraPrefsFirefox: {
				'webgl.force-enabled': webGl,
				'webgl.disabled': !webGl,
				'network.proxy.type': 1,
				'network.proxy.http': '127.0.0.1',
				'network.proxy.http_port': port,
				'network.proxy.ssl': '127.0.0.1',
				'network.proxy.ssl_port': port,
				// Without this Firefox keeps asking for its remote settings during the tests.
				'services.settings.server': 'data:,',
				...(input === 'touch' && {
					'dom.w3c_touch_events.enabled': 1,
					// 1 is a coarse pointer that cannot hover: a finger.
					'ui.primaryPointerCapabilities': 1,
					'ui.allPointerCapabilities': 1
				})
			}
		});
	}
}

async function serveSite(
	backendUrl: string,
	tilesUrl: string | undefined,
	onStop: (stop: () => Promise<unknown>) => void
): Promise<string> {
	const { promise: port, resolve } = Promise.withResolvers<number>();
	const script = fileURLToPath(new URL('site-process.ts', import.meta.url));
	const child = Bun.spawn([process.execPath, script, inject('siteDirectory')], {
		env: shellEnvironment({
			HOST: '127.0.0.1',
			PORT: '0',
			VENTUS_METEO_URL: backendUrl,
			...(tilesUrl && { PUBLIC_TILES_URL: tilesUrl })
		}),
		stdio: ['ignore', 'ignore', 'inherit'],
		ipc: (message: number) => resolve(message)
	});
	onStop(() => {
		// Not SIGTERM: the site would wait for open connections, and it has nothing to save.
		child.kill('SIGKILL');
		return child.exited;
	});
	const stopped = child.exited.then((code) => {
		throw new Error(`the site stopped with code ${code} before it answered`);
	});
	const url = `http://127.0.0.1:${await Promise.race([port, stopped])}`;
	await fetch(url, { signal: AbortSignal.timeout(10_000) });
	return url;
}

async function openPage(
	browser: Browser,
	siteUrl: string,
	path: string,
	options: PageOptions,
	problems: string[],
	onStop: (stop: () => Promise<unknown>) => void
): Promise<Page> {
	const {
		language = 'en',
		width = 1280,
		height = 800,
		answers = [],
		direct = false,
		expectedErrors = []
	} = options;
	const context = await browser.createBrowserContext();
	onStop(() => context.close());
	const page = await context.newPage();
	// Before the context, which would take the tab away at once.
	onStop(leave);

	async function decide(request: HTTPRequest): Promise<void> {
		const url = request.url();
		// data: and blob: addresses do not leave the browser.
		if (!/^(https?|wss?):/.test(url) || new URL(url).origin === siteUrl) {
			return request.continue();
		}
		const answer = answers.find(([address]) =>
			typeof address === 'string' ? address === url : address.test(url)
		)?.[1];
		if (!answer) {
			problems.push(`request to another host: ${url}`);
			return request.abort();
		}
		const outcome = typeof answer === 'function' ? await answer(url) : answer;
		if (outcome === 'refused') return request.abort('connectionrefused');
		await request.respond({
			status: outcome.status ?? 200,
			// Other hosts must allow our page to read them; the tile server does.
			headers: { 'access-control-allow-origin': '*', ...outcome.headers },
			body: outcome.body
		});
	}

	function noteError(text: string): void {
		if (!expectedErrors.some((expected) => expected.test(text))) {
			problems.push(`error in the browser console: ${text}`);
		}
	}

	if (!direct) {
		page.on('request', (request) => {
			// A page that closes in the meantime takes its requests with it.
			decide(request).catch(() => {});
		});
		await page.setRequestInterception(true);
	}
	const noteMessage = (message: ConsoleMessage) => {
		if (message.type() === 'error') noteError(message.text());
	};
	const notePageError = (error: unknown) => noteError(String(error));
	page.on('console', noteMessage);
	page.on('pageerror', notePageError);

	/**
	 * Firefox does not intercept a request that reaches it just after its tab is gone: a tile of a
	 * map that still moves would be asked for at the real server. So the page goes first, and the
	 * tab after it.
	 */
	async function leave(): Promise<void> {
		if (page.isClosed()) return;
		// Events arrive in order: after an answer of the page, those from before it are here too.
		await Promise.race([page.evaluate(() => 0), Bun.sleep(2_000)]).catch(() => {});
		// Requests that break off now are no errors of the page.
		page.off('console', noteMessage);
		page.off('pageerror', notePageError);
		// If this fails, the proxy still stops what gets past the interception, and the test fails.
		await page.goto('about:blank', { timeout: 5_000 }).catch(() => {});
	}
	const closeTab = page.close.bind(page);
	page.close = async (options) => {
		await leave();
		await closeTab(options);
	};

	await page.evaluateOnNewDocument(() => {
		Object.assign(window, { __ventusTest: true });
	});
	await page.emulateLocale(language);
	await page.setViewport({ width, height });
	await page.goto(new URL(path, siteUrl).href);
	return page;
}

export const test = base
	// Vitest reads from the pattern which fixtures are needed: here none.
	// eslint-disable-next-line no-empty-pattern
	.extend('browsers', { scope: 'worker' }, async ({}, { onCleanup }) => {
		const browsers = new Browsers();
		onCleanup(() => browsers.close());
		return browsers;
	})
	.extend('startSite', async ({ browsers }, { onCleanup }) => {
		const problems: string[] = [];
		const stops: (() => Promise<unknown>)[] = [];
		const onStop = (stop: () => Promise<unknown>) => void stops.push(stop);

		onCleanup(async () => {
			// The last started first, and each of them even if another one fails.
			for (const stop of stops.toReversed()) await stop().catch(() => {});
			problems.push(...browsers.takeEscaped().map((url) => `request to another host: ${url}`));
			if (problems.length > 0) throw new Error(problems.join('\n'));
		});

		return async function startSite(options: SiteOptions = {}): Promise<Site> {
			const network = options.network ?? (await savedNetwork());
			const backend = startFakeBackend(network, options.behaviour);
			onStop(() => backend.stop());
			const url = await serveSite(backend.url, options.tilesUrl, onStop);
			return {
				url,
				backend,
				open: async (path, pageOptions = {}) => {
					const browser = await browsers.get(
						pageOptions.input ?? 'mouse',
						pageOptions.webGl ?? true
					);
					return openPage(browser, url, path, pageOptions, problems, onStop);
				}
			};
		};
	});

/** The version of WebGL2 in the page. Throws without WebGL2, so that no test passes by accident. */
export async function webGl2Version(page: Page): Promise<string> {
	const version = await page.evaluate(() => {
		const gl = document.createElement('canvas').getContext('webgl2');
		return gl && String(gl.getParameter(gl.VERSION));
	});
	if (!version) throw new Error('this Firefox has no WebGL2: the globe cannot be tested in it');
	return version;
}

/**
 * For `test.beforeAll`, with a time of its own. The first Firefox after the start of a computer is slow: on
 * GitHub the first test of a run took 8 to 31 seconds, 3 when it was not the first.
 */
export async function startFirefox({ browsers }: { browsers: Browsers }): Promise<void> {
	const browser = await browsers.get('mouse', true);
	const page = await browser.newPage();
	// This also loads what draws.
	await webGl2Version(page);
	await page.close();
}
/** In milliseconds. */
export const FIRST_START = 120_000;
