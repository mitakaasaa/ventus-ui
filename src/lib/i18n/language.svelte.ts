import { getContext, setContext } from 'svelte';
import { LANG_COOKIE } from './detect';
import type { Lang } from './messages';

const CONTEXT = Symbol('language');
const YEAR_IN_SECONDS = 365 * 24 * 60 * 60;

/** The language of one visitor. */
export class Language {
	#current = $state<Lang>('en');

	constructor(initial: Lang) {
		this.#current = initial;
	}

	get current(): Lang {
		return this.#current;
	}

	/** Changes the language of the page and remembers it. Only in the browser. */
	choose(lang: Lang): void {
		this.#current = lang;
		document.documentElement.lang = lang;
		document.cookie = `${LANG_COOKIE}=${lang}; Max-Age=${YEAR_IN_SECONDS}; Path=/; SameSite=Lax`;
	}
}

/** Gives the language to all components below. The root layout does this. */
export function setLanguage(language: Language): void {
	setContext(CONTEXT, language);
}

/** The language for this component. Call it while the component is created. */
export function getLanguage(): Language {
	const language = getContext<Language | undefined>(CONTEXT);
	if (!language) throw new Error('No language in the context: the root layout sets it');
	return language;
}

/** For tests that render a component alone: `render(Card, { context: languageContext(language) })`. */
export function languageContext(language: Language): Map<unknown, unknown> {
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- never changes
	return new Map([[CONTEXT, language]]);
}
