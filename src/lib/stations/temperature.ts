import type { ExpressionSpecification } from 'maplibre-gl';

/** The ends of the scale in °C. Whatever lies beyond has the colour of the end. */
export const COLDEST = -60;
export const WARMEST = 40;

/**
 * Temperatures in °C with their colours. Between two of them the colour changes evenly.
 *
 * Every degree is lighter than the one below it, also for people who see fewer colours, so the
 * order can always be read. Around 0 °C the colour changes fastest, from blue to pink.
 */
const TEMPERATURE_COLOURS = [
	[COLDEST, '#3a4cff'],
	[-20, '#4a68ff'],
	[-5, '#6a84ff'],
	[5, '#ec92d2'],
	[15, '#ffaa80'],
	[25, '#ffd052'],
	[WARMEST, '#fffcb4']
] as const;

/** A station without a temperature. The scale has no grey. */
export const NO_TEMPERATURE_COLOUR = '#6b757e';

/** Where a temperature is on the scale, in percent from its cold end. */
export function placeOnScale(temperature: number): number {
	return ((temperature - COLDEST) / (WARMEST - COLDEST)) * 100;
}

/** The scale as a CSS image, cold on the left. */
export const TEMPERATURE_GRADIENT = `linear-gradient(to right, ${TEMPERATURE_COLOURS.map(
	([temperature, colour]) => `${colour} ${placeOnScale(temperature)}%`
).join(', ')})`;

/** The colour of a point on the map, by its property `temperature`. */
export const temperatureColour: ExpressionSpecification = [
	'case',
	['has', 'temperature'],
	['interpolate', ['linear'], ['get', 'temperature'], ...TEMPERATURE_COLOURS.flat()],
	NO_TEMPERATURE_COLOUR
];
