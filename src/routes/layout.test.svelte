<!-- The root layout around a page that shows its language and the switch. -->
<script lang="ts">
	import type { Lang } from '../lib/i18n';
	import LanguageSwitch from '../lib/i18n/LanguageSwitch.svelte';
	import Layout from './+layout.svelte';

	let { lang }: { lang: Lang } = $props();
</script>

<Layout data={{ lang }} params={{}}>
	<LanguageSwitch />
</Layout>
