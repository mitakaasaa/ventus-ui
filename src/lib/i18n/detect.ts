import { isLang, type Lang } from './messages';

/** The cookie that remembers the choice of the visitor. */
export const LANG_COOKIE = 'lang';

// One entry of Accept-Language, such as `ru-RU` or `en;q=0.8`.
const ENTRY =
	/^\s*([a-z]{1,8}(?:-[a-z0-9]{1,8})*|\*)\s*(?:;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)\s*)?$/i;

/** The chosen language, else the one that the browser prefers, else English. */
export function detectLang(
	cookie: string | undefined,
	acceptLanguage: string | null | undefined
): Lang {
	if (isLang(cookie)) return cookie;

	let preferred = '';
	let highest = 0;
	for (const entry of (acceptLanguage ?? '').split(',')) {
		const [, tag, quality = '1'] = ENTRY.exec(entry) ?? [];
		// With equal quality the first one counts.
		if (tag && Number(quality) > highest) {
			preferred = tag;
			highest = Number(quality);
		}
	}
	return preferred.toLowerCase().split('-')[0] === 'ru' ? 'ru' : 'en';
}
