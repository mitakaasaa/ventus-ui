<script lang="ts">
	import { getLanguage } from './language.svelte';
	import { defineMessages, LANGS } from './messages';

	const NAMES = { en: 'English', ru: 'Русский' };
	const messages = defineMessages({ en: { label: 'Language' }, ru: { label: 'Язык' } });

	const language = getLanguage();
	const t = $derived(messages[language.current]);
</script>

<div role="group" aria-label={t.label} class="flex gap-3">
	{#each LANGS as lang (lang)}
		<button
			type="button"
			{lang}
			aria-pressed={lang === language.current}
			onclick={() => language.choose(lang)}
			class="cursor-pointer py-1 underline-offset-4 aria-pressed:underline"
		>
			{NAMES[lang]}
		</button>
	{/each}
</div>
