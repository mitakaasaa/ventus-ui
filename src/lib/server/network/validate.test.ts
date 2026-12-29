import { expect, test } from 'vitest';
import { METRICS } from '../../network/types';
import {
	parseData,
	parseMeasurements,
	parseNextCursor,
	parseSources,
	parseStation,
	type Tally
} from './validate';

const NOTHING_LOST: Tally = { skippedStations: 0, skippedMeasurements: 0, droppedFields: 0 };

const STATION = {
	station: 'dmi-06180',
	name: 'Copenhagen',
	source: 'dmi',
	lat: 55.6,
	lon: 12.6,
	elevation: 5,
	status: 'ok',
	last_observed_at: '2026-12-29T15:30:00Z'
};

const ATTRIBUTION = {
	provider: 'DMI',
	url: 'https://dmi.dk/',
	license: 'CC BY 4.0',
	license_url: 'http://example.org/licence',
	notice: 'Source: DMI',
	changes: 'Units converted to SI.'
};

function newTally(): Tally {
	return { ...NOTHING_LOST };
}

test.each([null, [], 'text', {}, { data: null }, { data: {} }])(
	'an answer without a data array is refused: %j',
	(body) => {
		expect(() => parseData(body)).toThrow('no data array');
	}
);

test('the last page has no next cursor although next_after is filled', () => {
	expect(parseNextCursor({ data: [], next_after: 'b', has_more: false })).toBeUndefined();
	expect(parseNextCursor({ data: [], next_after: 'b', has_more: true })).toBe('b');
});

test.each([
	{ next_after: 'b' },
	{ next_after: 'b', has_more: 'true' },
	{ has_more: true },
	{ next_after: null, has_more: true },
	{ next_after: '', has_more: true }
])('a page that leaves the end of paging open is refused: %j', (body) => {
	expect(() => parseNextCursor(body)).toThrow('the answer');
});

test('a complete station keeps its fields and loses those that nobody asked for', () => {
	const tally = newTally();

	expect(parseStation({ ...STATION, steady: true, faults: [] }, tally)).toStrictEqual(STATION);
	expect(tally).toEqual(NOTHING_LOST);
});

test.each([
	null,
	'dmi-06180',
	[STATION],
	{ ...STATION, station: undefined },
	{ ...STATION, station: '' },
	{ ...STATION, station: 6180 },
	{ ...STATION, source: null },
	{ ...STATION, lat: null },
	{ ...STATION, lat: '55.6' },
	{ ...STATION, lat: 90.01 },
	{ ...STATION, lat: -90.01 },
	{ ...STATION, lon: undefined },
	{ ...STATION, lon: 180.01 },
	{ ...STATION, lon: -180.01 },
	{ ...STATION, lon: Infinity }
])('a station that cannot be identified or placed is skipped: %j', (entry) => {
	const tally = newTally();

	expect(parseStation(entry, tally)).toBeUndefined();
	expect(tally).toEqual({ ...NOTHING_LOST, skippedStations: 1 });
});

test.each([
	[90, 180],
	[-90, -180],
	[0, 0]
])('a station at the edge of the map is kept: %d, %d', (lat, lon) => {
	expect(parseStation({ ...STATION, lat, lon }, newTally())).toMatchObject({ lat, lon });
});

test('a station without a name is called by its id', () => {
	for (const name of [undefined, null, ' ', 7]) {
		const tally = newTally();
		expect(parseStation({ ...STATION, name }, tally)?.name).toBe('dmi-06180');
		expect(tally.droppedFields).toBe(1);
	}
});

test('an unknown status word becomes unknown', () => {
	for (const status of [undefined, null, 'sleeping', 'OK', 1]) {
		const tally = newTally();
		expect(parseStation({ ...STATION, status }, tally)?.status).toBe('unknown');
		expect(tally.droppedFields).toBe(1);
	}
});

test('an elevation and a time that are null are absent, which is not counted', () => {
	const tally = newTally();
	const station = parseStation({ ...STATION, elevation: null, last_observed_at: null }, tally);

	expect(station).not.toHaveProperty('elevation');
	expect(station).not.toHaveProperty('last_observed_at');
	expect(tally).toEqual(NOTHING_LOST);
});

test.each([
	['elevation', '5'],
	['last_observed_at', 'yesterday'],
	['last_observed_at', '2026-12-29T15:30:00'],
	['last_observed_at', '2026-13-45T15:30:00Z'],
	['last_observed_at', 1798558200]
])('an unexpected %s of %j only loses this field', (key, value) => {
	const tally = newTally();
	const rest: Record<string, unknown> = { ...STATION };
	delete rest[key];

	expect(parseStation({ ...STATION, [key]: value }, tally)).toStrictEqual(rest);
	expect(tally).toEqual({ ...NOTHING_LOST, droppedFields: 1 });
});

test('a measured 0 stays 0 for every metric', () => {
	const zeros = Object.fromEntries(METRICS.map((metric) => [metric, 0]));

	expect(parseMeasurements({ station: 'a', ...zeros }, newTally())?.measurements).toStrictEqual(
		zeros
	);
});

test('a measurement that is null, missing or not a number is absent', () => {
	const tally = newTally();
	const entry: unknown = JSON.parse(
		'{"station":"a","temperature":null,"wind_speed":"3","visibility":1e999,"dew_point":-1.5}'
	);

	expect(parseMeasurements(entry, tally)).toStrictEqual({
		station: 'a',
		measurements: { dew_point: -1.5 }
	});
	expect(tally).toEqual({ ...NOTHING_LOST, droppedFields: 2 });
});

test('measurements without a station are skipped', () => {
	const tally = newTally();

	expect(parseMeasurements({ temperature: 1 }, tally)).toBeUndefined();
	expect(parseMeasurements(null, tally)).toBeUndefined();
	expect(tally).toEqual({ ...NOTHING_LOST, skippedMeasurements: 2 });
});

test('the attribution of a source is returned under its name', () => {
	const tally = newTally();

	expect(
		parseSources([{ source: 'dmi', status: 'ok', attribution: ATTRIBUTION }], tally)
	).toStrictEqual({ dmi: ATTRIBUTION });
	expect(tally).toEqual(NOTHING_LOST);
});

test('a source without provider, notice or attribution is left out, the others stay', () => {
	const sources = parseSources(
		[
			{ source: 'a', attribution: null },
			{ source: 'b', attribution: { ...ATTRIBUTION, provider: undefined } },
			{ source: 'c', attribution: { ...ATTRIBUTION, notice: '' } },
			{ attribution: ATTRIBUTION },
			null,
			{ source: 'dmi', attribution: ATTRIBUTION }
		],
		newTally()
	);

	expect(Object.keys(sources)).toEqual(['dmi']);
});

test.each(['javascript:alert(1)', 'data:text/html,x', '//example.org', '/licence', '', 5])(
	'a link that is not http or https is dropped: %j',
	(link) => {
		const tally = newTally();
		const attribution = { ...ATTRIBUTION, url: link, license_url: link };

		expect(parseSources([{ source: 'dmi', attribution }], tally)).toStrictEqual({
			dmi: {
				provider: 'DMI',
				license: 'CC BY 4.0',
				notice: 'Source: DMI',
				changes: 'Units converted to SI.'
			}
		});
		expect(tally.droppedFields).toBe(2);
	}
);

test('a source named __proto__ is an ordinary entry', () => {
	const sources = parseSources([{ source: '__proto__', attribution: ATTRIBUTION }], newTally());

	expect(Object.keys(sources)).toEqual(['__proto__']);
	expect(Object.getPrototypeOf(sources)).toBe(Object.prototype);
});
