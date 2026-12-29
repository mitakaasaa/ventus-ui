<!-- A globe with borders and names. It fills its parent, which must be positioned and have a height. -->
<script lang="ts">
	import type { Map as GlobeMap } from 'maplibre-gl';
	import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
	import { onMount } from 'svelte';
	import { prefersReducedMotion } from 'svelte/motion';
	import { PUBLIC_TILES_URL } from '$app/env/public';
	import { getLanguage } from '../i18n';
	import { fontFaces, readToken } from '../theme';
	import { globeTexts } from './messages';
	import { globeStyle, setLabelLanguage } from './style';
	import { FIRST_CENTER, firstZoom, lowestZoom } from './view';

	interface Props {
		/** Called once, when sources and layers can be added. Does not wait for the tiles. */
		onready?: (map: GlobeMap) => void;
	}

	let { onready }: Props = $props();

	const language = getLanguage();
	const t = $derived(globeTexts[language.current]);

	let container: HTMLElement;
	/** Set as soon as the style is loaded. */
	let map = $state.raw<GlobeMap>();
	let failed = $state(false);
	let canZoomIn = $state(true);
	let canZoomOut = $state(true);

	async function loadMapLibre() {
		const [maplibre] = await Promise.all([
			import('maplibre-gl'),
			import('maplibre-gl/dist/maplibre-gl.css')
		]);
		// After the build the library does not find its worker by itself.
		maplibre.setWorkerUrl(workerUrl);
		return maplibre;
	}

	/** A ratio of 2 means four times the pixels: too many for weak graphics, and hardly to be seen. */
	const pixelRatio = () => Math.min(devicePixelRatio, 1.5);

	function createMap({ Map }: Awaited<ReturnType<typeof loadMapLibre>>): GlobeMap {
		const created = new Map({
			container,
			style: globeStyle({
				colours: {
					land: readToken('color-background'),
					sea: readToken('color-surface-raised'),
					coast: readToken('color-line-strong'),
					border: readToken('color-accent-second'),
					continent: readToken('color-accent-second'),
					country: readToken('color-text'),
					city: readToken('color-text-muted')
				},
				fonts: fontFaces,
				lang: language.current,
				tilesUrl: PUBLIC_TILES_URL
			}),
			locale: { 'Map.Title': t.map },
			center: FIRST_CENTER,
			zoom: firstZoom(container.clientWidth, container.clientHeight),
			minZoom: 0,
			maxZoom: 12,
			pixelRatio: pixelRatio(),
			// The credit and the buttons are below, in the look and language of the site.
			attributionControl: false,
			// North stays at the top and the globe is not tilted, so nobody has to set it right again.
			maxPitch: 0,
			dragRotate: false,
			touchPitch: false,
			boxZoom: false,
			// Tiles that expire would be loaded and drawn again while nobody does anything.
			refreshExpiredTiles: false,
			fadeDuration: prefersReducedMotion.current ? 0 : 300
		});
		created.touchZoomRotate.disableRotation();
		created.keyboard.disableRotation();
		return created;
	}

	function noteZoomLimits(moved: GlobeMap): void {
		const zoom = moved.getZoom();
		// The levels are results of calculations: a tiny difference is none.
		canZoomIn = moved.getMaxZoom() - zoom > 0.001;
		canZoomOut = zoom - lowestZoom(moved.getMinZoom(), moved.getCenter().lat) > 0.001;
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

		async function start(): Promise<void> {
			const maplibre = await loadMapLibre();
			if (gone) return;
			const globe = (created = createMap(maplibre));
			globe.on('move', () => noteZoomLimits(globe));
			globe.once('style.load', () => {
				map = globe;
				if (window.__ventusTest) window.__ventusMap = globe;
				onready?.(globe);
			});
		}

		start().catch((error: unknown) => {
			if (gone) return;
			console.error(error);
			failed = true;
		});
		return () => {
			gone = true;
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

	{#if failed}
		<p role="alert" class="absolute inset-0 grid place-content-center p-page text-center">
			{t.failed}
		</p>
	{:else if !map}
		<p role="status" class="absolute inset-0 grid place-content-center text-text-muted">
			{t.loading}
		</p>
	{/if}

	<div class="pointer-events-none absolute inset-x-0.5 bottom-0.5 flex flex-col items-end gap-3">
		{#if map}
			<div class="pointer-events-auto mr-4 grid gap-2">
				{@render zoomButton(t.zoomIn, 'M3 8h10M8 3v10', canZoomIn, () => map?.zoomIn())}
				{@render zoomButton(t.zoomOut, 'M3 8h10', canZoomOut, () => map?.zoomOut())}
			</div>
		{/if}
		<p class="pointer-events-auto bg-background/80 px-3 py-1 text-right text-sm text-text-muted">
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
