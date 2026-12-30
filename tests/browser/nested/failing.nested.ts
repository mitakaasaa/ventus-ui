// Each of these has to fail. runs.browser.ts checks why. Only the first fails by an assertion.
import { expect } from 'vitest';
import { test } from '../site.ts';

test('assertion', async ({ startSite }) => {
	const site = await startSite();
	const page = await site.open('/');

	expect(page.url()).toBe('something else');
});

test('request of the page', async ({ startSite }) => {
	const site = await startSite();
	const page = await site.open('/', { expectedErrors: [/./] });

	await page.evaluate(() => fetch('https://page.example/data').catch(() => {}));
});

test('request of a worker', async ({ startSite }) => {
	const site = await startSite();
	const page = await site.open('/', { expectedErrors: [/./] });

	await page.evaluate(async () => {
		const source = `fetch('https://worker.example/tile').catch(() => {}).then(() => postMessage(0))`;
		const worker = new Worker(URL.createObjectURL(new Blob([source])));
		await new Promise((resolve) => {
			worker.onmessage = resolve;
		});
	});
});

test('request of a shared worker', async ({ startSite }) => {
	const site = await startSite();
	const page = await site.open('/', { expectedErrors: [/./] });

	await page.evaluate(async () => {
		const source = `onconnect = ({ ports: [port] }) =>
			fetch('https://shared.example/tile').catch(() => {}).then(() => port.postMessage(0))`;
		const worker = new SharedWorker(URL.createObjectURL(new Blob([source])));
		await new Promise((resolve) => {
			worker.port.onmessage = resolve;
		});
	});
});

test('message in the console', async ({ startSite }) => {
	const site = await startSite();
	const page = await site.open('/');

	await page.evaluate(() => console.error('the globe is flat'));
});

test('uncaught error', async ({ startSite }) => {
	const site = await startSite();
	const page = await site.open('/');

	await page.evaluate(() => {
		setTimeout(() => {
			throw new Error('nobody catches this');
		});
	});
	await page.evaluate(() => new Promise((resolve) => setTimeout(resolve)));
});
