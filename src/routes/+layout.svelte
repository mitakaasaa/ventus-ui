<script lang="ts">
	import '../app.css';
	import { untrack } from 'svelte';
	import { Language, setLanguage } from '../lib/i18n';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	// Only the start value comes from the server; afterwards the visitor changes it here.
	setLanguage(new Language(untrack(() => data.lang)));
</script>

{@render children()}
