const DEFAULT_VENTUS_METEO_URL = 'https://ventus-meteo.duckdns.org';

/** The address of the backend from `VENTUS_METEO_URL`. Fails if it cannot be one. */
export function ventusMeteoUrl(
	env: Readonly<Record<string, string | undefined>> = process.env
): string {
	const value = env.VENTUS_METEO_URL?.trim() || DEFAULT_VENTUS_METEO_URL;
	const url = URL.canParse(value) ? new URL(value) : undefined;
	const usable =
		url &&
		/^https?:$/.test(url.protocol) &&
		// Paths are added to the end, and `fetch` refuses addresses with a user.
		!/[?#]/.test(value) &&
		!url.username &&
		!url.password;
	if (!usable) {
		// Without the value: it may contain a password.
		throw new Error(
			'VENTUS_METEO_URL must be an http or https address without user, query and fragment, ' +
				`for example ${DEFAULT_VENTUS_METEO_URL}`
		);
	}
	return url.href;
}
