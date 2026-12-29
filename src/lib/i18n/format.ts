import type { Lang } from './messages';

/** A number with exactly this many decimals. What rounds to zero has no minus sign. */
export function formatNumber(lang: Lang, value: number, decimals: number): string {
	return new Intl.NumberFormat(lang, {
		minimumFractionDigits: decimals,
		maximumFractionDigits: decimals,
		signDisplay: 'negative'
	}).format(value);
}

/**
 * Date and time in the time zone of the viewer, with the zone.
 * Only for the browser: the server does not know the time zone.
 */
export function formatDateTime(lang: Lang, date: Date): string {
	// `dateStyle` and `timeStyle` cannot be combined with `timeZoneName`.
	return new Intl.DateTimeFormat(lang, {
		year: 'numeric',
		month: 'short',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit',
		timeZoneName: 'short'
	}).format(date);
}

/**
 * How long ago something was, in full units: "5 minutes ago"; "now" below one minute.
 * Only for the browser, like all times: the page would arrive with an outdated age.
 */
export function formatAge(lang: Lang, date: Date, now: Date): string {
	const minutes = Math.trunc((date.getTime() - now.getTime()) / 60_000);
	const hours = Math.trunc(minutes / 60);
	const days = Math.trunc(hours / 24);

	// `auto` says "now" for 0, but would also say "yesterday" for 47 hours.
	if (minutes === 0) {
		return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(0, 'second');
	}
	const format = new Intl.RelativeTimeFormat(lang, { numeric: 'always' });
	if (days !== 0) return format.format(days, 'day');
	if (hours !== 0) return format.format(hours, 'hour');
	return format.format(minutes, 'minute');
}
