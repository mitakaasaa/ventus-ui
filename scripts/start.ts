// The one command for users: builds the site, serves it and opens it in the browser.

import { fileURLToPath } from 'node:url';

/** The address for a browser on this computer. */
export function siteUrl(host: string, port: string): string {
	// "Every interface" is an address to listen on, not one to visit.
	if (host === '0.0.0.0') host = '127.0.0.1';
	if (host === '::') host = '::1';
	return `http://${host.includes(':') ? `[${host}]` : host}:${port}`;
}

/** The command that opens an address in the default browser. */
export function openCommand(platform: NodeJS.Platform, url: string): [string, ...string[]] {
	if (platform === 'darwin') return ['open', url];
	// `start` is part of cmd; its first quoted argument is a window title.
	if (platform === 'win32') return ['cmd', '/c', 'start', '', url];
	return ['xdg-open', url];
}

async function build(): Promise<void> {
	const child = Bun.spawn([process.execPath, 'run', 'build'], {
		cwd: fileURLToPath(new URL('..', import.meta.url)),
		stdio: ['ignore', 'inherit', 'inherit']
	});
	const stop = () => child.kill();
	process.on('SIGINT', stop).on('SIGTERM', stop);
	const code = await child.exited;
	process.off('SIGINT', stop).off('SIGTERM', stop);
	if (code !== 0) process.exit(code);
}

async function waitForAnswer(url: string): Promise<void> {
	const deadline = Date.now() + 10_000;
	for (;;) {
		try {
			await fetch(url, { signal: AbortSignal.timeout(2_000) });
			return;
		} catch (cause) {
			if (Date.now() > deadline) throw new Error(`${url} does not answer`, { cause });
			await Bun.sleep(50);
		}
	}
}

function openBrowser(url: string): void {
	const command = openCommand(process.platform, url);
	if (process.env.CI || !Bun.which(command[0])) return;
	// Detached: Ctrl+C stops the site, not the browser.
	Bun.spawn(command, { stdio: ['ignore', 'ignore', 'ignore'], detached: true }).unref();
}

if (import.meta.main) {
	await build();
	await import('./serve.ts');
	const url = siteUrl(process.env.HOST ?? '', process.env.PORT ?? '');
	await waitForAnswer(url);
	console.log(`ventus-ui is running at ${url} (Ctrl+C stops it)`);
	openBrowser(url);
}
