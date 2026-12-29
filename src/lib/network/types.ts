export const STATUSES = ['ok', 'partial', 'suspect', 'silent', 'source_down', 'unknown'] as const;
export type StationStatus = (typeof STATUSES)[number];

export const METRICS = [
	'temperature',
	'dew_point',
	'relative_humidity',
	'wind_speed',
	'wind_direction',
	'pressure_station',
	'pressure_msl',
	'visibility',
	'precipitation_1h'
] as const;
export type Metric = (typeof METRICS)[number];

/** A value that the backend does not have is absent: never 0, never null. */
export type Station = {
	station: string;
	name: string;
	source: string;
	lat: number;
	lon: number;
	elevation?: number;
	status: StationStatus;
	/** Time of the last measurement, from /v1/stations (UTC, ISO 8601). */
	last_observed_at?: string;
	/** Time of the measurements below, from /v1/current (UTC, ISO 8601). */
	observed_at?: string;
} & Partial<Record<Metric, number>>;

export type Attribution = {
	provider: string;
	/** Text to show next to the data. */
	notice: string;
	url?: string;
	license?: string;
	license_url?: string;
	changes?: string;
};

export type Network = {
	/** When the pass that read this data was finished (UTC, ISO 8601). */
	read_at: string;
	/** By the `source` of a station. A source without terms to show is absent. */
	sources: Record<string, Attribution>;
	stations: Station[];
};
