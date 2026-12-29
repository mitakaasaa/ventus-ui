<script lang="ts">
	import Globe from '../../lib/globe/Globe.svelte';
	import { getLanguage } from '../../lib/i18n';
	import { sectionNames } from '../../lib/navigation/messages';

	const language = getLanguage();
</script>

<!-- The layout stretches this over the rest of the window. -->
<div class="relative">
	<h1 class="sr-only">{sectionNames[language.current].globe}</h1>
	<Globe />
</div>
