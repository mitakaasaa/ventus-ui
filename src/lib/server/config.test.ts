import { expect, test } from 'vitest';
import { ventusMeteoUrl } from './config';

test.each([
	[undefined, 'https://ventus-meteo.duckdns.org/'],
	['', 'https://ventus-meteo.duckdns.org/'],
	['http://127.0.0.1:8080', 'http://127.0.0.1:8080/'],
	['https://weather.example/meteo', 'https://weather.example/meteo']
])('VENTUS_METEO_URL %j gives the address %s', (value, url) => {
	expect(ventusMeteoUrl({ VENTUS_METEO_URL: value })).toBe(url);
});

test.each([
	'ventus-meteo.duckdns.org',
	'localhost:8080',
	'ftp://weather.example',
	'https://weather.example/?key=1',
	'https://weather.example/#top',
	'https://user:secret@weather.example'
])('VENTUS_METEO_URL %j is refused with a message that names the variable', (value) => {
	expect(() => ventusMeteoUrl({ VENTUS_METEO_URL: value })).toThrow(
		/^VENTUS_METEO_URL must be an http or https address without user, query and fragment/
	);
	expect(() => ventusMeteoUrl({ VENTUS_METEO_URL: value })).not.toThrow(/secret/);
});
