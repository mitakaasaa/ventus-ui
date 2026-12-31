import { defineMessages, formatNumber, plural } from '../i18n';

export const stationTexts = defineMessages({
	en: {
		loading: 'Loading the stations',
		waiting: 'The server has not read the stations yet. This page will ask again by itself.',
		failed: 'The stations could not be loaded. Check the connection and try again.',
		retry: 'Try again',
		scale: (coldest: string, warmest: string) =>
			`Colours from blue at ${coldest} through pink to yellow at ${warmest}`,
		noTemperature: 'No temperature',
		count: (count: number) =>
			`${formatNumber('en', count, 0)} ${plural('en', count, { one: 'station', other: 'stations' })}`,
		read: 'Data read:',
		choose: 'Rest the mouse on a point, or tap it',
		close: 'Close the station'
	},
	ru: {
		loading: 'Станции загружаются',
		waiting: 'Сервер ещё не получил данные станций. Страница сама повторит запрос.',
		failed: 'Не удалось загрузить станции. Проверьте соединение и попробуйте ещё раз.',
		retry: 'Попробовать ещё раз',
		scale: (coldest, warmest) =>
			`Цвета от синего при ${coldest} через розовый до жёлтого при ${warmest}`,
		noTemperature: 'Без температуры',
		count: (count) =>
			`${formatNumber('ru', count, 0)} ${plural('ru', count, {
				one: 'станция',
				few: 'станции',
				many: 'станций',
				other: 'станции'
			})}`,
		read: 'Получено:',
		choose: 'Задержите мышь на точке или коснитесь её',
		close: 'Закрыть станцию'
	}
});
