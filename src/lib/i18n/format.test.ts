import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { formatAge, formatDateTime, formatNumber } from './format';

// Intl separates groups and units with different kinds of spaces.
const plainSpaces = (text: string) => text.replace(/\s/g, ' ');

test.each([
	[-0.7, 1, '-0.7', '-0,7'],
	[5, 1, '5.0', '5,0'],
	[0.014, 3, '0.014', '0,014'],
	[1013.25, 0, '1,013', '1 013'],
	[-0.04, 1, '0.0', '0,0']
])('%d with %d decimals', (value, decimals, en, ru) => {
	expect(plainSpaces(formatNumber('en', value, decimals))).toBe(en);
	expect(plainSpaces(formatNumber('ru', value, decimals))).toBe(ru);
});

beforeEach(() => vi.stubEnv('TZ', 'Europe/Berlin'));
afterEach(() => vi.unstubAllEnvs());

test('a date is in the time zone of the viewer and names it', () => {
	const date = new Date('2026-12-29T23:05:00Z');

	expect(plainSpaces(formatDateTime('en', date))).toBe('Dec 30, 2026, 12:05 AM GMT+1');
	expect(plainSpaces(formatDateTime('ru', date))).toBe('30 дек. 2026 г., 00:05 GMT+1');
});

test.each([
	['11:59:01', 'now', 'сейчас'],
	['11:59:00', '1 minute ago', '1 минуту назад'],
	['11:55:00', '5 minutes ago', '5 минут назад'],
	['11:00:01', '59 minutes ago', '59 минут назад'],
	['11:00:00', '1 hour ago', '1 час назад'],
	['12:02:00', 'in 2 minutes', 'через 2 минуты']
])('at 12:00:00 the age of %s is "%s"', (time, en, ru) => {
	const now = new Date('2026-12-29T12:00:00Z');
	const date = new Date(`2026-12-29T${time}Z`);

	expect(formatAge('en', date, now)).toBe(en);
	expect(formatAge('ru', date, now)).toBe(ru);
});

test('an age is counted in full days', () => {
	const now = new Date('2026-12-29T12:00:00Z');

	expect(formatAge('en', new Date('2026-12-28T12:00:01Z'), now)).toBe('23 hours ago');
	expect(formatAge('en', new Date('2026-12-27T12:00:01Z'), now)).toBe('1 day ago');
	expect(formatAge('ru', new Date('2026-12-26T12:00:00Z'), now)).toBe('3 дня назад');
});
