<!--
	The one panel on the globe, at the top left: what the points mean and, below, the chosen station.
	In a window narrower than 640 pixels these are two, at the top and at the bottom of the globe.
	While the stations load or fail, it says so. Its positioned parent must be as large as the map.
-->
<script lang="ts">
	import { getLanguage } from '../i18n';
	import type { NetworkState } from '../network/load.svelte';
	import type { Station } from '../network/types';
	import Legend from './Legend.svelte';
	import { stationTexts } from './messages';
	import StationCard from './StationCard.svelte';

	interface Props {
		/** How far the loading of the stations is. */
		loading: NetworkState;
		/** All stations at the chosen point. */
		stations: Station[] | undefined;
		/** How much stays free at the bottom of a narrow window, in pixels. */
		creditHeight: number;
		onretry: () => void;
		onclose: () => void;
	}

	let { loading, stations, creditHeight, onretry, onclose }: Props = $props();

	const language = getLanguage();
	const t = $derived(stationTexts[language.current]);

	/** Shows another station from its beginning, also if the one before was scrolled. */
	function scrolledToTop(scrolling: HTMLElement): void {
		void stations;
		scrolling.scrollTop = 0;
	}
</script>

<!--
	Only the style knows how wide the window is, so nothing is built anew when that changes. In a wide one
	`.panel` is the glass and scrolls. In a narrow one it is only the room for its two parts, which lets
	every touch between them through to the globe.

	The room below the wide one is for the message about the missing map and for the credit. The place of
	the scroll bar is always kept free, or the scale would change its width with the station.
-->
<div
	{@attach scrolledToTop}
	style:--credit={`${creditHeight}px`}
	class="panel absolute top-0 left-0 text-sm max-sm:pointer-events-none max-sm:bottom-0 max-sm:flex max-sm:w-full max-sm:flex-col max-sm:justify-between max-sm:gap-[min(6rem,18%)] max-sm:pb-[calc(var(--credit)+var(--spacing))] sm:max-h-[max(50%,calc(100%-9rem))] sm:w-88 sm:overflow-y-auto sm:overscroll-contain sm:glass"
>
	<div
		class="scale px-4 py-3 max-sm:pointer-events-auto max-sm:max-h-1/2 max-sm:shrink-0 max-sm:overflow-y-auto max-sm:overscroll-contain max-sm:glass"
	>
		{#if loading.kind === 'ready'}
			{const { stations: all, read_at } = $derived(loading.network)}
			<Legend count={all.length} readAt={read_at} />
			{#if !stations}
				<p class="mt-3">{t.choose}</p>
			{/if}
		{:else if loading.kind === 'failed'}
			<p role="alert">{t.failed}</p>
			<button type="button" class="mt-3" onclick={onretry}>{t.retry}</button>
		{:else}
			<p role="status">{loading.kind === 'waiting' ? t.waiting : t.loading}</p>
		{/if}
	</div>
	{#if loading.kind === 'ready' && stations}
		<div
			{@attach scrolledToTop}
			class="station px-4 pb-3 max-sm:pointer-events-auto max-sm:max-h-1/2 max-sm:min-h-0 max-sm:overflow-y-auto max-sm:overscroll-contain max-sm:glass"
		>
			<div class="relative pt-3 sm:border-t sm:border-line">
				<button
					type="button"
					aria-label={t.close}
					onclick={onclose}
					class="absolute top-3 right-0 grid size-8 place-content-center p-0"
				>
					<svg
						viewBox="0 0 16 16"
						aria-hidden="true"
						class="size-4"
						stroke="currentColor"
						stroke-width="1.5"
						stroke-linecap="round"
					>
						<path d="m4 4 8 8M12 4l-8 8" />
					</svg>
				</button>
				<StationCard {stations} sources={loading.network.sources} />
			</div>
		</div>
	{/if}
</div>

<style>
	.panel,
	.scale,
	.station {
		scrollbar-width: thin;
		scrollbar-color: var(--color-line-strong) transparent;
		scrollbar-gutter: stable;
	}
</style>
