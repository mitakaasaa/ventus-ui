export const LANGS = ['en', 'ru'] as const;
export type Lang = (typeof LANGS)[number];

export function isLang(value: unknown): value is Lang {
	return LANGS.some((lang) => lang === value);
}

// `never` accepts functions with any parameters; their real types are kept by `Translation`.
type Messages = Record<string, string | ((...args: never) => string)>;

/** The same keys as `M`, each a text or a function with the same parameters. */
type Translation<M extends Messages> = {
	readonly [Key in keyof M]: M[Key] extends (...args: infer Args) => string
		? (...args: Args) => string
		: string;
};

/**
 * The texts of one area in both languages. A key that only one language has is a type error.
 *
 * In a component: `const t = $derived(messages[language.current])`, then `{t.title}`.
 */
export function defineMessages<En extends Messages, Ru extends Translation<En>>(texts: {
	en: En;
	// The second part reports keys that English lacks, also if the texts come from a variable.
	ru: Ru & Record<Exclude<keyof Ru, keyof En>, never>;
}): { readonly en: En; readonly ru: Translation<En> } {
	return texts;
}

interface PluralForms {
	en: Record<'one' | 'other', string>;
	/** `other` is for fractions: 1 станция, 2 станции, 5 станций, 1,5 станции. */
	ru: Record<'one' | 'few' | 'many' | 'other', string>;
}

/** The form of a word that fits the number, without the number itself. */
export function plural<L extends Lang>(lang: L, count: number, forms: PluralForms[L]): string {
	// `PluralForms` has every category that the rules of its language can select.
	const byCategory = forms as Partial<Record<Intl.LDMLPluralRule, string>>;
	return byCategory[new Intl.PluralRules(lang).select(count)] ?? forms.other;
}
