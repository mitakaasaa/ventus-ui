<script lang="ts">
	import type { Map as GlobeMap } from 'maplibre-gl';
	import { onMount } from 'svelte';
	import Globe from '../../lib/globe/Globe.svelte';
	import { getLanguage } from '../../lib/i18n';
	import { sectionNames } from '../../lib/navigation/messages';
	import { NetworkLoader } from '../../lib/network/load.svelte';
	import { StationChooser } from '../../lib/stations/choosing.svelte';
	import { addStations } from '../../lib/stations/layer';
	import StationMark from '../../lib/stations/StationMark.svelte';
	import StationPanel from '../../lib/stations/StationPanel.svelte';

	const language = getLanguage();

	const loader = new NetworkLoader();
	const network = $derived(loader.state.kind === 'ready' ? loader.state.network : undefined);
	let map = $state.raw<GlobeMap>();
	let chooser = $state.raw<StationChooser>();
	let creditHeight = $state(0);

	onMount(() => {
		loader.start();
		return () => loader.stop();
	});

	// Both come once, whichever is first.
	$effect(() => {
		if (!map || !network) return;
		addStations(map, network.stations);
		const created = new StationChooser(map, network.stations);
		chooser = created;
		return () => created.stop();
	});
</script>

<!-- The layout stretches this over the rest of the window. What the globe says is beside the panel. -->
<div class="relative sm:[--covered-left:calc(var(--spacing-panel-gap)+var(--spacing-panel-width))]">
	<h1 class="sr-only">{sectionNames[language.current].globe}</h1>
	<Globe onready={(created) => (map = created)} bind:creditHeight />

	{#if map && chooser?.chosen}
		<StationMark {map} place={chooser.chosen} isFixed={chooser.isFixed} />
	{/if}
	<StationPanel
		loading={loader.state}
		stations={chooser?.chosen?.stations}
		isFixed={chooser?.isFixed ?? false}
		canChoose={map !== undefined}
		{creditHeight}
		onretry={() => loader.start()}
		onclose={() => chooser?.close()}
	/>
</div>
