// @vitest-environment jsdom
// The parts that do not need a drawn map, on a stand-in for it. The real one is tested in
// tests/browser/globe.browser.ts.
import { render, screen } from '@testing-library/svelte';
import type { MapOptions } from 'maplibre-gl';
import { tick } from 'svelte';
import { afterEach, beforeEach, expect, onTestFinished, test, vi, type MockInstance } from 'vitest';
import { Language, languageContext, type Lang } from '../i18n';
import { tokenNames } from '../theme';
import { startFlywheel } from './flywheel';
import Globe from './Globe.svelte';

/** Has room for every name. */
class FakeIndex {
	readonly projectedCamera = { width: 1280, height: 800, zoom: 1, center: { lat: 48 } };
	readonly screenRightBoundary = 1380;
	placeCollisionBox(box: readonly number[]) {
		return { box, placeable: true };
	}
}

class FakeMap {
	static readonly created: FakeMap[] = [];
	/** What the next map throws when it is created. */
	static failure: Error | undefined;

	readonly #listeners: [event: string, listener: () => void][] = [];
	readonly #canvas = document.createElement('canvas');
	readonly touchZoomRotate = { disableRotation: vi.fn() };
	readonly keyboard = { disableRotation: vi.fn() };
	readonly setLayoutProperty = vi.fn();
	readonly setPaintProperty = vi.fn();
	readonly _requestRenderFrame = vi.fn<(task: () => void) => number>(() => 7);
	readonly _cancelRenderFrame = vi.fn();
	readonly setFilter = vi.fn();
	readonly setStyle = vi.fn();
	readonly remove = vi.fn();
	readonly setPixelRatio = vi.fn();
	readonly style = {
		placement: { collisionIndex: new FakeIndex() },
		_updatePlacement: () => true
	};
	zoom = 1;

	constructor(readonly options: MapOptions) {
		if (FakeMap.failure) throw FakeMap.failure;
		FakeMap.created.push(this);
		this.#canvas.setAttribute('aria-label', options.locale?.['Map.Title'] ?? 'Map');
		(options.container as HTMLElement).append(this.#canvas);
	}

	on(event: string, listener: () => void) {
		this.#listeners.push([event, listener]);
		return { unsubscribe: () => this.off(event, listener) };
	}
	once(event: string, listener: () => void) {
		this.on(event, listener);
	}
	fire(event: string) {
		for (const [name, listener] of this.#listeners) if (name === event) listener();
	}
	off(event: string, listener: () => void) {
		const index = this.#listeners.findIndex(([name, one]) => name === event && one === listener);
		if (index >= 0) this.#listeners.splice(index, 1);
	}
	getCanvas() {
		return this.#canvas;
	}
	getCenter() {
		return { lng: 5, lat: 48 };
	}
	getZoom() {
		return this.zoom;
	}
	getMinZoom() {
		return 0;
	}
	getMaxZoom() {
		return 12;
	}
	getPixelRatio() {
		return this.options.pixelRatio;
	}
}

vi.mock('maplibre-gl', () => ({
	Map: FakeMap,
	setWorkerUrl: vi.fn(),
	addProtocol: vi.fn(),
	AJAXError: Error
}));
vi.mock('./flywheel', () => ({ startFlywheel: vi.fn(() => ({ stop: vi.fn() })) }));
vi.mock('$app/env/public', () => ({ PUBLIC_TILES_URL: 'https://tiles.test/planet' }));

let webGl: MockInstance<HTMLCanvasElement['getContext']>;

beforeEach(() => {
	// jsdom has no WebGL, and no sizes of elements.
	webGl = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
	webGl.mockReturnValue({ getExtension: () => null } as never);
	vi.stubGlobal(
		'ResizeObserver',
		class {
			observe() {}
			unobserve() {}
		}
	);
	vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn() }));
	for (const name of tokenNames) document.documentElement.style.setProperty(`--${name}`, name);
});
afterEach(() => {
	FakeMap.created.length = 0;
	vi.mocked(startFlywheel).mockClear();
	FakeMap.failure = undefined;
	delete window.__ventusTest;
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	document.documentElement.removeAttribute('style');
});

