<script lang="ts">
	import type { Map as GlobeMap } from 'maplibre-gl';
	import { onMount } from 'svelte';
	import Globe from '../../lib/globe/Globe.svelte';
	import { getLanguage } from '../../lib/i18n';
	import { sectionNames } from '../../lib/navigation/messages';
	import { NetworkLoader } from '../../lib/network/load.svelte';
	import CardPopover from '../../lib/stations/CardPopover.svelte';
	import { addStations } from '../../lib/stations/layer';
	import Legend from '../../lib/stations/Legend.svelte';
	import { stationTexts } from '../../lib/stations/messages';

	const language = getLanguage();
	const t = $derived(stationTexts[language.current]);

	const loader = new NetworkLoader();
	const network = $derived(loader.state.kind === 'ready' ? loader.state.network : undefined);
	let map = $state.raw<GlobeMap>();

	onMount(() => {
		loader.start();
		return () => loader.stop();
	});

	// Both come once, whichever is first.
	$effect(() => {
		if (map && network) addStations(map, network.stations);
	});
</script>

<!-- The layout stretches this over the rest of the window. -->
<div class="relative">
	<h1 class="sr-only">{sectionNames[language.current].globe}</h1>
	<Globe onready={(created) => (map = created)} />

	{#if !network || map}
		<div class="absolute top-0 left-0 max-w-full bg-background/80 px-4 py-3 text-sm">
			{#if network}
				<Legend count={network.stations.length} readAt={network.read_at} />
			{:else if loader.state.kind === 'failed'}
				<p role="alert">{t.failed}</p>
				<button type="button" class="mt-3" onclick={() => loader.start()}>{t.retry}</button>
			{:else}
				<p role="status">{loader.state.kind === 'waiting' ? t.waiting : t.loading}</p>
			{/if}
		</div>
	{/if}

	{#if map && network}
		<CardPopover {map} {network} />
	{/if}
</div>
