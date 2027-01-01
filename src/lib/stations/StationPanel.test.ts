// @vitest-environment jsdom
// Its place and size are tested in tests/browser/station-panel.browser.ts, and what it says while the
// stations load in src/routes/globe/page.test.ts.
import { render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { expect, test, vi } from 'vitest';
import { Language, languageContext, type Lang } from '../i18n';
import type { Station } from '../network/types';
import StationPanel from './StationPanel.svelte';

const kastrup: Station = {
	...{ station: 'dmi-1', name: 'Kastrup', source: 'dmi', status: 'ok' },
	...{ lon: 5, lat: -5 }
};
const roskilde: Station = { ...kastrup, station: 'dmi-2', name: 'Roskilde' };
const loading = {
	kind: 'ready',
	network: {
		read_at: '2026-12-29T12:00:00.000Z',
		sources: { dmi: { provider: 'DMI', notice: 'Credit to DMI' } },
		stations: [kastrup, roskilde]
	}
} as const;

const texts = {
	en: {
		choose: 'Point at a station, click to keep it',
		chooseNarrow: 'Click or tap a point to see its station',
		close: 'Close the station'
	},
	ru: {
		choose: 'Наведите на точку, нажмите – закрепится',
		chooseNarrow: 'Нажмите на точку, чтобы увидеть станцию',
		close: 'Закрыть станцию'
	}
} as const;

function open(lang: Lang, stations?: Station[], isFixed = false) {
	const language = new Language(lang);
	const props = {
		...{ loading, stations, isFixed, canChoose: true, creditHeight: 28 },
		...{ onretry: vi.fn(), onclose: vi.fn() }
	};
	const view = render(StationPanel, {
		props: { ...props, loading: { ...loading, network: { ...loading.network } } as never },
		context: languageContext(language)
	});
	const panel = view.container.querySelector('.panel');
	if (!panel) throw new Error('no panel');
	return { language, panel, onclose: props.onclose, ...view };
}

const names = () => screen.queryAllByRole('heading', { level: 3 }).map((name) => name.textContent);

test.each(['en', 'ru'] as const)(
	'in %s it says how to choose a station, below the scale, as long as none is chosen',
	async (lang) => {
		const { panel, rerender } = open(lang);
		expect(screen.getByRole('img')).toBeTruthy();
		expect(screen.getByText(texts[lang].choose)).toBeTruthy();
		expect(screen.getByText(texts[lang].chooseNarrow)).toBeTruthy();
		expect(screen.queryByRole('button')).toBeNull();

		await rerender({ stations: [kastrup, roskilde] });

		expect(names()).toEqual(['Kastrup', 'Roskilde']);
		expect(panel.contains(screen.getByRole('img'))).toBe(true);
		expect(panel.contains(screen.getByText('Credit to DMI'))).toBe(true);
		expect(screen.queryByText(texts[lang].choose)).toBeNull();
		expect(screen.queryByText(texts[lang].chooseNarrow)).toBeNull();

		await rerender({ stations: undefined });

		expect(names()).toEqual([]);
		expect(screen.getByText(texts[lang].choose)).toBeTruthy();
	}
);

test('without a globe it shows the scale, but does not say how to choose a station', async () => {
	const { rerender } = open('en');

	await rerender({ canChoose: false });

	expect(screen.getByRole('img')).toBeTruthy();
	expect(screen.queryByText(texts.en.choose)).toBeNull();
});

test('only a fixed station has the button to close it', async () => {
	const { rerender } = open('en', [kastrup]);
	expect(names()).toEqual(['Kastrup']);
	expect(screen.queryByRole('button')).toBeNull();

	await rerender({ isFixed: true });

	expect(names()).toEqual(['Kastrup']);
	expect(screen.getByRole('button', { name: texts.en.close })).toBeTruthy();
});

test('the button closes the station, and its name follows the language', async () => {
	const { language, onclose } = open('en', [kastrup], true);
	expect(screen.getByRole('button', { name: texts.en.close })).toBeTruthy();

	language.choose('ru');
	await tick();
	screen.getByRole('button', { name: texts.ru.close }).click();

	expect(onclose).toHaveBeenCalledOnce();
});

test('the hint follows the language', async () => {
	const { language } = open('en');

	language.choose('ru');
	await tick();

	expect(screen.getByText(texts.ru.choose)).toBeTruthy();
	expect(screen.queryByText(texts.en.choose)).toBeNull();
});

test('another station is shown from its beginning, the same one stays where it was', async () => {
	const { panel, language, rerender } = open('en', [kastrup]);
	panel.scrollTop = 80;

	language.choose('ru');
	await tick();
	expect(panel.scrollTop).toBe(80);

	await rerender({ stations: [roskilde] });
	expect(panel.scrollTop).toBe(0);
});
