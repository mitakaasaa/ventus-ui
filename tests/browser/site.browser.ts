// The helper itself. What must make a test fail is in nested/, run by runs.browser.ts.
import { expect } from 'vitest';
import { FIRST_START, startFirefox, test, webGl2Version } from './site.ts';

test.beforeAll(startFirefox, FIRST_START);

test('a page has the chosen language and size, and knows that it is tested', async ({
	startSite
}) => {
	const site = await startSite();

	const page = await site.open('/', { language: 'ru', width: 390, height: 700 });

	expect(
		await page.evaluate(() => ({
			language: navigator.language,
			size: [innerWidth, innerHeight],
			tested: Reflect.get(window, '__ventusTest')
		}))
	).toEqual({ language: 'ru', size: [390, 700], tested: true });
	// What the server is told: from this it chooses the language of the first answer.
	const request = page.waitForRequest((sent) => sent.url().endsWith('/?again'));
	await page.goto(`${site.url}/?again`);
	expect((await request).headers()['accept-language']).toMatch(/^ru\b/);
});

test('__ventusTest is set before the first script of the page runs', async ({ startSite }) => {
	const site = await startSite();
	const address = 'https://other.example/';

	const page = await site.open('/', {
		answers: [
			[
				// Also the icon, which Firefox asks for by itself.
				/^https:\/\/other\.example\//,
				{
					headers: { 'content-type': 'text/html' },
					body: '<script>window.seen = window.__ventusTest</script>'
				}
			]
		]
	});
	await page.goto(address);

	expect(await page.evaluate(() => Reflect.get(window, 'seen'))).toBe(true);
});

test.for([
	['mouse', { coarse: false, hover: true, pointer: 'mouse' }],
	['touch', { coarse: true, hover: false, pointer: 'touch' }]
] as const)(
	'a page for %s says so and gets such events',
	async ([input, expected], { startSite }) => {
		const site = await startSite();
		const page = await site.open('/', { input });
		await page.evaluate(() => {
			addEventListener('click', (event) => {
				Object.assign(window, { pointer: (event as PointerEvent).pointerType });
			});
		});

		if (input === 'touch') await page.touchscreen.tap(50, 50);
		else await page.mouse.click(50, 50);
		await page.waitForFunction(() => Reflect.has(window, 'pointer'));

		expect(
			await page.evaluate(() => ({
				coarse: matchMedia('(pointer: coarse)').matches,
				hover: matchMedia('(hover: hover)').matches,
				pointer: Reflect.get(window, 'pointer')
			}))
		).toEqual(expected);
	}
);

test('requests to other hosts, also of a worker, get the answers of the test', async ({
	startSite
}) => {
	const site = await startSite();
	const page = await site.open('/', {
		answers: [
			['https://tiles.example/planet', { body: 'the planet' }],
			[/^https:\/\/tiles\.example\/\d+$/, { status: 404, body: Uint8Array.of(1, 2, 3) }]
		]
	});

	const received = await page.evaluate(async () => {
		const planet = await (await fetch('https://tiles.example/planet')).text();
		const source = `fetch('https://tiles.example/7').then(async (answer) =>
			postMessage([answer.status, ...new Uint8Array(await answer.arrayBuffer())]))`;
		const worker = new Worker(URL.createObjectURL(new Blob([source])));
		const tile = await new Promise((resolve) => {
			worker.onmessage = (event) => resolve(event.data);
		});
		return { planet, tile };
	});

	expect(received).toEqual({ planet: 'the planet', tile: [404, 1, 2, 3] });
});

test('what a page asks for while it is closed still gets the answer of the test', async ({
	startSite
}) => {
	const site = await startSite();
	const asked: string[] = [];
	const page = await site.open('/', {
		answers: [
			[
				/^https:\/\/tiles\.example\//,
				(address) => {
					asked.push(address);
					return { status: 204 };
				}
			]
		]
	});
	await page.evaluate(() => {
		addEventListener('pagehide', () => {
			// `keepalive`, so that the request always outlives the page. Others do so by chance.
			void fetch('https://tiles.example/last', { keepalive: true }).catch(() => {});
		});
	});

	await page.close();

	expect(asked).toEqual(['https://tiles.example/last']);
});

test('two sites at the same time have their own address, backend and storage', async ({
	startSite
}) => {
	const [one, two] = await Promise.all([
		startSite(),
		startSite({ network: { sources: [], stations: [], current: [] } })
	]);
	const first = await one.open('/');
	await first.evaluate(() => localStorage.setItem('language', 'ru'));

	const again = await one.open('/');
	await two.open('/');

	expect(await again.evaluate(() => localStorage.getItem('language'))).toBeNull();
	expect(new Set([one.url, two.url, one.backend.url, two.backend.url]).size).toBe(4);
});

test('errors that the test expects do not make it fail', async ({ startSite }) => {
	const site = await startSite();
	const page = await site.open('/', { expectedErrors: [/no weather/] });
	const seen = new Promise((resolve) => page.once('console', resolve));

	await page.evaluate(() => console.error('no weather today'));

	await seen;
});

test('Firefox has WebGL2', async ({ startSite }) => {
	const site = await startSite();
	const page = await site.open('/');

	expect(await webGl2Version(page)).toMatch(/^WebGL 2\.0/);
});

test('a Firefox without WebGL2 is reported', async ({ startSite }) => {
	const site = await startSite();
	const page = await site.open('/');
	await page.evaluate(() => {
		HTMLCanvasElement.prototype.getContext = () => null;
	});

	await expect(webGl2Version(page)).rejects.toThrow('no WebGL2');
});
