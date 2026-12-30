<!--
	The one panel on the globe, at the top left: what the points mean and, below, the chosen station.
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
		onretry: () => void;
		onclose: () => void;
	}

	let { loading, stations, onretry, onclose }: Props = $props();

	const language = getLanguage();
	const t = $derived(stationTexts[language.current]);

	/** Shows another station from its beginning, also if the one before was scrolled. */
	function scrolledToTop(panel: HTMLElement): void {
		void stations;
		panel.scrollTop = 0;
	}
</script>

<!--
	The room below is for the message about the missing map and for the credit. The place of the scroll bar
	is always kept free, or the scale would change its width with the station.
-->
<div
	{@attach scrolledToTop}
	class="panel absolute top-0 left-0 max-h-1/2 w-88 max-w-full overflow-y-auto overscroll-contain bg-background/80 px-4 py-3 text-sm sm:max-h-[max(50%,calc(100%-9rem))]"
>
	{#if loading.kind === 'ready'}
		{const { stations: all, read_at, sources } = $derived(loading.network)}
		<Legend count={all.length} readAt={read_at} />
		{#if stations}
			<div class="relative mt-3 border-t border-line pt-3">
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
				<StationCard {stations} {sources} />
			</div>
		{:else}
			<p class="mt-3">{t.choose}</p>
		{/if}
	{:else if loading.kind === 'failed'}
		<p role="alert">{t.failed}</p>
		<button type="button" class="mt-3" onclick={onretry}>{t.retry}</button>
	{:else}
		<p role="status">{loading.kind === 'waiting' ? t.waiting : t.loading}</p>
	{/if}
</div>

<style>
	.panel {
		scrollbar-width: thin;
		scrollbar-color: var(--color-line-strong) transparent;
		scrollbar-gutter: stable;
	}
</style>
