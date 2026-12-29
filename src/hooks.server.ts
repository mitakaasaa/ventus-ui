import type { Handle } from '@sveltejs/kit/hooks';
import { detectLang, LANG_COOKIE } from './lib/i18n/detect';

export const handle: Handle = ({ event, resolve }) => {
	const lang = detectLang(
		event.cookies.get(LANG_COOKIE),
		event.request.headers.get('accept-language')
	);
	event.locals.lang = lang;

	return resolve(event, {
		transformPageChunk: ({ html }) => html.replace('<html lang="%lang%">', `<html lang="${lang}">`)
	});
};
