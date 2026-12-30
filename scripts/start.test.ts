import { expect, test } from 'vitest';
import { openCommand, siteUrl } from './start.ts';

test.each([
	['127.0.0.1', '3000', 'http://127.0.0.1:3000'],
	['localhost', '8080', 'http://localhost:8080'],
	['0.0.0.0', '3000', 'http://127.0.0.1:3000'],
	['::', '3000', 'http://[::1]:3000'],
	['fe80::1', '3000', 'http://[fe80::1]:3000']
])('a server on %s port %s is visited at %s', (host, port, url) => {
	expect(siteUrl(host, port)).toBe(url);
});

test.each([
	['linux', ['xdg-open', 'http://127.0.0.1:3000']],
	['darwin', ['open', 'http://127.0.0.1:3000']],
	['win32', ['cmd', '/c', 'start', '', 'http://127.0.0.1:3000']]
] as const)('on %s the browser is opened with %j', (platform, command) => {
	expect(openCommand(platform, 'http://127.0.0.1:3000')).toEqual(command);
});
