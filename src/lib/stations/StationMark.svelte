<!--
	The ring around the chosen station. It moves with the globe and is hidden while its point is behind it.
	A fixed station is held by four lines and glows.
	Its positioned parent must be as large as the map.
-->
<script lang="ts">
	import type { Map as GlobeMap } from 'maplibre-gl';
	import { onScreen, type GlobePoint } from './pointing';

	interface Props {
		map: GlobeMap;
		place: GlobePoint;
		isFixed: boolean;
	}

	let { map, place, isFixed }: Props = $props();

	/** Moves the ring right after the map is drawn, so that the browser shows both together. */
	function following(place: GlobePoint) {
		return (ring: SVGSVGElement) => {
			const follow = () => {
				const point = onScreen(map, place);
				ring.style.visibility = point ? 'visible' : 'hidden';
				if (point) ring.style.transform = `translate(${point.x}px, ${point.y}px)`;
			};
			follow();
			const drawn = map.on('render', follow);
			return () => drawn.unsubscribe();
		};
	}
</script>

<!-- Cut off at the edge of the globe, or the page could be scrolled to the rest of the ring. -->
<div class="pointer-events-none absolute inset-0 overflow-hidden">
	<svg
		{@attach following(place)}
		viewBox="-14 -14 28 28"
		aria-hidden="true"
		class={['mark absolute -top-3.5 -left-3.5 size-7 rounded-full', { 'shadow-glow': isFixed }]}
		fill="none"
		stroke-linecap="round"
	>
		<!-- Dark below, so that it can be seen on points of every colour. -->
		{#each [['stroke-background', 4.5], ['stroke-accent', 1.5]] as const as [colour, width] (colour)}
			<path
				d={`M0-8.5a8.5 8.5 0 0 1 0 17a8.5 8.5 0 0 1 0-17${isFixed ? 'M0-13v4.5M0 13V8.5M-13 0h4.5M13 0H8.5' : ''}`}
				class={colour}
				stroke-width={width}
			/>
		{/each}
	</svg>
</div>
