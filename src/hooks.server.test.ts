import { afterEach, expect, test, vi } from 'vitest';
import { stopNetworkLoop } from './lib/server/network/store';

const env = vi.hoisted(() => ({ building: false }));
vi.mock('$app/env', () => env);

const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(() => {}));

afterEach(() => {
	stopNetworkLoop();
	vi.unstubAllEnvs();
	fetch.mockClear();
	env.building = false;
});

test('only the start of the server reads the network, not the import or the build', async () => {
	vi.stubEnv('VENTUS_METEO_URL', 'http://backend.test');
	const { init } = await import('./hooks.server');
	expect(fetch).not.toHaveBeenCalled();

	env.building = true;
	await init();
	expect(fetch).not.toHaveBeenCalled();

	env.building = false;
	await init();
	expect(fetch).toHaveBeenCalledExactlyOnceWith(
		'http://backend.test/v1/sources',
		expect.anything()
	);
});

test('an invalid address stops the start', async () => {
	vi.stubEnv('VENTUS_METEO_URL', 'backend');
	const { init } = await import('./hooks.server');

	expect(() => init()).toThrow('VENTUS_METEO_URL must be');
	expect(fetch).not.toHaveBeenCalled();
});
