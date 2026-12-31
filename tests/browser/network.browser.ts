import { expect } from 'vitest';
import { savedNetwork, type Row } from './fake-backend.ts';
import { FIRST_START, startFirefox, test } from './site.ts';

test.beforeAll(startFirefox, FIRST_START);

/** The fields that have a value. */
function pick(row: Row | undefined, names: readonly string[]): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(row ?? {}).filter(([k, v]) => names.includes(k) && v != null)
	);
}

test('the browser gets the whole saved network from the site in one compressed answer', async ({
	startSite
}) => {
	const site = await startSite();
	await expect
		.poll(async () => (await fetch(`${site.url}/api/network`)).status, { timeout: 15_000 })
		.toBe(200);
	const page = await site.open('/');

	const received = await page.evaluate(async () => {
		const response = await fetch('/api/network');
		const network = await response.json();
		return {
			encoding: response.headers.get('content-encoding'),
			size: Number(response.headers.get('content-length')),
			readAt: network.read_at,
			stations: network.stations.length,
			measured: network.stations.find(
				(station: Record<string, unknown>) => station.temperature !== undefined
			)
		};
	});

	const saved = await savedNetwork();
	expect(received).toMatchObject({ encoding: 'gzip', stations: saved.stations.length });
	expect(received.size).toBeGreaterThan(0);
	expect(received.size).toBeLessThanOrEqual(1_000_000);
	expect(new Date(received.readAt).toISOString()).toBe(received.readAt);
	const current = new Map(saved.current.map((row) => [row.station, row]));
	const measured = saved.stations.find((row) => current.get(row.station)?.temperature != null);
	const fields = ['station', 'name', 'source', 'lat', 'lon', 'elevation', 'status'];
	expect(received.measured).toMatchObject({
		...pick(measured, [...fields, 'last_observed_at']),
		...pick(current.get(measured?.station ?? ''), ['observed_at', 'temperature', 'wind_speed'])
	});
	expect(site.backend.requests).toHaveLength(37);
});

test('while the backend is silent the site answers 503 and still opens', async ({ startSite }) => {
	const site = await startSite({ behaviour: { kind: 'silent' } });

	const response = await fetch(`${site.url}/api/network`);

	expect(response.status).toBe(503);
	expect(response.headers.get('retry-after')).toBe('5');
	expect(await response.json()).toMatchObject({ error: { code: 'network_not_ready' } });
	const page = await site.open('/');
	expect(await page.$('h1')).not.toBeNull();
});
