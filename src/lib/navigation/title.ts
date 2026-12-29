import type { Lang } from '../i18n';
import { startTexts } from '../start/messages';
import { errorTexts, PROJECT_NAME, sectionNames } from './messages';

/** The title of the page for the tab of the browser. A new section gets its title here. */
export function pageTitle(lang: Lang, pathname: string, status: number): string {
	return [nameOf(lang, pathname, status), PROJECT_NAME].filter(Boolean).join(' – ');
}

function nameOf(lang: Lang, pathname: string, status: number): string | undefined {
	if (status === 404) return errorTexts[lang].notFound;
	if (status >= 400) return errorTexts[lang].failed;
	switch (pathname) {
		case '/':
			return startTexts[lang].heading;
		case '/globe':
			return sectionNames[lang].globe;
		default:
			return undefined;
	}
}
