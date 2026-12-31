<!-- What the points on the globe mean. Only for the browser: it shows a time. -->
<script lang="ts">
	import { formatDateTime, formatNumber, getLanguage } from '../i18n';
	import { metricNames } from './card-messages';
	import { formatMeasurement } from './measurements';
	import { stationTexts } from './messages';
	import {
		COLDEST,
		NO_TEMPERATURE_COLOUR,
		placeOnScale,
		TEMPERATURE_GRADIENT,
		WARMEST
	} from './temperature';

	interface Props {
		/** Number of stations on the globe. */
		count: number;
		/** When the data was read (UTC, ISO 8601). */
		readAt: string;
	}

	const MARKS = [COLDEST, -40, -20, 0, 20, WARMEST];

	let { count, readAt }: Props = $props();

	const id = $props.id();
	const language = getLanguage();
	const t = $derived(stationTexts[language.current]);
	const withUnit = (value: number) => formatMeasurement(language.current, 'temperature', value);
</script>

<section aria-labelledby={id} class="text-sm">
	<div class="flex flex-wrap justify-between gap-x-4">
		<h2 {id} class="font-sans text-sm">
			{metricNames[language.current].temperature}, °C
		</h2>
		<p class="flex items-center gap-2 text-text-muted">
			<!-- Outlined like the scale below: on the glass some of the colours could hardly be seen. -->
			<span
				class="size-2 rounded-full outline outline-text-muted"
				style:background-color={NO_TEMPERATURE_COLOUR}
			></span>
			{t.noTemperature}
		</p>
	</div>
	<!-- The numbers stand centred below their places, so the first and the last need room beside. -->
	<div role="img" aria-label={t.scale(withUnit(COLDEST), withUnit(WARMEST))} class="mt-2 px-3">
		<div
			class="h-2 rounded-control outline outline-text-muted"
			style:background-image={TEMPERATURE_GRADIENT}
		></div>
		<div class="relative h-6 text-text-muted tabular-nums">
			{#each MARKS as mark (mark)}
				<span
					class="absolute flex -translate-x-1/2 flex-col items-center before:h-1 before:w-px before:bg-line-strong"
					style:left={`${placeOnScale(mark)}%`}
				>
					{formatNumber(language.current, mark, 0)}
				</span>
			{/each}
		</div>
	</div>
	<p class="mt-2">{t.count(count)}</p>
	<p class="text-text-muted">
		{t.read}
		<time datetime={readAt}>{formatDateTime(language.current, new Date(readAt))}</time>
	</p>
</section>
