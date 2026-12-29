import { defineMessages } from '../i18n';

/** The same in both languages. */
export const PROJECT_NAME = 'ventus-ui';

/** The names of the sections, in the header, on the start page and as titles of their pages. */
export const sectionNames = defineMessages({
	en: { globe: 'Globe', monitoring: 'Monitoring' },
	ru: { globe: 'Глобус', monitoring: 'Мониторинг' }
});

export const navigationTexts = defineMessages({
	en: {
		skip: 'Skip to the content',
		sections: 'Sections',
		later: 'coming later'
	},
	ru: {
		skip: 'Перейти к содержанию',
		sections: 'Разделы',
		later: 'появится позже'
	}
});

export const errorTexts = defineMessages({
	en: {
		notFound: 'There is no page at this address',
		notFoundHelp: 'Check the address for typing mistakes, or go on from the start page.',
		failed: 'This page could not be shown',
		failedHelp: 'Something went wrong while it was being loaded. Try again in a moment.',
		retry: 'Try again',
		start: 'Go to the start page',
		code: (status: number) => `Error ${status}`
	},
	ru: {
		notFound: 'По этому адресу нет страницы',
		notFoundHelp: 'Проверьте, нет ли в адресе опечатки, или начните с главной страницы.',
		failed: 'Не удалось показать страницу',
		failedHelp: 'При её загрузке произошла ошибка. Попробуйте ещё раз чуть позже.',
		retry: 'Попробовать ещё раз',
		start: 'На главную страницу',
		code: (status) => `Ошибка ${status}`
	}
});
