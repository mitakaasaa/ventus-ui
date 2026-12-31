<!--
	A thin line around the globe, so that it ends visibly where black land meets the black page. It lies
	over the map, which must be the size of the positioned parent, and never asks for a frame.
-->
<script lang="ts">
	import type { Map as GlobeMap } from 'maplibre-gl';
	import { untrack } from 'svelte';
	import { edgeRadius, globeRadius } from './view';

	interface Props {
		map: Pick<GlobeMap, 'getCanvas' | 'getCenter' | 'getZoom' | 'on'>;
	}

	let { map }: Props = $props();

	/** In pixels. Half of it lies outside of the globe. */
	const LINE_WIDTH = 1.5;
	/**
	 * MapLibre draws the globe with straight sides, in places only this many all around it: see
	 * `granularitySettingsGlobe` in its `vertical_perspective_projection.ts`. Between two corners the
	 * drawn edge lies inside of the true one, by this part of the radius of the globe.
	 */
	const FLATTENED = 1 - Math.cos(Math.PI / 128);
	/** Nobody sees a smaller change, in pixels. Turning alone changes the radius by rounding errors. */
	const UNSEEN = 0.01;

	/** In pixels, from the top left corner of the map. */
	let edge = $state.raw({ x: 0, y: 0, radius: 0 });
	const inWindow = $derived(edge.radius - LINE_WIDTH < Math.hypot(edge.x, edge.y));

	function follow(): void {
		// The canvas and not its parent: when the window changes, it keeps its size until it is drawn anew.
		const { clientWidth, clientHeight } = map.getCanvas();
		const [x, y] = [clientWidth / 2, clientHeight / 2];
		const globe = globeRadius(map.getZoom(), map.getCenter().lat);
		// In the middle between the furthest and the nearest place of the drawn edge.
		const radius = edgeRadius(globe, clientHeight) - (globe * FLATTENED) / 2;
		if (x === edge.x && y === edge.y && Math.abs(radius - edge.radius) < UNSEEN) return;
		edge = { x, y, radius };
	}

	$effect(() => {
		// Or each change of the line would subscribe anew.
		untrack(follow);
		// This event comes within the frame, right after the map is drawn. Svelte changes the page before
		// the browser shows the frame.
		const subscription = map.on('render', follow);
		return () => subscription.unsubscribe();
	});
</script>

<svg aria-hidden="true" class="pointer-events-none absolute inset-0 size-full text-line-strong">
	{#if inWindow}
		<circle
			cx={edge.x}
			cy={edge.y}
			r={edge.radius}
			fill="none"
			stroke="currentColor"
			stroke-width={LINE_WIDTH}
		/>
	{/if}
</svg>
