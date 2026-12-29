import { defineMessages } from '../i18n';

export const globeTexts = defineMessages({
	en: {
		map: 'Globe. The arrow keys turn it, plus and minus zoom.',
		loading: 'Loading the globe',
		failed: 'The globe could not be loaded. Check the connection and reload the page.',
		zoomIn: 'Zoom in',
		zoomOut: 'Zoom out',
		mapFrom: 'Map:',
		dataFrom: 'data:',
		contributors: '©\u00a0OpenStreetMap contributors'
	},
	ru: {
		map: 'Глобус. Стрелки поворачивают его, плюс и минус меняют масштаб.',
		loading: 'Глобус загружается',
		failed: 'Не удалось загрузить глобус. Проверьте соединение и обновите страницу.',
		zoomIn: 'Приблизить',
		zoomOut: 'Отдалить',
		mapFrom: 'Карта:',
		dataFrom: 'данные:',
		contributors: '©\u00a0участники OpenStreetMap'
	}
});
