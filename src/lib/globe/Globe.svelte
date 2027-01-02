<!--
	A globe with borders and names. It fills its parent, which must be positioned and have a height. If the
	page covers the left side of it, `--covered-left` says how wide: messages, buttons and the credit then
	stay beside that.
-->
<script lang="ts">
	import type { Map as GlobeMap } from 'maplibre-gl';
	import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
	import { onMount } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import { PUBLIC_TILES_URL } from '$app/env/public';
	import { asset } from '$app/paths';
	import { getLanguage } from '../i18n';
	import { fontFaces, readToken } from '../theme';
	import { addCorrections, requestTile } from './corrected-tiles';
	import { drawPlacesExactly } from './exact-places';
	import { startFlywheel, type Flywheel } from './flywheel';
	import GlobeEdge from './GlobeEdge.svelte';
	import { globeTexts } from './messages';
	import { NameFade } from './name-fade';
	import {
		globeStyle,
		hideOutlines,
		setLabelLanguage,
		showContinents,
		showOutlines,
		type GlobeColours
	} from './style';
	import { watchTiles } from './tiles';
	import { FIRST_CENTER, firstZoom, isWholeGlobeVisible, lowestZoom, MAX_ZOOM, TILT } from './view';
	import { hasWebGl2, isWebGlError } from './webgl';
	import { drawOnlyWholeNames } from './whole-names';

	type DebugDisplay = typeof import('./DebugDisplay.svelte').default;

	interface Props {
		/** Called once, when sources and layers can be added. Does not wait for the tiles. */
		onready?: (map: GlobeMap, flywheel: Flywheel) => void;
		/** To be read: how high the credit of the map is, in pixels. It is at the bottom and stays visible. */
		creditHeight?: number;
	}

	let { onready, creditHeight = $bindable(0) }: Props = $props();

	const language = getLanguage();
	const t = $derived(globeTexts[language.current]);

	let container: HTMLElement;
	/** Set as soon as the style is loaded. */
	let map = $state.raw<GlobeMap>();
	let failure = $state<'noWebGl' | 'failed'>();
	/** Whether the outlines stand in for the detailed map. */
	let tilesMissing = $state(false);
	let canZoomIn = $state(true);
	let canZoomOut = $state(true);
	/** Only with `?debug` in the address. */
	let debug = $state.raw<{ Display: DebugDisplay; map: GlobeMap }>();

	async function loadMapLibre() {
		const [maplibre] = await Promise.all([
			import('maplibre-gl'),
			import('maplibre-gl/dist/maplibre-gl.css')
		]);
		// After the build the library does not find its worker by itself.
		maplibre.setWorkerUrl(workerUrl);
		addCorrections(maplibre);
		return maplibre;
	}

	/** Without the display the globe still works, so it is only reported if that cannot be loaded. */
	async function loadDebugDisplay(): Promise<DebugDisplay | undefined> {
		if (!new URLSearchParams(location.search).has('debug')) return undefined;
		try {
			return (await import('./DebugDisplay.svelte')).default;
		} catch (error) {
			console.error(error);
			return undefined;
		}
	}

	/** A ratio of 2 means four times the pixels: too many for weak graphics, and hardly to be seen. */
	const pixelRatio = () => Math.min(devicePixelRatio, 1.5);

	const readColours = (): GlobeColours => ({
		land: readToken('color-background'),
		sea: readToken('color-surface-raised'),
		coast: readToken('color-line-strong'),
		border: readToken('color-accent-second'),
		continent: readToken('color-accent-second'),
		country: readToken('color-text'),
		city: readToken('color-text-muted')
	});

	function createMap(
		{ Map }: Awaited<ReturnType<typeof loadMapLibre>>,
		colours: GlobeColours
	): GlobeMap {
		const created = new Map({
			container,
			style: globeStyle({
				colours,
				fonts: fontFaces,
				lang: language.current,
				tilesUrl: PUBLIC_TILES_URL
			}),
			transformRequest: requestTile,
			locale: { 'Map.Title': t.map },
			center: FIRST_CENTER,
			zoom: firstZoom(container.clientWidth, container.clientHeight),
			minZoom: 0,
			maxZoom: MAX_ZOOM,
			pixelRatio: pixelRatio(),
			// The credit and the buttons are below, in the look and language of the site.
			attributionControl: false,
			// North stays at the top and the globe upright, so nobody has to set it right again.
			minPitch: TILT,
			maxPitch: TILT,
			dragRotate: false,
			touchPitch: false,
			boxZoom: false,
			// Tiles that expire would be loaded and drawn again while nobody does anything.
			refreshExpiredTiles: false,
			// Places all names anew in every frame and shows or hides them at once. Otherwise a name that goes
			// behind the globe is seen through it for up to 0.6 seconds.
			fadeDuration: 0
		});
		created.touchZoomRotate.disableRotation();
		created.keyboard.disableRotation();
		// The globe follows the mouse until the button is released, also over what lies on the map, such
		// as the card of a station. MapLibre does not notice a release there: the globe would stay
		// caught until the mouse moves again.
		const canvas = created.getCanvas();
		canvas.addEventListener('pointerdown', ({ pointerId }) => canvas.setPointerCapture(pointerId));
		return created;
	}

	function noteZoomLimits(moved: GlobeMap): void {
		const zoom = moved.getZoom();
		// The levels are results of calculations: a tiny difference is none.
		canZoomIn = moved.getMaxZoom() - zoom > 0.001;
		canZoomOut = zoom - lowestZoom(moved.getMinZoom(), moved.getCenter().lat) > 0.001;
	}

	/** Shows the names of continents only while the whole globe is in the window. */
	function followContinents(globe: GlobeMap): void {
		// As the style has it at first.
		let shown = true;
		const follow = () => {
			const { clientWidth, clientHeight } = container;
			const { lat } = globe.getCenter();
			const visible = isWholeGlobeVisible(clientWidth, clientHeight, globe.getZoom(), lat);
			// Every change of the style draws a frame.
			if (visible === shown) return;
			shown = visible;
			showContinents(globe, visible);
		};
		follow();
		globe.on('move', follow);
		// While the globe is moving, a new size of the window comes without a `move` of its own.
		globe.on('resize', follow);
	}

	/** MapLibre lets the wheel glide also for people who do not want motion. For them this jumps. */
	function jumpByWheel(event: WheelEvent): void {
		if (!map || !prefersReducedMotion.current) return;
		event.preventDefault();
		event.stopPropagation();
		const pixels = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 40 : event.deltaY;
		const { left, top } = container.getBoundingClientRect();
		map.easeTo({
			zoom: map.getZoom() - pixels / 450,
			around: map.unproject([event.clientX - left, event.clientY - top]),
			animate: false
		});
	}

	onMount(() => {
		let gone = false;
		let created: GlobeMap | undefined;
		let stopWatching: (() => void) | undefined;
		let flywheel: Flywheel | undefined;
		let names: NameFade | undefined;

		async function start(): Promise<void> {
			if (!hasWebGl2()) {
				failure = 'noWebGl';
				return;
			}
			const [maplibre, Display] = await Promise.all([loadMapLibre(), loadDebugDisplay()]);
			if (gone) return;
			const colours = readColours();
			const globe = (created = createMap(maplibre, colours));
			const reducedMotion = () => prefersReducedMotion.current;
			const turning = startFlywheel(globe, { reducedMotion, onletgo: () => names?.letGo() });
			flywheel = turning;
			// Before the first frame, so that all of them are counted.
			if (Display) debug = { Display, map: globe };
			globe.on('move', () => noteZoomLimits(globe));
			// MapLibre itself writes errors to the console only as long as nobody listens to them.
			globe.on('error', ({ error }) => console.error(error));
			globe.once('style.load', () => {
				drawPlacesExactly(globe);
				// What this changes exists from the first frame on, which comes before any tile with a name.
				globe.once('render', () => drawOnlyWholeNames(globe));
				followContinents(globe);
				names = new NameFade(globe, turning, { reducedMotion });
				map = globe;
				if (window.__ventusTest) window.__ventusMap = globe;
				stopWatching = watchTiles(
					globe,
					PUBLIC_TILES_URL,
					(missing) => {
						tilesMissing = missing;
						if (missing) showOutlines(globe, colours, asset('globe/outlines.json'));
						else hideOutlines(globe, colours);
					},
					window.__ventusTest ? window.__ventusTileWaits : undefined
				);
				onready?.(globe, turning);
			});
		}

		start().catch((error: unknown) => {
			if (gone) return;
			console.error(error);
			failure = isWebGlError(error) ? 'noWebGl' : 'failed';
		});
		return () => {
			gone = true;
			stopWatching?.();
			names?.stop();
			flywheel?.stop();
			created?.remove();
			delete window.__ventusMap;
		};
	});

	$effect(() => {
		if (!map) return;
		setLabelLanguage(map, language.current);
		map.getCanvas().setAttribute('aria-label', t.map);
	});
