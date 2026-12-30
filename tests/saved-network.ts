import { readdirSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const FOLDER = new URL('./fixtures/network-2026-12-29/', import.meta.url);

type Page = { next_after: string | null };

function unpack(file: string): string {
	return gunzipSync(readFileSync(new URL(file, FOLDER))).toString('utf8');
}

/**
 * The saved answers of ventus-meteo as JSON text, by the path and query that asks for them, in the
 * order of one pass: `/v1/sources`, the pages of `/v1/stations`, the pages of `/v1/current`.
 */
export function savedAnswers(): Map<string, string> {
	const answers = new Map([['/v1/sources', unpack('sources.json.gz')]]);
	const files = readdirSync(FOLDER).toSorted();
	for (const name of ['stations', 'current']) {
		let after: string | null = null;
		for (const file of files.filter((file) => file.startsWith(`${name}-`))) {
			const text = unpack(file);
			const query = new URLSearchParams({ limit: '1000' });
			if (after !== null) query.set('after', after);
			answers.set(`/v1/${name}?${query}`, text);
			after = (JSON.parse(text) as Page).next_after;
		}
	}
	return answers;
}
