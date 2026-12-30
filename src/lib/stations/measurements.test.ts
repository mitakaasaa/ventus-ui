import { describe, expect, test } from 'vitest';
import type { Metric, Station } from '../network/types';
import { formatMeasurement, measurementsOf } from './measurements';

// Intl separates groups and units with different kinds of spaces.
const plainSpaces = (text: string) => text.replace(/\s/g, ' ');

const station: Station = {
	station: 'dmi-06180',
	name: 'Københavns Lufthavn',
	source: 'dmi',
	lat: 55.614,
	lon: 12.6455,
	status: 'ok'
};

describe('formatMeasurement', () => {
	test.each<[Metric, number, string, string]>([
		['temperature', -5.25, '-5.3 °C', '-5,3 °C'],
		['dew_point', 3, '3.0 °C', '3,0 °C'],
		['relative_humidity', 84.6, '85%', '85 %'],
		['wind_speed', 6.3055553, '6.3 m/s', '6,3 м/с'],
		['wind_direction', 260, '260° W', '260° З'],
		['pressure_station', 987.65, '987.7 hPa', '987,7 гПа'],
		['pressure_msl', 1013.25, '1,013.3 hPa', '1 013,3 гПа'],
		['visibility', 99999, '99,999 m', '99 999 м'],
		['precipitation_1h', 17.1, '17.1 mm', '17,1 мм']
	])('%s of %d has its unit and decimals in both languages', (metric, value, en, ru) => {
		expect(plainSpaces(formatMeasurement('en', metric, value))).toBe(en);
		expect(plainSpaces(formatMeasurement('ru', metric, value))).toBe(ru);
	});

	test.each<[Metric, number, string]>([
		['precipitation_1h', 0.01, '0.01 mm'],
		['precipitation_1h', 0.014, '0.01 mm'],
		['precipitation_1h', 0.001, '0.001 mm'],
		['precipitation_1h', 0.05, '0.1 mm'],
		['temperature', -0.04, '-0.04 °C'],
		['relative_humidity', 0.3, '0.3%'],
		['relative_humidity', 0.5, '1%']
	])('%s of %d does not appear as 0', (metric, value, text) => {
		expect(plainSpaces(formatMeasurement('en', metric, value))).toBe(text);
	});

	test.each([0, -0])('a measured %d is 0 without a sign', (value) => {
		expect(plainSpaces(formatMeasurement('en', 'temperature', value))).toBe('0.0 °C');
		expect(plainSpaces(formatMeasurement('en', 'visibility', value))).toBe('0 m');
	});

	test('a value too small for Intl does not throw', () => {
		expect(() => formatMeasurement('en', 'precipitation_1h', 1e-200)).not.toThrow();
	});

	test.each([
		[0, 'N', 'С'],
		[11.2, 'N', 'С'],
		[11.3, 'NNE', 'ССВ'],
		[45, 'NE', 'СВ'],
		[90, 'E', 'В'],
		[135, 'SE', 'ЮВ'],
		[180, 'S', 'Ю'],
		[225, 'SW', 'ЮЗ'],
		[270, 'W', 'З'],
		[315, 'NW', 'СЗ'],
		[348.7, 'NNW', 'ССЗ'],
		[348.8, 'N', 'С'],
		[360, 'N', 'С']
	])('wind from %d degrees is %s', (degrees, en, ru) => {
		expect(formatMeasurement('en', 'wind_direction', degrees).split('\u00A0')[1]).toBe(en);
		expect(formatMeasurement('ru', 'wind_direction', degrees).split('\u00A0')[1]).toBe(ru);
	});
});

describe('measurementsOf', () => {
	test('gives what exists, also a 0, in the order of METRICS', () => {
		expect(
			measurementsOf({ ...station, precipitation_1h: 0, visibility: 0, temperature: 1.5 })
		).toEqual([
			{ metric: 'temperature', value: 1.5 },
			{ metric: 'visibility', value: 0 },
			{ metric: 'precipitation_1h', value: 0 }
		]);
	});

	test('is empty for a station without measurements', () => {
		expect(measurementsOf(station)).toEqual([]);
	});
});