</script>

<!-- The pixel ratio changes with the zoom of the browser and on another screen. -->
<svelte:window
	onresize={() => {
		if (map && map.getPixelRatio() !== pixelRatio()) map.setPixelRatio(pixelRatio());
	}}
/>

<div class="globe absolute inset-0 overflow-hidden">
	<div bind:this={container} class="size-full" onwheelcapture={jumpByWheel}></div>
	{#if map}
		<GlobeEdge {map} />
	{/if}

	{#if failure}
		<!-- In a narrow window near the bottom, because the page uses the top. -->
		<p
			role="alert"
			class="absolute inset-0 left-[var(--covered-left,0px)] grid place-content-center p-page text-center max-sm:content-end max-sm:pb-24"
		>
			<span class="max-w-prose">{t[failure]}</span>
		</p>
	{/if}

	<div
		class="pointer-events-none absolute inset-0.5 left-[calc(var(--covered-left,0px)+var(--spacing)*0.5)] flex flex-col justify-end"
	>
		{#if debug}
			<!-- Above the buttons, because the page and the message use the other places. -->
			<div class="pointer-events-auto mb-2 max-w-full self-end">
				<debug.Display map={debug.map} />
			</div>
		{/if}
		<div class="flex items-end justify-between">
			{#if !failure}
				<!-- Always there, because screen readers only announce what changes inside of it. -->
				<div role="status">
					{#if !map}
						<p class="absolute inset-0 grid place-content-center text-text-muted">{t.loading}</p>
					{:else if tilesMissing}
						<!-- At the top right, or below the globe if the window is narrow: there the page uses the top. -->
						<p
							class="max-w-72 bg-background/80 px-3 text-sm leading-tight sm:absolute sm:top-4.5 sm:right-4.5"
						>
							{t.noTiles}
						</p>
					{/if}
				</div>
			{/if}
			{#if map}
				<div class="pointer-events-auto mr-4 mb-3 grid shrink-0 gap-2">
					{@render zoomButton(t.zoomIn, 'M3 8h10M8 3v10', canZoomIn, () => map?.zoomIn())}
					{@render zoomButton(t.zoomOut, 'M3 8h10', canZoomOut, () => map?.zoomOut())}
				</div>
			{/if}
		</div>
		<p
			bind:offsetHeight={creditHeight}
			class="pointer-events-auto self-end bg-background/80 px-3 py-1 text-right text-sm text-text-muted"
		>
			{t.mapFrom}
			<a href="https://openfreemap.org" target="_blank" rel="noopener" class="text-inherit">
				OpenFreeMap
			</a>,
			<a href="https://www.openmaptiles.org/" target="_blank" rel="noopener" class="text-inherit">
				©&nbsp;OpenMapTiles
			</a>, {t.dataFrom}
			<a
				href="https://www.openstreetmap.org/copyright"
				target="_blank"
				rel="noopener"
				class="text-inherit"
			>
				{t.contributors}
			</a>
		</p>
	</div>
</div>

{#snippet zoomButton(label: string, path: string, enabled: boolean, zoom: () => void)}
	<button
		type="button"
		aria-label={label}
		disabled={!enabled}
		onclick={zoom}
		class="grid size-11 place-content-center p-0"
	>
		<svg
			viewBox="0 0 16 16"
			aria-hidden="true"
			class="size-5"
			stroke="currentColor"
			stroke-width="1.5"
			stroke-linecap="round"
		>
			<path d={path} />
		</svg>
	</button>
{/snippet}

<style>
	/* The canvas reaches the edge, so the outline has to lie inside. */
	.globe :global(canvas:focus-visible) {
		outline-offset: -2px;
	}
</style>
