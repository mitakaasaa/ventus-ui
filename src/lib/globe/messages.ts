import { defineMessages } from '../i18n';

export const globeTexts = defineMessages({
	en: {
		map: 'Globe. The arrow keys turn it, plus and minus zoom.',
		loading: 'Loading the globe',
		failed: 'The globe could not be loaded. Check the connection and reload the page.',
		noWebGl:
			'This browser cannot draw the globe: it needs WebGL 2, which is missing or switched off. Update the browser, switch on hardware acceleration in its settings and reload the page.',
		noTiles:
			'The detailed map cannot be loaded at the moment. Without it the globe shows only the outlines of the countries.',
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
		noWebGl:
			'Этот браузер не может нарисовать глобус: нужен WebGL 2, а он отсутствует или выключен. Обновите браузер, включите в его настройках аппаратное ускорение и перезагрузите страницу.',
		noTiles:
			'Подробная карта сейчас недоступна. Пока её нет, глобус показывает только контуры стран.',
		zoomIn: 'Приблизить',
		zoomOut: 'Отдалить',
		mapFrom: 'Карта:',
		dataFrom: 'данные:',
		contributors: '©\u00a0участники OpenStreetMap'
	}
});