function open(lang: Lang = 'en') {
	const language = new Language(lang);
	const onready = vi.fn();
	const view = render(Globe, { props: { onready }, context: languageContext(language) });
	return { language, onready, ...view };
}

async function createdMap(): Promise<FakeMap> {
	return vi.waitUntil(() => FakeMap.created[0]);
}

test('says that it is loading until layers can be added, then hands over the map once', async () => {
	const { onready } = open();
	expect(screen.getByRole('status').textContent?.trim()).toBe('Loading the globe');

	const map = await createdMap();
	expect(onready).not.toHaveBeenCalled();
	map.fire('style.load');
	await tick();

	const flywheel: unknown = vi.mocked(startFlywheel).mock.results[0]?.value;
	expect(onready).toHaveBeenCalledExactlyOnceWith(map, flywheel);
	// The element stays: screen readers announce only what changes inside of one that they know.
	expect(screen.getByRole('status').textContent?.trim()).toBe('');
});

test('a change of the language reaches the names, the map and the buttons of the same map', async () => {
	const { language } = open('ru');
	const map = await createdMap();
	map.fire('style.load');
	await tick();
	expect(map.getCanvas().getAttribute('aria-label')).toMatch(/^Глобус\. Стрелки/);
	expect(screen.getAllByRole('button').map((one) => one.ariaLabel)).toEqual([
		'Приблизить',
		'Отдалить'
	]);
	map.setLayoutProperty.mockClear();

	language.choose('en');
	await tick();

	expect(map.getCanvas().getAttribute('aria-label')).toMatch(/^Globe\. The arrow keys/);
	expect(screen.getAllByRole('button').map((one) => one.ariaLabel)).toEqual([
		'Zoom in',
		'Zoom out'
	]);
	expect(map.setLayoutProperty.mock.calls.map(([layer, property]) => [layer, property])).toEqual([
		['places', 'text-field'],
		['continents', 'text-field'],
		['places', 'text-variable-anchor-offset']
	]);
	expect(JSON.stringify(map.setLayoutProperty.mock.calls)).not.toContain('name:ru');
	expect(FakeMap.created).toHaveLength(1);
	expect(map.setStyle).not.toHaveBeenCalled();
});

/** jsdom lays nothing out: every element gets this size. */
function sizeElements(width: number, height: number): void {
	vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(width);
	vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(height);
}

// In a window of 1280 x 800 the whole globe is visible up to about level 2.2 with 48° in the middle.
test('names of continents are hidden and shown only when the answer changes', async () => {
	sizeElements(1280, 800);
	open();
	const map = await createdMap();
	map.fire('move');
	expect(map.setLayoutProperty).not.toHaveBeenCalled();
	map.fire('style.load');
	await tick();
	map.setLayoutProperty.mockClear();
	const calls = () => map.setLayoutProperty.mock.calls.splice(0);

	// They are visible from the start, so there is nothing to change.
	map.zoom = 2;
	map.fire('move');
	expect(calls()).toEqual([]);

	map.zoom = 2.5;
	map.fire('move');
	map.fire('move');
	expect(calls()).toEqual([['continents', 'visibility', 'none']]);

	map.zoom = 2;
	map.fire('move');
	map.fire('move');
	expect(calls()).toEqual([['continents', 'visibility', 'visible']]);
});

test('names of continents are hidden at once if the globe is loaded from near', async () => {
	sizeElements(1280, 800);
	open();
	const map = await createdMap();
	map.zoom = 6;

	map.fire('style.load');

	expect(map.setLayoutProperty).toHaveBeenCalledWith('continents', 'visibility', 'none');
});

test('a new size of the map alone hides and shows the names of continents', async () => {
	sizeElements(1280, 800);
	open();
	const map = await createdMap();
	map.fire('style.load');
	await tick();
	map.setLayoutProperty.mockClear();

	sizeElements(400, 800);
	map.fire('resize');
	sizeElements(1280, 800);
	map.fire('resize');

	expect(map.setLayoutProperty.mock.calls).toEqual([
		['continents', 'visibility', 'none'],
		['continents', 'visibility', 'visible']
	]);
});

