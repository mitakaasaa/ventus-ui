<script lang="ts">
	import { formatAge, formatDateTime, getLanguage } from '../i18n';
	import type { Attribution, Station, StationStatus } from '../network/types';
	import { cardTexts, metricNames, statusTexts } from './card-messages';
	import { formatMeasurement, measurementsOf } from './measurements';

	interface Props {
		stations: Station[];
		sources: Record<string, Attribution>;
	}

	// Strokes on a field of 16 × 16. The shape tells the status without its colour.
	const SIGNS: Record<StationStatus, { path: string; colour: string }> = {
		ok: { path: 'M3 8.5 6.5 12 13 4.5', colour: 'text-accent' },
		partial: { path: 'M3 13V7M8 13V3M13 13v-.5', colour: 'text-alert' },
		suspect: { path: 'M8 2.5 14.5 13.5h-13zM8 6.5V9M8 11.4v.1', colour: 'text-alert' },
		silent: { path: 'M2 8h4M10 8h4', colour: 'text-alert' },
		source_down: { path: 'm4 4 8 8M12 4l-8 8', colour: 'text-alert' },
		unknown: {
			path: 'M5.5 6a2.5 2.5 0 1 1 3.8 2.1C8.5 8.6 8 9.1 8 10M8 12.9v.1',
			colour: 'text-text-muted'
		}
	};

	let { stations, sources }: Props = $props();

	const language = getLanguage();
	const t = $derived(cardTexts[language.current]);

	// The ages belong to the moment when these stations were opened, there is no timer.
	const now = $derived.by(() => {
		void stations;
		return new Date();
	});

	// Different sources can ask for the same credit, so the texts are compared, not the sources.
	const credits = $derived.by(() => {
		const byText: Record<string, Attribution> = {};
		for (const { source } of stations) {
			const credit = sources[source];
			if (credit) {
				byText[JSON.stringify([credit.notice, credit.license_url, credit.changes])] = credit;
			}
		}
		return Object.entries(byText);
	});
</script>

<div class="wrap-anywhere">
	<ul class="grid gap-4">
		{#each stations as station, index (station.station)}
			{const sign = $derived(SIGNS[station.status])}
			{const measurements = $derived(measurementsOf(station))}
			<li class="grid gap-2 not-first:border-t not-first:border-line not-first:pt-4">
				<!-- Beside the first name is the button that closes the card. -->
				<div class={index === 0 ? 'pr-10' : undefined}>
					<h3>{station.name}</h3>
					<p class="text-text-muted select-all">{station.station}</p>
				</div>
				<p class="flex gap-2">
					<svg
						viewBox="0 0 16 16"
						aria-hidden="true"
						class={['mt-0.5 size-4 shrink-0', sign.colour]}
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
					>
						<path d={sign.path} />
					</svg>
					{statusTexts[language.current][station.status]}
				</p>
				{#if measurements.length > 0}
					<dl class="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-x-3 gap-y-2">
						{#each measurements as { metric, value } (metric)}
							<div class="flex flex-col justify-between">
								<dt class="text-text-muted">{metricNames[language.current][metric]}</dt>
								<dd class="font-medium whitespace-nowrap tabular-nums">
									{formatMeasurement(language.current, metric, value)}
								</dd>
							</div>
						{/each}
					</dl>
					{#if station.observed_at}
						{const observed = $derived(new Date(station.observed_at))}
						<p>
							{t.measured(formatAge(language.current, observed, now))}
							<time datetime={station.observed_at} class="block text-text-muted">
								{formatDateTime(language.current, observed)}
							</time>
						</p>
					{/if}
				{:else if station.last_observed_at}
					{const last = $derived(new Date(station.last_observed_at))}
					<p>
						{t.lastData(formatAge(language.current, last, now))}
						<time datetime={station.last_observed_at} class="block text-text-muted">
							{formatDateTime(language.current, last)}
						</time>
					</p>
				{:else}
					<p>{t.noData}</p>
				{/if}
				<p class="text-text-muted">
					{t.source(sources[station.source]?.provider ?? station.source)}
				</p>
			</li>
		{/each}
	</ul>
	{#if credits.length > 0}
		<ul class="mt-4 grid gap-2 border-t border-line pt-4 text-text-muted">
			{#each credits as [key, credit] (key)}
				<li>
					<p>
						{credit.notice}
						{#if credit.license_url}
							<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- another site -->
							<a href={credit.license_url} target="_blank" rel="noopener noreferrer">
								{credit.license ?? t.license}
							</a>
						{/if}
					</p>
					{#if credit.changes}
						<p>{t.changes(credit.changes)}</p>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</div>
