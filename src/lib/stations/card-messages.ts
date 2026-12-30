import { defineMessages, type Lang } from '../i18n';
import type { Metric, StationStatus } from '../network/types';

export const cardTexts = defineMessages({
	en: {
		source: (provider: string) => `Source: ${provider}`,
		measured: (age: string) => `Measured ${age}`,
		noData: 'No data yet',
		lastData: (age: string) => `No values now. Last data ${age}`,
		license: 'Licence',
		changes: (changes: string) => `Changes: ${changes}`
	},
	ru: {
		source: (provider) => `Источник: ${provider}`,
		measured: (age) => `Измерено ${age}`,
		noData: 'Данных пока нет',
		lastData: (age) => `Сейчас значений нет. Последние данные ${age}`,
		license: 'Лицензия',
		changes: (changes) => `Изменения: ${changes}`
	}
});

export const statusTexts = defineMessages({
	en: {
		ok: 'Working',
		partial: 'One of the measurements has stopped coming',
		suspect: 'Values of a sensor cannot be trusted',
		silent: 'Has stopped sending data',
		source_down: 'The whole source has stopped',
		unknown: 'Not known yet'
	},
	ru: {
		ok: 'Работает',
		partial: 'Одно из измерений перестало поступать',
		suspect: 'Значениям одного из датчиков нельзя доверять',
		silent: 'Перестала присылать данные',
		source_down: 'Весь источник перестал работать',
		unknown: 'Пока неизвестно'
	}
} satisfies Record<Lang, Record<StationStatus, string>>);

export const metricNames = defineMessages({
	en: {
		temperature: 'Temperature',
		dew_point: 'Dew point',
		relative_humidity: 'Humidity',
		wind_speed: 'Wind',
		wind_direction: 'Wind from',
		pressure_station: 'Pressure at station',
		pressure_msl: 'Pressure at sea level',
		visibility: 'Visibility',
		precipitation_1h: 'Precipitation, last hour'
	},
	ru: {
		temperature: 'Температура',
		dew_point: 'Точка росы',
		relative_humidity: 'Влажность',
		wind_speed: 'Ветер',
		wind_direction: 'Откуда ветер',
		pressure_station: 'Давление на станции',
		pressure_msl: 'Давление на уровне моря',
		visibility: 'Видимость',
		precipitation_1h: 'Осадки за час'
	}
} satisfies Record<Lang, Record<Metric, string>>);
