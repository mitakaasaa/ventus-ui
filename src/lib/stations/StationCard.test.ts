// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Language, languageContext, type Lang } from '../i18n';
import { STATUSES, type Attribution, type Station } from '../network/types';
import StationCard from './StationCard.svelte';

const dmi: Attribution = {
	provider: 'Danish Meteorological Institute (DMI)',
	notice: 'Source: Danmarks Meteorologiske Institut (DMI)',
	url: 'https://www.dmi.dk/friedata',
	license: 'CC BY 4.0',
	license_url: 'https://creativecommons.org/licenses/by/4.0/',
	changes: 'Units converted to SI.'
};
const sources: Record<string, Attribution> = {
	dmi,
	smhi: { provider: 'SMHI', notice: 'Credit to SMHI' }
};
const bare: Station = {
	station: 'dmi-06180',
	name: 'Københavns Lufthavn',
	source: 'dmi',
	lat: 55.614,
	lon: 12.6455,
	status: 'ok'
};
const full: Station = {
	...bare,
	observed_at: '2026-12-29T11:55:00Z',
	temperature: -5.25,
	dew_point: -7,
	relative_humidity: 85,
	wind_speed: 6.31,
	wind_direction: 260,
	pressure_station: 987.6,
	pressure_msl: 1013.2,
	visibility: 9000,
	precipitation_1h: 0.014
};

beforeEach(() => {
	vi.stubEnv('TZ', 'Europe/Berlin');
	vi.useFakeTimers({ now: new Date('2026-12-29T12:00:00Z'), toFake: ['Date'] });
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllEnvs();
});

function open(stations: Station[], lang: Lang = 'en', from = sources) {
	const language = new Language(lang);
	return {
		language,
		...render(StationCard, {
			props: { stations, sources: from },
			context: languageContext(language)
		})
	};
}

// Intl separates groups and units with different kinds of spaces.
const plain = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();
const cardText = (container: Element) => plain(container.textContent);

/** Pairs of name and value, as they are read. */
function shownMeasurements() {
	const values = screen.queryAllByRole('definition').map((value) => plain(value.textContent));
	return screen
		.queryAllByRole('term')
		.map((name, index) => [plain(name.textContent), values[index]]);
}

test('shows name, id, source, status and all nine measurements with units', () => {
	open([full]);

	expect(screen.getByRole('heading', { name: 'Københavns Lufthavn' })).toBeTruthy();
	expect(screen.getByText('dmi-06180')).toBeTruthy();
	expect(screen.getByText('Source: Danish Meteorological Institute (DMI)')).toBeTruthy();
	expect(screen.getByText('Working')).toBeTruthy();
	expect(shownMeasurements()).toEqual([
		['Temperature', '-5.3 °C'],
		['Dew point', '-7.0 °C'],
		['Humidity', '85%'],
		['Wind', '6.3 m/s'],
		['Wind from', '260° W'],
		['Pressure at station', '987.6 hPa'],
		['Pressure at sea level', '1,013.2 hPa'],
		['Visibility', '9,000 m'],
		['Precipitation, last hour', '0.01 mm']
	]);
});

test('shows the age of the measurement and its exact time with the zone', () => {
	const { container } = open([full]);

	expect(cardText(container)).toContain('Measured 5 minutes ago');
	const time = container.querySelector('time');
	expect(time?.dateTime).toBe('2026-12-29T11:55:00Z');
	expect(plain(time?.textContent)).toBe('Dec 29, 2026, 12:55 PM GMT+1');
});

test('counts the age anew when the open card gets other stations', async () => {
	const { container, rerender } = open([full]);

	vi.setSystemTime(new Date('2026-12-29T12:10:00Z'));
	await rerender({ stations: [{ ...full, station: 'dmi-06181' }] });

	expect(cardText(container)).toContain('Measured 15 minutes ago');
});

test('leaves out a missing measurement and shows a measured 0', () => {
	open([{ ...bare, observed_at: '2026-12-29T11:55:00Z', temperature: 0, precipitation_1h: 0 }]);

	expect(shownMeasurements()).toEqual([
		['Temperature', '0.0 °C'],
		['Precipitation, last hour', '0.0 mm']
	]);
});

test.each<[Lang, string, string]>([
	['en', 'Not known yet', 'No data yet'],
	['ru', 'Пока неизвестно', 'Данных пока нет']
])(
	'a station without measurements shows its status and "no data yet" (%s)',
	(lang, status, text) => {
		const { container } = open([{ ...bare, status: 'unknown' }], lang);

		expect(screen.getByText(status)).toBeTruthy();
		expect(screen.getByText(text)).toBeTruthy();
		expect(shownMeasurements()).toEqual([]);
		expect(container.querySelector('time')).toBeNull();
	}
);

test.each<[Lang, string, string]>([
	['en', 'No values now. Last data 3 days ago', 'Dec 26, 2026, 10:00 AM GMT+1'],
	['ru', 'Сейчас значений нет. Последние данные 3 дня назад', '26 дек. 2026 г., 10:00 GMT+1']
])(
	'a station without measurements that has sent data before says when it last did (%s)',
	(lang, text, date) => {
		const { container } = open(
			[{ ...bare, status: 'silent', last_observed_at: '2026-12-26T09:00:00Z' }],
			lang
		);

		expect(cardText(container)).toContain(`${text} ${date}`);
		const time = container.querySelector('time');
		expect(time?.dateTime).toBe('2026-12-26T09:00:00Z');
		expect(plain(time?.textContent)).toBe(date);
		expect(screen.queryByText(/No data yet|Данных пока нет/)).toBeNull();
		expect(shownMeasurements()).toEqual([]);
	}
);

