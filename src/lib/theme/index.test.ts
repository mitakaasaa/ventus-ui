// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest';
import { readToken } from './index';

afterEach(() => document.documentElement.removeAttribute('style'));

test('readToken returns the value of the token without spaces around it', () => {
	document.documentElement.style.setProperty('--color-accent', ' #123456 ');

	expect(readToken('color-accent')).toBe('#123456');
});

test('readToken says so when the styles are not loaded', () => {
	expect(() => readToken('color-accent')).toThrow('--color-accent is missing');
});
