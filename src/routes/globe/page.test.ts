// @vitest-environment jsdom
// What the page says while the stations load. The globe itself is only a stand-in here; the real
// one with its stations is tested in tests/browser/stations.browser.ts.
import { render, screen } from '@testing-library/svelte';
import type { Map as GlobeMap } from 'maplibre-gl';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Language, languageContext, type Lang } from '../../lib/i18n';
import type { Network } from '../../lib/network/types';
import Page from './+page.svelte';

const globe = vi.hoisted(() => ({
	onready: (() => {}) as (map: unknown, flywheel: unknown) => void
}));
vi.mock('../../lib/globe/Globe.svelte', () => ({
	default: (_anchor: unknown, props: { onready: typeof globe.onready }) => {
		globe.onready = props.onready;
	}
}));

const network: Network = {
	read_at: '2026-12-29T12:00:00.000Z',
	sources: {},
	stations: [{ station: 'dmi-1', name: 'A', source: 'dmi', lat: 55, lon: 12, status: 'ok' }]
};
const server = vi.fn<(url: string, init: { signal: AbortSignal }) => Promise<Response>>();
const map = {
	addSource: vi.fn<GlobeMap['addSource']>(),
	addLayer: vi.fn<GlobeMap['addLayer']>(),
	// For StationChooser, which is tested on its own.
	getCanvasContainer: () => document.createElement('div'),
	isMoving: () => false,
	on: () => ({ unsubscribe: () => {} })
};

beforeEach(() => {
	vi.stubGlobal('fetch', server);
	server.mockImplementation(() => new Promise(() => {}));
});
afterEach(() => {
	server.mockReset();
	map.addSource.mockClear();
	map.addLayer.mockClear();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	document.documentElement.removeAttribute('lang');
	document.cookie = 'lang=; Max-Age=0; Path=/';
});

function open(lang: Lang) {
	const language = new Language(lang);
	return { language, ...render(Page, { context: languageContext(language) }) };
}

const texts = {
	en: {
		loading: 'Loading the stations',
		waiting: 'The server has not read the stations yet. This page will ask again by itself.',
		failed: 'The stations could not be loaded. Check the connection and try again.',
		retry: 'Try again',
		count: '1 station'
	},
	ru: {
		loading: 'Станции загружаются',
		waiting: 'Сервер ещё не получил данные станций. Страница сама повторит запрос.',
		failed: 'Не удалось загрузить станции. Проверьте соединение и попробуйте ещё раз.',
		retry: 'Попробовать ещё раз',
		count: '1 станция'
	}
} as const;

test.each(['en', 'ru'] as const)('in %s it says that the stations are loading', (lang) => {
	open(lang);

	expect(screen.getByRole('status').textContent).toBe(texts[lang].loading);
});

test.each(['en', 'ru'] as const)('in %s it says that our server has no data yet', async (lang) => {
	server.mockResolvedValueOnce(new Response(null, { status: 503 }));

	open(lang);

	await vi.waitFor(() => expect(screen.getByRole('status').textContent).toBe(texts[lang].waiting));
});

test.each(['en', 'ru'] as const)(
	'in %s it says that loading has failed, and the button loads again',
	async (lang) => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		server
			.mockRejectedValueOnce(new TypeError('no connection'))
			.mockResolvedValueOnce(Response.json(network));
		open(lang);
		globe.onready(map, { turned: false });
		expect((await screen.findByRole('alert')).textContent).toBe(texts[lang].failed);
		expect(map.addSource).not.toHaveBeenCalled();

		screen.getByRole('button', { name: texts[lang].retry }).click();
		await tick();

		expect(screen.getByRole('status').textContent).toBe(texts[lang].loading);
		expect(screen.queryByRole('alert')).toBeNull();
		expect(await screen.findByText(texts[lang].count)).toBeTruthy();
		expect(map.addSource).toHaveBeenCalledOnce();
	}
);

test('a message follows the language while it is shown', async () => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	server.mockRejectedValueOnce(new TypeError('no connection'));
	const { language } = open('en');
	await screen.findByRole('alert');

	language.choose('ru');
	await tick();

	expect(screen.getByRole('alert').textContent).toBe(texts.ru.failed);
	expect(screen.getByRole('button', { name: texts.ru.retry })).toBeTruthy();
});

test('stations that arrive before the globe are counted in the panel and wait for it', async () => {
	server.mockResolvedValueOnce(Response.json(network));
	open('en');
	expect(await screen.findByText('1 station')).toBeTruthy();
	expect(screen.queryByRole('status')).toBeNull();
	expect(screen.queryByText('Rest the mouse on a point, or tap it')).toBeNull();

	globe.onready(map, { turned: false });
	await tick();

	expect(map.addSource).toHaveBeenCalledOnce();
	expect(map.addLayer).toHaveBeenCalledOnce();
	expect(screen.getByText('1 station')).toBeTruthy();
	expect(screen.getByText('Point at a station, click to keep it')).toBeTruthy();
});

test('leaving gives up the loading', async () => {
	const { unmount } = open('en');
	await vi.waitFor(() => expect(server).toHaveBeenCalledOnce());

	unmount();

	expect(server.mock.calls[0]?.[1].signal.aborted).toBe(true);
});