test('a station with measurements looks the same when it says when it last sent data', () => {
	const without = open([full]).container.innerHTML;
	cleanup();

	const { container } = open([{ ...full, last_observed_at: '2026-12-29T11:55:00Z' }]);

	expect(container.innerHTML).toBe(without);
});

test.each([
	['ok', 'Working', 'Работает'],
	[
		'partial',
		'One of the measurements has stopped coming',
		'Одно из измерений перестало поступать'
	],
	[
		'suspect',
		'Values of a sensor cannot be trusted',
		'Значениям одного из датчиков нельзя доверять'
	],
	['silent', 'Has stopped sending data', 'Перестала присылать данные'],
	['source_down', 'The whole source has stopped', 'Весь источник перестал работать'],
	['unknown', 'Not known yet', 'Пока неизвестно']
] as const)('says the status %s in words in both languages', async (status, en, ru) => {
	const { language } = open([{ ...full, status }]);
	expect(screen.getByText(en)).toBeTruthy();

	language.choose('ru');
	await tick();

	expect(screen.getByText(ru)).toBeTruthy();
	expect(screen.queryByText(en)).toBeNull();
});

test('every status has a sign of its own shape', () => {
	const { container } = open(
		STATUSES.map((status) => ({ ...bare, station: `dmi-${status}`, status }))
	);

	const shapes = [...container.querySelectorAll('svg path')].map((path) => path.getAttribute('d'));
	expect(shapes).toHaveLength(STATUSES.length);
	expect(new Set(shapes).size).toBe(STATUSES.length);
});

test('texts, numbers and times are Russian, the name of the station stays', () => {
	const { container } = open([full], 'ru');

	expect(screen.getByRole('heading', { name: 'Københavns Lufthavn' })).toBeTruthy();
	expect(shownMeasurements()).toEqual([
		['Температура', '-5,3 °C'],
		['Точка росы', '-7,0 °C'],
		['Влажность', '85 %'],
		['Ветер', '6,3 м/с'],
		['Откуда ветер', '260° З'],
		['Давление на станции', '987,6 гПа'],
		['Давление на уровне моря', '1 013,2 гПа'],
		['Видимость', '9 000 м'],
		['Осадки за час', '0,01 мм']
	]);
	const text = cardText(container);
	expect(text).toContain('Источник: Danish Meteorological Institute (DMI)');
	expect(text).toContain('Измерено 5 минут назад');
	expect(text).toContain('29 дек. 2026 г., 12:55 GMT+1');
	expect(text).toContain('Изменения: Units converted to SI.');
});

test('shows the credit with its changes and a safe link to the licence', () => {
	open([full]);

	expect(screen.getByText(/Danmarks Meteorologiske Institut/)).toBeTruthy();
	expect(screen.getByText('Changes: Units converted to SI.')).toBeTruthy();
	const link = screen.getByRole('link', { name: 'CC BY 4.0' });
	expect(link.getAttribute('href')).toBe('https://creativecommons.org/licenses/by/4.0/');
	expect(link.getAttribute('target')).toBe('_blank');
	expect(link.getAttribute('rel')).toBe('noopener noreferrer');
});

test('a credit without link and changes is only its notice', () => {
	const { container } = open([{ ...full, source: 'smhi' }]);

	expect(screen.getByText('Credit to SMHI')).toBeTruthy();
	expect(screen.queryByRole('link')).toBeNull();
	expect(cardText(container)).not.toContain('Changes');
});

test('a licence without a name is linked with a general word', () => {
	open([full], 'ru', { dmi: { ...dmi, license: undefined } });

	expect(screen.getByRole('link', { name: 'Лицензия' })).toBeTruthy();
});

test('a source without terms is shown with its id', () => {
	open([{ ...full, source: 'synthetic' }]);

	expect(screen.getByText('Source: synthetic')).toBeTruthy();
	expect(screen.queryByRole('link')).toBeNull();
});

test('lists all stations with their own values and repeats no credit', () => {
	open(
		[
			full,
			{ ...bare, station: 'dmi-2', name: 'Second' },
			{ ...full, station: 'smhi-3', name: 'Third', source: 'smhi', temperature: 7 },
			{ ...full, station: 'copy-4', name: 'Fourth', source: 'copy' }
		],
		'en',
		{ ...sources, copy: { ...dmi, provider: 'Copy' } }
	);

	const station = (name: string) => {
		const item = screen.getByRole('heading', { name }).closest('li');
		if (!item) throw new Error(`${name} is not in the list`);
		return within(item);
	};
	expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual([
		'Københavns Lufthavn',
		'Second',
		'Third',
		'Fourth'
	]);
	expect(station('Second').getByText('No data yet')).toBeTruthy();
	expect(station('Third').getByText('Source: SMHI')).toBeTruthy();
	expect(station('Third').getByText(/^7\.0/)).toBeTruthy();
	expect(station('Fourth').getByText('Source: Copy')).toBeTruthy();
	expect(screen.getAllByText(/Danmarks Meteorologiske Institut/)).toHaveLength(1);
	expect(screen.getAllByText('Credit to SMHI')).toHaveLength(1);
});

test('texts from the data are never read as HTML', () => {
	const html = '<img src=x>';
	const { container } = open([{ ...full, name: html, station: html }], 'en', {
		dmi: { ...dmi, provider: html, notice: html, license: html, changes: html }
	});

	expect(container.querySelector('img')).toBeNull();
	expect(cardText(container).split(html)).toHaveLength(7);
});
