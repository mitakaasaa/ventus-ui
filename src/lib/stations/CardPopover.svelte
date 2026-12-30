<!--
	Opens the card of the station under the mouse or the finger, and marks its point.
	Its positioned parent must be as large as the map.
-->
<script lang="ts">
	import type { Map as GlobeMap } from 'maplibre-gl';
	import type { Network } from '../network/types';
	import { isOnTheWay, placeCard } from './place-card';
	import { StationFinder, type PointedPlace, type ScreenPoint } from './pointing';
	import StationCard from './StationCard.svelte';

	interface Props {
		/** The map that shows the stations of `network`. */
		map: GlobeMap;
		network: Network;
	}

	/** How far from its middle a point can be hit, in pixels. */
	const REACH = { mouse: 10, finger: 22 };
	/** How long the mouse rests on another station on the way to the card until that one counts. */
	const REST_MS = 50;

	let { map, network }: Props = $props();

	const finder = $derived(new StationFinder(map, network.stations));
	let open = $state.raw<PointedPlace>();
	let card = $state.raw<HTMLElement>();

	/** Where the mouse is on the globe, until the station there has been searched. */
	let mouse: ScreenPoint | undefined;
	let frame = 0;
	let rest: ReturnType<typeof setTimeout> | undefined;
	/** What Escape has closed. It stays closed until the mouse has been somewhere else. */
	let dismissed: PointedPlace['stations'] | undefined;
	/** Whether the finger that was put down last has not turned the globe. */
	let tapping = false;

	function show(place: PointedPlace | undefined): void {
		clearTimeout(rest);
		open = place;
	}

	function onMap({ clientX, clientY }: MouseEvent): ScreenPoint {
		const { left, top } = map.getContainer().getBoundingClientRect();
		return { x: clientX - left, y: clientY - top };
	}

	function search(place: ScreenPoint): void {
		const found = finder.nearest(place, REACH.mouse);
		if (dismissed && found?.stations === dismissed) return;
		dismissed = undefined;
		if (found?.stations === open?.stations) return;
		if (open && card && isOnTheWay(place, open, boxOf(card))) {
			if (found) rest = setTimeout(() => show(found), REST_MS);
		} else {
			show(found);
		}
	}

	function searchInNextFrame(): void {
		frame ||= requestAnimationFrame(() => {
			frame = 0;
			// The end of the movement asks again.
			if (!mouse || map.isMoving()) return;
			search(mouse);
			mouse = undefined;
		});
	}

	function mouseMoved(event: PointerEvent): void {
		if (event.pointerType !== 'mouse') return;
		clearTimeout(rest);
		// With a button held it turns the globe.
		mouse = event.buttons === 0 ? onMap(event) : undefined;
		searchInNextFrame();
	}

	/** From one element to another, or out of the window. */
	function mouseWent({ pointerType, relatedTarget }: PointerEvent): void {
		if (pointerType !== 'mouse') return;
		mouse = undefined;
		clearTimeout(rest);
		const to = relatedTarget instanceof Node ? relatedTarget : null;
		if (!card?.contains(to) && !map.getCanvasContainer().contains(to)) show(undefined);
	}

	function clicked(event: MouseEvent): void {
		if (!tapping || !(event.target instanceof Node) || card?.contains(event.target)) return;
		const onGlobe = map.getCanvasContainer().contains(event.target);
		show(onGlobe ? finder.nearest(onMap(event), REACH.finger) : undefined);
	}

	function closeByKey(event: KeyboardEvent): void {
		if (event.key !== 'Escape' || !open) return;
		dismissed = open.stations;
		show(undefined);
	}

	$effect(() => {
		const globe = map.getCanvasContainer();
		// Read here, it is ready before the first search.
		const current = finder;
		globe.addEventListener('pointermove', mouseMoved);
		const move = map.on('move', () => {
			tapping = false;
			current.moved();
			show(undefined);
		});
		const moveEnd = map.on('moveend', searchInNextFrame);
		return () => {
			globe.removeEventListener('pointermove', mouseMoved);
			move.unsubscribe();
			moveEnd.unsubscribe();
			cancelAnimationFrame(frame);
			clearTimeout(rest);
		};
	});

	function boxOf({ offsetLeft, offsetTop, offsetWidth, offsetHeight }: HTMLElement) {
		return { x: offsetLeft, y: offsetTop, width: offsetWidth, height: offsetHeight };
	}

	/** Puts the card beside its point before it is painted, and again when its size changes. */
	function placed(point: PointedPlace) {
		return (element: HTMLElement) => {
			const observer = new ResizeObserver(() => {
				const { clientWidth: width, clientHeight: height } = map.getContainer();
				const corner = placeCard(point, boxOf(element), { width, height });
				element.style.left = `${corner.x}px`;
				element.style.top = `${corner.y}px`;
			});
			observer.observe(element);
			return () => observer.disconnect();
		};
	}
</script>

<svelte:window
	onpointerdown={({ pointerType, isPrimary }) => (tapping = pointerType !== 'mouse' && isPrimary)}
	onpointerout={mouseWent}
	onclick={clicked}
	onkeydown={closeByKey}
/>

{#key open}
	{#if open}
		<!-- Cut off at the edge of the globe, or the page could be scrolled to the rest of the mark. -->
		<div class="pointer-events-none absolute inset-0 overflow-hidden">
			<svg
				viewBox="-14 -14 28 28"
				aria-hidden="true"
				class="absolute size-7 -translate-1/2 rounded-full shadow-glow"
				fill="none"
				stroke-linecap="round"
				style:left={`${open.x}px`}
				style:top={`${open.y}px`}
			>
				<!-- Dark below, so that it can be seen on points of every colour. -->
				{#each [['stroke-background', 4.5], ['stroke-accent', 1.5]] as const as [colour, width] (colour)}
					<path
						d="M0-8.5a8.5 8.5 0 0 1 0 17a8.5 8.5 0 0 1 0-17M0-13v4.5M0 13V8.5M-13 0h4.5M13 0H8.5"
						class={colour}
						stroke-width={width}
					/>
				{/each}
			</svg>
		</div>
		<!-- On a phone it leaves a part of the globe free, so that there is a place to tap elsewhere. -->
		<div
			bind:this={card}
			{@attach placed(open)}
			class="card absolute top-0 left-0 max-h-[calc(100%-1rem)] w-84 max-w-[calc(100%-1rem)] overflow-y-auto rounded-panel max-sm:max-h-[calc(100%-5rem)]"
		>
			<StationCard stations={open.stations} sources={network.sources} />
		</div>
	{/if}
{/key}

<style>
	.card {
		scrollbar-width: thin;
		scrollbar-color: var(--color-line-strong) transparent;
	}
</style>
