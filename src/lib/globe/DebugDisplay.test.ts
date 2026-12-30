// @vitest-environment jsdom
// The display on a stand-in for the map. The real one is in tests/browser/idle.browser.ts.
import { render, screen } from '@testing-library/svelte';
import type { Map as GlobeMap } from 'maplibre-gl';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { Language, languageContext, type Lang } from '../i18n';
import DebugDisplay from './DebugDisplay.svelte';

beforeEach(() => vi.useFakeTimers({ now: 0 }));
afterEach(() => vi.useRealTimers());

function open(lang: Lang = 'en') {
	const listeners = new Map<string, () => void>();
	const map = {
		on(event: string, listener: () => void) {
			listeners.set(event, listener);
			return { unsubscribe: () => listeners.delete(event) };
		}
	} as unknown as GlobeMap;
	const language = new Language(lang);
	const view = render(DebugDisplay, { props: { map }, context: languageContext(language) });
	return { language, listeners, fire: (event: string) => listeners.get(event)?.(), ...view };
}

/** The text of the display without the spaces between its parts. */
const texts = () =>
	screen
		.getAllByRole('row')
		.map((row) => [...row.children].map((cell) => cell.textContent.trim()))
		.concat([[screen.getByText(/^(Frames drawn|Нарисовано)/).parentElement?.textContent ?? '']]);

function move(fire: (event: string) => void, frames: number, gap: number): void {
	fire('movestart');
	fire('render');
	for (let i = 1; i < frames; i++) {
		vi.advanceTimersByTime(gap);
		fire('render');
	}
	fire('moveend');
}

test('shows the last and all movements, in both languages', async () => {
	const { fire, language } = open('en');
	move(fire, 11, 100);
	vi.advanceTimersByTime(60_000);
	move(fire, 26, 20);
	vi.advanceTimersByTime(250);
	await tick();

	expect(texts()).toEqual([
		['', 'Last movement', 'All movements'],
		['Frames per second', '50.0', '23.3'],
		['Longest frame, ms', '20', '100'],
		['Duration, s', '0.5', '1.5'],
		['Frames drawn: 37']
	]);

	language.choose('ru');
	await tick();

	expect(texts()).toEqual([
		['', 'Последнее движение', 'Все движения'],
		['Кадров в секунду', '50,0', '23,3'],
		['Самый долгий кадр, мс', '20', '100'],
		['Длительность, с', '0,5', '1,5'],
		['Нарисовано кадров: 37']
	]);
	expect(screen.getByRole('button').textContent).toBe('Сбросить');
	expect(screen.getByRole('region').querySelector('h2')?.textContent).toBe('Скорость отрисовки');
});

test('changes its text at most four times a second, and has no timer while nothing is drawn', async () => {
	const { fire, container } = open();
	expect(vi.getTimerCount()).toBe(0);
	const changes: number[] = [];
	let before = container.textContent;
	async function noteChange(): Promise<void> {
		await tick();
		if (container.textContent !== before) changes.push(performance.now());
		before = container.textContent;
	}

	fire('movestart');
	for (let frame = 0; frame < 100; frame++) {
		fire('render');
		await noteChange();
		vi.advanceTimersByTime(10);
		await noteChange();
	}
	expect(changes).toEqual([0, 250, 500, 750, 1000]);

	fire('moveend');
	vi.advanceTimersByTime(250);
	await tick();
	expect(texts().at(-1)).toEqual(['Frames drawn: 100']);
	expect(vi.getTimerCount()).toBe(0);
});

test('the button sets all numbers to zero', async () => {
	const { fire } = open();
	move(fire, 11, 100);
	vi.advanceTimersByTime(1000);
	await tick();
	expect(texts().at(-1)).toEqual(['Frames drawn: 11']);

	screen.getByRole('button', { name: 'Reset' }).click();
	await tick();

	expect(texts().slice(1)).toEqual([
		['Frames per second', '–no value', '–no value'],
		['Longest frame, ms', '–no value', '–no value'],
		['Duration, s', '–no value', '0.0'],
		['Frames drawn: 0']
	]);
});

test('leaving ends the counting and the waiting change', () => {
	const { fire, listeners, unmount } = open();
	fire('render');
	fire('render');
	expect(vi.getTimerCount()).toBe(1);

	unmount();

	expect(vi.getTimerCount()).toBe(0);
	expect(listeners.size).toBe(0);
});
