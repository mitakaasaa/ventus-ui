<script lang="ts">
	import { resolve } from '$app/paths';
	import { getLanguage } from '../i18n';
	import LanguageSwitch from '../i18n/LanguageSwitch.svelte';
	import { navigationTexts, PROJECT_NAME, sectionNames } from './messages';
	import { globePath } from './paths';

	interface Props {
		/** The path of the open page, to mark its section. */
		pathname: string;
	}

	let { pathname }: Props = $props();

	const language = getLanguage();
	const t = $derived(navigationTexts[language.current]);
	const names = $derived(sectionNames[language.current]);
	const current = (path: string) => (pathname === path ? 'page' : undefined);
</script>

<!-- On a narrow window the sections get a line of their own below the name and the switch. -->
<header
	class="flex flex-wrap items-center justify-between gap-x-4 border-b border-line px-page sm:justify-start sm:gap-x-8"
>
	<a
		href={resolve('/')}
		aria-current={current('/')}
		class="py-3 font-display text-lg text-text no-underline hover:text-accent"
	>
		{PROJECT_NAME}
	</a>
	<nav aria-label={t.sections} class="order-last w-full sm:order-none sm:w-auto">
		<ul class="flex gap-x-6">
			<li>
				<!-- eslint-disable svelte/no-navigation-without-resolve -- globePath resolves it -->
				<a
					href={globePath()}
					aria-current={current('/globe')}
					class="-mb-px block border-b-2 border-transparent py-3 text-text no-underline hover:text-accent aria-[current=page]:border-accent aria-[current=page]:text-accent"
				>
					{names.globe}
				</a>
				<!-- eslint-enable svelte/no-navigation-without-resolve -->
			</li>
			<li class="py-3 text-text-muted">
				{names.monitoring} <span class="text-sm">({t.later})</span>
			</li>
		</ul>
	</nav>
	<div class="py-3 sm:ml-auto"><LanguageSwitch /></div>
</header>
