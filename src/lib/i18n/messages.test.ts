import { expect, test } from 'vitest';
import { defineMessages, plural } from './messages';

const messages = defineMessages({
	en: {
		title: 'Stations',
		count: (n: number) => `${n} ${plural('en', n, { one: 'station', other: 'stations' })}`
	},
	ru: {
		title: 'Станции',
		count: (n: number) =>
			`${n} ${plural('ru', n, { one: 'станция', few: 'станции', many: 'станций', other: 'станции' })}`
	}
});

test('each language has its own texts', () => {
	expect(messages.en.title).toBe('Stations');
	expect(messages.ru.title).toBe('Станции');
});

test.each([
	[0, '0 stations', '0 станций'],
	[1, '1 station', '1 станция'],
	[2, '2 stations', '2 станции'],
	[5, '5 stations', '5 станций'],
	[11, '11 stations', '11 станций'],
	[21, '21 stations', '21 станция'],
	[1.5, '1.5 stations', '1.5 станции']
])('the word fits the number %d', (count, en, ru) => {
	expect(messages.en.count(count)).toBe(en);
	expect(messages.ru.count(count)).toBe(ru);
});

// Never called: `bun run check` fails if one of these mistakes stops being a type error.
export function mistakesThatTheTypeCheckFinds() {
	// @ts-expect-error `b` is missing in Russian
	defineMessages({ en: { a: 'a', b: 'b' }, ru: { a: 'а' } });

	// @ts-expect-error `b` is missing in English
	defineMessages({ en: { a: 'a' }, ru: { a: 'а', b: 'б' } });

	const ru = { a: 'а', b: 'б' };
	// @ts-expect-error `b` is missing in English, and the Russian texts come from a variable
	defineMessages({ en: { a: 'a' }, ru });

	// @ts-expect-error a function in English, a text in Russian
	defineMessages({ en: { a: (n: number) => `${n}` }, ru: { a: 'а' } });

	// @ts-expect-error a text in English, a function in Russian
	defineMessages({ en: { a: 'a' }, ru: { a: (n: number) => `${n}` } });

	// @ts-expect-error different parameters
	defineMessages({ en: { a: (n: number) => `${n}` }, ru: { a: (name: string) => name } });

	// @ts-expect-error the parameter is a number
	messages.ru.count('1');

	// @ts-expect-error Russian needs `few` and `many` too
	plural('ru', 2, { one: 'станция', other: 'станции' });
}
