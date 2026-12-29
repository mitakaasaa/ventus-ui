<script lang="ts">
	import { getLanguage } from '../lib/i18n';
	import { navigationTexts, sectionNames } from '../lib/navigation/messages';
	import { globePath } from '../lib/navigation/paths';
	import Horizon from '../lib/start/Horizon.svelte';
	import { startTexts } from '../lib/start/messages';

	const language = getLanguage();
	const t = $derived(startTexts[language.current]);
	const names = $derived(sectionNames[language.current]);
</script>

<svelte:head>
	<meta name="description" content={t.description} />
</svelte:head>

<div class="flex flex-col">
	<div class="mx-auto grid w-full max-w-300 gap-x-16 gap-y-10 p-page lg:grid-cols-2 lg:py-16">
		<div class="max-w-prose">
			<h1>{t.heading}</h1>
			<p class="mt-6 text-lg">{t.shows}</p>
			<p class="mt-4 text-text-muted">{t.origin}</p>
			<p class="mt-4">
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- another site -->
				<a href="https://github.com/mitakaasaa/ventus-meteo">{t.service}</a>
			</p>
		</div>
		<ul class="grid content-start gap-4">
			<li
				class="relative rounded-panel border border-line-strong bg-surface p-panel transition-[border-color,box-shadow] hover:border-accent hover:shadow-glow"
			>
				<h2>
					<!-- The link covers the whole panel. -->
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- globePath resolves it -->
					<a href={globePath()} class="after:absolute after:inset-0">{names.globe}</a>
				</h2>
				<p class="mt-2">{t.globe}</p>
			</li>
			<li class="rounded-panel border border-dashed border-line p-panel text-text-muted">
				<div class="flex flex-wrap items-baseline gap-x-3">
					<h2>{names.monitoring}</h2>
					<p>({navigationTexts[language.current].later})</p>
				</div>
				<p class="mt-2">{t.monitoring}</p>
			</li>
		</ul>
	</div>
	<Horizon />
</div>
