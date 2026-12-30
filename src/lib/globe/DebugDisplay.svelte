<!--
	How smoothly the globe is drawn, for `?debug` in the address. Between the frames of the map it
	does nothing, or it would disturb what it measures.
-->
<script lang="ts">
	import type { Map as GlobeMap } from 'maplibre-gl';
	import { formatNumber, getLanguage } from '../i18n';
	import { debugTexts } from './debug-messages';
	import { FrameStats, type MovementStats } from './frame-stats';

	interface Props {
		map: GlobeMap;
	}

	let { map }: Props = $props();

	/** The least time between two changes of the text, in milliseconds. */
	const PAUSE = 250;

	const id = $props.id();
	const language = getLanguage();
	const t = $derived(debugTexts[language.current]);

	const stats = new FrameStats();
	let shown = $state.raw(stats.read());
	let shownAt = -Infinity;
	let timer: ReturnType<typeof setTimeout> | undefined;

	function show(): void {
		timer = undefined;
		shownAt = performance.now();
		shown = stats.read();
	}

	/** Shows the numbers now, or as soon as the pause is over. */
	function showSoon(now: number): void {
		if (timer !== undefined) return;
		const wait = shownAt + PAUSE - now;
		if (wait > 0) timer = setTimeout(show, wait);
		else show();
	}

	function note(event: 'frame' | 'moveStart' | 'moveEnd' | 'reset'): void {
		const now = performance.now();
		stats[event](now);
		showSoon(now);
	}

	$effect(() => {
		const subscriptions = [
			map.on('movestart', () => note('moveStart')),
			map.on('render', () => note('frame')),
			map.on('moveend', () => note('moveEnd'))
		];
		return () => {
			for (const subscription of subscriptions) subscription.unsubscribe();
			clearTimeout(timer);
		};
	});

	const rows = $derived([
		{ name: t.perSecond, decimals: 1, value: (of: MovementStats) => of.perSecond },
		{ name: t.longest, decimals: 0, value: (of: MovementStats) => of.longest },
		{ name: t.duration, decimals: 1, value: (of: MovementStats) => of.duration / 1000 }
	]);
</script>

<section
	aria-labelledby={id}
	class="w-76 max-w-full bg-background/80 px-3 py-2 text-sm leading-tight tabular-nums"
>
	<h2 {id} class="sr-only">{t.title}</h2>
	<table class="w-full table-fixed">
		<thead>
			<tr class="align-bottom text-text-muted">
				<td class="w-2/5"></td>
				<th scope="col" class="pl-2 text-right font-normal">{t.last}</th>
				<th scope="col" class="pl-2 text-right font-normal">{t.total}</th>
			</tr>
		</thead>
		<tbody>
			{#each rows as { name, decimals, value } (name)}
				<tr class="align-bottom">
					<th scope="row" class="pt-1 text-left font-normal text-text-muted">{name}</th>
					{@render cell(shown.last && value(shown.last), decimals)}
					{@render cell(value(shown.total), decimals)}
				</tr>
			{/each}
		</tbody>
	</table>
	<div class="mt-2 flex items-center justify-between gap-2">
		<p>
			<span class="text-text-muted">{t.frames}</span>
			{formatNumber(language.current, shown.frames, 0)}
		</p>
		<button type="button" onclick={() => note('reset')}>{t.reset}</button>
	</div>
</section>

{#snippet cell(value: number | undefined, decimals: number)}
	<td class="pt-1 text-right">
		{#if value === undefined}
			<span aria-hidden="true">–</span><span class="sr-only">{t.none}</span>
		{:else}
			{formatNumber(language.current, value, decimals)}
		{/if}
	</td>
{/snippet}
