import {
	METRICS,
	STATUSES,
	type Attribution,
	type Metric,
	type Station,
	type StationStatus
} from '../../network/types';

/** What was left out of the network because it was not of the expected form. */
export type Tally = {
	skippedStations: number;
	/** Entries of /v1/current that belong to no station in the result. */
	skippedMeasurements: number;
	/** Single fields with an unexpected value. A `null` that the contract allows is not counted. */
	droppedFields: number;
};

export type Measurements = Pick<Station, 'observed_at' | Metric>;

type Fields = Record<string, unknown>;
type Guard<T> = (value: unknown) => value is T;

const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

function isFields(value: unknown): value is Fields {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
	return typeof value === 'string' && value.trim() !== '';
}

// JSON can hold numbers such as 1e999, which become Infinity.
function isNumber(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value);
}

function isUtcTime(value: unknown): value is string {
	return typeof value === 'string' && UTC_TIME.test(value) && !Number.isNaN(Date.parse(value));
}

function isWebLink(value: unknown): value is string {
	if (typeof value !== 'string') return false;
	const protocol = URL.parse(value)?.protocol;
	return protocol === 'http:' || protocol === 'https:';
}

function isStatus(value: unknown): value is StationStatus {
	return STATUSES.some((status) => status === value);
}

function isWithin(value: unknown, limit: number): value is number {
	return isNumber(value) && Math.abs(value) <= limit;
}

/** Copies a field that may be missing. One of an unexpected form is dropped and counted. */
function copyOptional<K extends string, T>(
	from: Fields,
	to: Partial<Record<K, T>>,
	key: K,
	isExpected: Guard<T>,
	tally: Tally
): void {
	const value = from[key];
	if (value === undefined || value === null) return;
	if (isExpected(value)) to[key] = value;
	else tally.droppedFields++;
}

/** The entries of an answer. Throws if the answer has none, not even an empty list. */
export function parseData(body: unknown): unknown[] {
	if (!isFields(body) || !Array.isArray(body.data)) throw new Error('the answer has no data array');
	return body.data;
}

/** The cursor of the next page, or `undefined` on the last one. */
export function parseNextCursor(body: unknown): string | undefined {
	// Without a clear answer, stopping here could pass off a part of the network as all of it.
	if (!isFields(body) || typeof body.has_more !== 'boolean') {
		throw new Error('the answer does not say whether there are more pages');
	}
	// `next_after` is filled on the last page too, so only `has_more` tells the end.
	if (!body.has_more) return undefined;
	if (!isText(body.next_after)) throw new Error('the answer has no cursor for the next page');
	return body.next_after;
}

export function parseSources(entries: unknown[], tally: Tally): Record<string, Attribution> {
	const sources: [string, Attribution][] = [];
	for (const entry of entries) {
		if (!isFields(entry) || !isText(entry.source)) {
			tally.droppedFields++;
			continue;
		}
		const from = entry.attribution;
		// `null` is allowed: synthetic data has nobody to credit.
		if (from === undefined || from === null) continue;
		if (!isFields(from) || !isText(from.provider) || !isText(from.notice)) {
			tally.droppedFields++;
			continue;
		}
		const attribution: Attribution = { provider: from.provider, notice: from.notice };
		copyOptional(from, attribution, 'url', isWebLink, tally);
		copyOptional(from, attribution, 'license', isText, tally);
		copyOptional(from, attribution, 'license_url', isWebLink, tally);
		copyOptional(from, attribution, 'changes', isText, tally);
		sources.push([entry.source, attribution]);
	}
	// Unlike an assignment, this is also safe for a source named `__proto__`.
	return Object.fromEntries(sources);
}

/** A station of /v1/stations, or `undefined` if it cannot be identified or placed on the map. */
export function parseStation(entry: unknown, tally: Tally): Station | undefined {
	if (
		!isFields(entry) ||
		!isText(entry.station) ||
		!isText(entry.source) ||
		!isWithin(entry.lat, 90) ||
		!isWithin(entry.lon, 180)
	) {
		tally.skippedStations++;
		return undefined;
	}
	const station: Station = {
		station: entry.station,
		name: entry.station,
		source: entry.source,
		lat: entry.lat,
		lon: entry.lon,
		status: 'unknown'
	};
	// The contract promises these two, so a missing one is counted as well.
	if (isText(entry.name)) station.name = entry.name;
	else tally.droppedFields++;
	if (isStatus(entry.status)) station.status = entry.status;
	else tally.droppedFields++;
	copyOptional(entry, station, 'elevation', isNumber, tally);
	copyOptional(entry, station, 'last_observed_at', isUtcTime, tally);
	return station;
}

/** An entry of /v1/current, or `undefined` if it does not say which station it belongs to. */
export function parseMeasurements(
	entry: unknown,
	tally: Tally
): { station: string; measurements: Measurements } | undefined {
	if (!isFields(entry) || !isText(entry.station)) {
		tally.skippedMeasurements++;
		return undefined;
	}
	const measurements: Measurements = {};
	copyOptional(entry, measurements, 'observed_at', isUtcTime, tally);
	for (const metric of METRICS) copyOptional(entry, measurements, metric, isNumber, tally);
	return { station: entry.station, measurements };
}