test.each([
	['usual', false],
	['reduced', true]
])('with %s motion names are shown and hidden at once', async (_motion, reduced) => {
	vi.stubGlobal('matchMedia', () => ({ matches: reduced, addEventListener: vi.fn() }));
	open();

	expect((await createdMap()).options.fadeDuration).toBe(0);
});

test('from the first frame on there is room only for names that lie whole on the globe', async () => {
	open();
	const map = await createdMap();
	map.fire('style.load');
	map.fire('render');

	const index = new FakeIndex();
	const { placeCollisionBox } = index as { placeCollisionBox: (...given: unknown[]) => object };
	const place = (left: number) =>
		placeCollisionBox.call(index, [left, 490, left + 50, 510], '', 1, { overscaledZ: 1 });
	// The middle of the map is at 740, and the edge of the globe 208 pixels beside it.
	expect(place(715)).toMatchObject({ placeable: true });
	expect(place(920)).toMatchObject({ placeable: false });
});

test('leaving removes the map, also before its style is loaded', async () => {
	const { unmount, onready } = open();
	const map = await createdMap();

	unmount();

	expect(map.remove).toHaveBeenCalledOnce();
	expect(onready).not.toHaveBeenCalled();
});

test.for(['', '?grab=direct', '?grab=heavy'])(
	'the address "%s" changes no movement',
	async (search) => {
		history.replaceState(null, '', `/globe${search}`);
		onTestFinished(() => history.replaceState(null, '', '/'));
		open();
		const map = await createdMap();

		expect(startFlywheel).toHaveBeenCalledExactlyOnceWith(map, {
			reducedMotion: expect.any(Function),
			onletgo: expect.any(Function)
		});
	}
);

test('leaving stops the flywheel before the map is gone', async () => {
	const { unmount } = open();
	const map = await createdMap();
	const flywheel = vi.mocked(startFlywheel).mock.results[0]?.value as { stop: MockInstance };

	unmount();

	expect(flywheel.stop).toHaveBeenCalledOnce();
	expect(flywheel.stop).toHaveBeenCalledBefore(map.remove);
});

test('a hand that turns the globe lets the names fade, until the page is left', async () => {
	// Missing in jsdom.
	Object.assign(document, { timeline: { currentTime: 100 } });
	onTestFinished(() => void Reflect.deleteProperty(document, 'timeline'));
	const flywheel = { held: true, turned: true, driven: false, restsIn: 0, stop: vi.fn() };
	vi.mocked(startFlywheel).mockReturnValueOnce(flywheel);
	const { unmount } = open();
	const map = await createdMap();
	map.fire('style.load');
	map.fire('move');
	expect(map.setPaintProperty.mock.calls).toEqual([
		['places', 'text-opacity', 1 - 16 / 300],
		['continents', 'text-opacity', 1 - 16 / 300]
	]);

	map._requestRenderFrame.mock.lastCall?.[0]();
	expect(map._requestRenderFrame).toHaveBeenCalledTimes(2);

	unmount();
	expect(map._cancelRenderFrame).toHaveBeenCalledExactlyOnceWith(7);
	expect(map._cancelRenderFrame).toHaveBeenCalledBefore(map.remove);
});

test('the flywheel tells the names when a hand lets go', async () => {
	Object.assign(document, { timeline: { currentTime: 100 } });
	onTestFinished(() => void Reflect.deleteProperty(document, 'timeline'));
	const flywheel = { held: true, turned: true, driven: false, restsIn: 0, stop: vi.fn() };
	vi.mocked(startFlywheel).mockReturnValueOnce(flywheel);
	open();
	const map = await createdMap();
	map.fire('style.load');
	map.fire('move');
	// Long enough for the names to be gone.
	Object.assign(document, { timeline: { currentTime: 1_000 } });
	map._requestRenderFrame.mock.lastCall?.[0]();
	expect(map.setPaintProperty).toHaveBeenLastCalledWith('continents', 'text-opacity', 0);
	expect(map._requestRenderFrame).toHaveBeenCalledOnce();

	Object.assign(flywheel, { held: false, turned: false });
	vi.mocked(startFlywheel).mock.lastCall?.[1].onletgo?.();

	expect(map._requestRenderFrame).toHaveBeenCalledTimes(2);
});

