<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { getLanguage } from '../lib/i18n';
	import { errorTexts } from '../lib/navigation/messages';

	const language = getLanguage();
	const t = $derived(errorTexts[language.current]);
	const notFound = $derived(page.status === 404);
</script>

<div class="mx-auto w-full max-w-300 p-page lg:py-16">
	<h1>{notFound ? t.notFound : t.failed}</h1>
	<p class="mt-6 max-w-prose text-lg">{notFound ? t.notFoundHelp : t.failedHelp}</p>
	<p class="mt-2 text-text-muted">{t.code(page.status)}</p>
	<div class="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
		{#if !notFound}
			<button type="button" onclick={() => location.reload()}>{t.retry}</button>
		{/if}
		<a href={resolve('/')}>{t.start}</a>
	</div>
</div>
