/** Set by Vitest. Vite, SvelteKit and Bun behave differently when they see them. */
const OF_VITEST = /^(VITEST(_.*)?|TEST|NODE_ENV|MODE|DEV|PROD|SSR|BASE_URL)$/;

/** The environment for a process that a test starts, as if it were started from a shell. */
export function shellEnvironment(extra: Record<string, string> = {}): Record<string, string> {
	const own = Object.entries(process.env).filter(
		(entry): entry is [string, string] => entry[1] !== undefined && !OF_VITEST.test(entry[0])
	);
	return { ...Object.fromEntries(own), ...extra };
}
