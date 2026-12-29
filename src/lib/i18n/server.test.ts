import type { RequestEvent } from '@sveltejs/kit';
import type { ResolveOptions } from '@sveltejs/kit/hooks';
import { expect, test } from 'vitest';
import { handle } from '../../hooks.server';
import template from '../../app.html?raw';

/** Sends a request through the hook. The page waits for `ready`, then answers with the template. */
async function visit(headers: Record<string, string>, cookie?: string, ready?: Promise<void>) {
	const locals: Partial<App.Locals> = {};
	// Only what the hook uses.
	const event = {
		request: new Request('http://localhost/', { headers }),
		cookies: { get: (name: string) => (name === 'lang' ? cookie : undefined) },
		locals
	} as unknown as RequestEvent;

	const response = await handle({
		event,
		resolve: async (_event: RequestEvent, options?: ResolveOptions) => {
			await ready;
			const html = await options?.transformPageChunk?.({ html: template, done: true });
			return new Response(html);
		}
	});
	const lang = /<html lang="(.*?)">/.exec(await response.text())?.[1];
	return { html: lang, locals: locals.lang };
}

test('the first visit is in the language of the browser', async () => {
	expect(await visit({ 'accept-language': 'ru-RU,ru;q=0.9' })).toEqual({
		html: 'ru',
		locals: 'ru'
	});
	expect(await visit({ 'accept-language': 'de' })).toEqual({ html: 'en', locals: 'en' });
	expect(await visit({})).toEqual({ html: 'en', locals: 'en' });
});

test('the next visit is in the remembered language', async () => {
	expect(await visit({ 'accept-language': 'en' }, 'ru')).toEqual({ html: 'ru', locals: 'ru' });
});

test('two requests at the same time keep their own language', async () => {
	const { promise, resolve } = Promise.withResolvers<void>();
	const russian = visit({ 'accept-language': 'ru' }, undefined, promise);
	const english = visit({ 'accept-language': 'en' }, undefined, promise);
	resolve();

	expect(await russian).toEqual({ html: 'ru', locals: 'ru' });
	expect(await english).toEqual({ html: 'en', locals: 'en' });
});