test('leaving while the library is loading creates no map', async () => {
	const { unmount } = open();
	unmount();

	await import('maplibre-gl');
	await import('maplibre-gl/dist/maplibre-gl.css');
	await new Promise((resolve) => setTimeout(resolve));

	expect(FakeMap.created).toEqual([]);
});

test.each([
	['en', 'The globe could not be loaded. Check the connection and reload the page.'],
	['ru', 'Не удалось загрузить глобус. Проверьте соединение и обновите страницу.']
] as const)('says so in the language %s if the map cannot be created', async (lang, text) => {
	const log = vi.spyOn(console, 'error').mockImplementation(() => {});
	FakeMap.failure = new Error('no graphics');

	open(lang);

	expect((await screen.findByRole('alert')).textContent?.trim()).toBe(text);
	expect(screen.queryByRole('status')).toBeNull();
	expect(log).toHaveBeenCalledWith(FakeMap.failure);
});

const NO_WEBGL = {
	en: 'This browser cannot draw the globe: it needs WebGL 2, which is missing or switched off. Update the browser, switch on hardware acceleration in its settings and reload the page.',
	ru: 'Этот браузер не может нарисовать глобус: нужен WebGL 2, а он отсутствует или выключен. Обновите браузер, включите в его настройках аппаратное ускорение и перезагрузите страницу.'
};

test('without WebGL2 it says what is missing, in the chosen language, and creates no map', async () => {
	webGl.mockReturnValue(null);
	const { language } = open('ru');
	const alert = await screen.findByRole('alert');
	expect(alert.textContent?.trim()).toBe(NO_WEBGL.ru);

	language.choose('en');
	await tick();

	expect(alert.textContent?.trim()).toBe(NO_WEBGL.en);
	expect(webGl).toHaveBeenCalledWith('webgl2');
	expect(FakeMap.created).toEqual([]);
});

test('says the same if only MapLibre gets no WebGL2', async () => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	FakeMap.failure = Object.assign(new Error('no context'), { name: 'GPUInitializationError' });

	open();

	expect((await screen.findByRole('alert')).textContent?.trim()).toBe(NO_WEBGL.en);
});

test('the map can be reached through the window only in browser tests', async () => {
	const usual = open();
	(await createdMap()).fire('style.load');
	expect(window).not.toHaveProperty('__ventusMap');
	usual.unmount();
	FakeMap.created.length = 0;

	window.__ventusTest = true;
	const tested = open();
	const map = await createdMap();
	expect(window).not.toHaveProperty('__ventusMap');
	map.fire('style.load');
	expect(window.__ventusMap).toBe(map);
	tested.unmount();
	expect(window).not.toHaveProperty('__ventusMap');
});

test('draws at most 1.5 pixels per CSS pixel, and follows the zoom of the browser', async () => {
	vi.stubGlobal('devicePixelRatio', 3);
	open();
	const map = await createdMap();
	map.fire('style.load');
	expect(map.options.pixelRatio).toBe(1.5);

	vi.stubGlobal('devicePixelRatio', 2);
	window.dispatchEvent(new Event('resize'));
	expect(map.setPixelRatio).not.toHaveBeenCalled();
	vi.stubGlobal('devicePixelRatio', 1);
	window.dispatchEvent(new Event('resize'));
	expect(map.setPixelRatio).toHaveBeenCalledExactlyOnceWith(1);
});

test.each([
	['', false],
	['?debug', true],
	['?other=debug', false]
])('with "%s" in the address the drawing speed is shown: %s', async (search, shown) => {
	history.replaceState(null, '', `/globe${search}`);
	onTestFinished(() => history.replaceState(null, '', '/'));
	open();
	const map = await createdMap();
	await tick();

	const display = screen.queryByRole('region', { name: 'Drawing speed' });
	expect(display !== null).toBe(shown);
	// Also the frames before the style is loaded.
	map.fire('render');
	await tick();
	if (shown) expect(display?.textContent).toMatch(/Frames drawn:\s*1/);
});
