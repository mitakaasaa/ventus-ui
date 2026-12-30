<script lang="ts">
	import '../app.css';
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import { Language, setLanguage } from '../lib/i18n';
	import Header from '../lib/navigation/Header.svelte';
	import { navigationTexts } from '../lib/navigation/messages';
	import { pageTitle } from '../lib/navigation/title';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	// Only the start value comes from the server; afterwards the visitor changes it here.
	const language = new Language(untrack(() => data.lang));
	setLanguage(language);
</script>

<svelte:head>
	<title>{pageTitle(language.current, page.url.pathname, page.error ? page.status : 200)}</title>
</svelte:head>

<a
	href="#content"
	class="sr-only bg-surface-raised focus:not-sr-only focus:absolute focus:top-1 focus:left-1 focus:z-10 focus:px-4 focus:py-2"
>
	{navigationTexts[language.current].skip}
</a>
<!-- A page is stretched over the rest of the window and has one element at its top level. -->
<div class="grid min-h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr]">
	<Header pathname={page.url.pathname} />
	<main id="content" tabindex="-1" class="grid grid-cols-[minmax(0,1fr)] -outline-offset-2">
		{@render children()}
	</main>
</div>
