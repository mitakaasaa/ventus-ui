<!-- The edge of the Earth at the bottom of the window. Decoration: nothing on it is data. -->
<script lang="ts">
	import { graticule, RADIUS } from './horizon';

	const lines = graticule();
</script>

<!-- The picture is out of the flow, so that it takes what is left of the window and never more. -->
<div class="relative min-h-40 grow overflow-hidden" aria-hidden="true">
	<svg
		viewBox="-1000 -1030 2000 500"
		preserveAspectRatio="xMidYMin slice"
		fill="none"
		class="absolute inset-0 size-full"
	>
		<path d={lines} class="stroke-line" vector-effect="non-scaling-stroke" />
		<circle
			r={RADIUS}
			class="stroke-accent [filter:drop-shadow(var(--shadow-glow))]"
			stroke-width="1.5"
			vector-effect="non-scaling-stroke"
		/>
	</svg>
</div>
