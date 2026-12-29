import { building } from '$app/env';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { detectLang, LANG_COOKIE } from './lib/i18n/detect';
import { ventusMeteoUrl } from './lib/server/config';
import { startNetworkLoop } from './lib/server/network/store';

export const init: ServerInit = () => {
	// The build also runs this if a page is prerendered.
	if (building) return;
	startNetworkLoop({ baseUrl: ventusMeteoUrl() });
};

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
