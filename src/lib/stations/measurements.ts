import { formatNumber, type Lang } from '../i18n';
import { METRICS, type Metric, type Station } from '../network/types';

// A no-break space keeps the number and its unit on one line.
const FORMATS: Record<Metric, { decimals: number; unit: Record<Lang, string> }> = {
	temperature: { decimals: 1, unit: { en: '\u00A0°C', ru: '\u00A0°C' } },
	dew_point: { decimals: 1, unit: { en: '\u00A0°C', ru: '\u00A0°C' } },
	relative_humidity: { decimals: 0, unit: { en: '%', ru: '\u00A0%' } },
	wind_speed: { decimals: 1, unit: { en: '\u00A0m/s', ru: '\u00A0м/с' } },
	wind_direction: { decimals: 0, unit: { en: '°', ru: '°' } },
	pressure_station: { decimals: 1, unit: { en: '\u00A0hPa', ru: '\u00A0гПа' } },
	pressure_msl: { decimals: 1, unit: { en: '\u00A0hPa', ru: '\u00A0гПа' } },
	visibility: { decimals: 0, unit: { en: '\u00A0m', ru: '\u00A0м' } },
	precipitation_1h: { decimals: 1, unit: { en: '\u00A0mm', ru: '\u00A0мм' } }
};

// Clockwise from north, in equal steps.
const COMPASS: Record<Lang, readonly string[]> = {
	en: 'N NNE NE ENE E ESE SE SSE S SSW SW WSW W WNW NW NNW'.split(' '),
	ru: 'С ССВ СВ ВСВ В ВЮВ ЮВ ЮЮВ Ю ЮЮЗ ЮЗ ЗЮЗ З ЗСЗ СЗ ССЗ'.split(' ')
};

function compassPoint(lang: Lang, degrees: number): string {
	const points = COMPASS[lang];
	const step = Math.round((degrees / 360) * points.length) % points.length;
	return points.at(step) ?? '';
}

/** The usual decimals, or as many as a small value needs so that it does not look like 0. */
function decimalsFor(value: number, usual: number): number {
	const size = Math.abs(value);
	if (size === 0 || size >= 0.5 * 10 ** -usual) return usual;
	const exponent = Number(size.toExponential().split('e')[1]);
	// Intl allows at most 100 decimals.
	return Math.min(-exponent, 100);
}

/** A value with its unit, for wind direction also with the compass point: "260° W". */
export function formatMeasurement(lang: Lang, metric: Metric, value: number): string {
	const { decimals, unit } = FORMATS[metric];
	const text = formatNumber(lang, value, decimalsFor(value, decimals)) + unit[lang];
	return metric === 'wind_direction' ? `${text}\u00A0${compassPoint(lang, value)}` : text;
}

/** The measurements that the station has, in the order of `METRICS`. */
export function measurementsOf(station: Station): { metric: Metric; value: number }[] {
	return METRICS.flatMap((metric) => {
		const value = station[metric];
		return value === undefined ? [] : [{ metric, value }];
	});
}
