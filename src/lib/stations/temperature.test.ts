import { createExpression, type Color } from '@maplibre/maplibre-gl-style-spec';
import { describe, expect, test } from 'vitest';
import {
	COLDEST,
	NO_TEMPERATURE_COLOUR,
	placeOnScale,
	TEMPERATURE_GRADIENT,
	temperatureColour,
	WARMEST
} from './temperature';

type Channels = readonly [r: number, g: number, b: number];

const expression = createExpression(temperatureColour, 'circle-color', {
	type: 'color',
	'property-type': 'data-driven',
	transition: true,
	overridable: false
});
if (expression.result === 'error') throw new Error(String(expression.value));
const { value: colourExpression } = expression;

/** The colour that the map gives a point, each channel from 0 to 1. */
function onMap(properties: { temperature?: number }): Channels {
	const { r, g, b } = colourExpression.evaluate(
		{ zoom: 2 },
		{ type: 'Point', properties }
	) as Color;
	return [r, g, b];
}

const parse = (hex: string): Channels => {
	const channel = (at: number) => parseInt(hex.slice(at, at + 2), 16) / 255;
	return [channel(1), channel(3), channel(5)];
};

// How the light of a screen reaches people who lack one kind of cone, on linear channels:
// Machado, Oliveira and Fernandes, 2009, for full strength.
const VISION: Record<string, readonly [Channels, Channels, Channels]> = {
	'all colours': [
		[1, 0, 0],
		[0, 1, 0],
		[0, 0, 1]
	],
	'no red cones': [
		[0.152286, 1.052583, -0.204868],
		[0.114503, 0.786281, 0.099216],
		[-0.003882, -0.048116, 1.051998]
	],
	'no green cones': [
		[0.367322, 0.860646, -0.227968],
		[0.280085, 0.672501, 0.047413],
		[-0.01182, 0.04294, 0.968881]
	],
	'no blue cones': [
		[1.255528, -0.076749, -0.178779],
		[-0.078411, 0.930809, 0.147602],
		[0.004733, 0.691367, 0.3039]
	]
};

const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const dot = (row: Channels, [r, g, b]: Channels) => row[0] * r + row[1] * g + row[2] * b;

/** Lightness and two axes of colour in Oklab, where equal distances look about equally different. */
function seen(colour: Channels, vision: string): Channels {
	const cones = VISION[vision];
	if (!cones) throw new Error(vision);
	const light: Channels = [linear(colour[0]), linear(colour[1]), linear(colour[2])];
	const seenLight = cones.map((row) => Math.min(1, Math.max(0, dot(row, light))));
	const [r = 0, g = 0, b = 0] = seenLight;
	const l = Math.cbrt(dot([0.4122214708, 0.5363325363, 0.0514459929], [r, g, b]));
	const m = Math.cbrt(dot([0.2119034982, 0.6806995451, 0.1073969566], [r, g, b]));
	const s = Math.cbrt(dot([0.0883024619, 0.2817188376, 0.6299787005], [r, g, b]));
	return [
		dot([0.2104542553, 0.793617785, -0.0040720468], [l, m, s]),
		dot([1.9779984951, -2.428592205, 0.4505937099], [l, m, s]),
		dot([0.0259040371, 0.7827717662, -0.808675766], [l, m, s])
	];
}

function difference(one: Channels, other: Channels, vision: string): number {
	const [a, b] = [seen(one, vision), seen(other, vision)];
	return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/** As WCAG 2 defines it. */
function contrastOnBlack(colour: Channels): number {
	const light: Channels = [linear(colour[0]), linear(colour[1]), linear(colour[2])];
	return (dot([0.2126, 0.7152, 0.0722], light) + 0.05) / 0.05;
}

const degrees = Array.from({ length: WARMEST - COLDEST + 1 }, (_, step) => COLDEST + step);
const grey = parse(NO_TEMPERATURE_COLOUR);

test('a station without a temperature is grey', () => {
	expect(onMap({})).toEqual(grey);
	expect(Math.max(...grey) - Math.min(...grey)).toBeLessThan(0.1);
});

test('0 °C is a colour of the scale, between those of its neighbours, not grey', () => {
	const [red, green, blue] = onMap({ temperature: 0 });

	expect(Math.max(red, green, blue) - Math.min(red, green, blue)).toBeGreaterThan(0.2);
	expect(red).toBeGreaterThan(onMap({ temperature: -1 })[0]);
	expect(red).toBeLessThan(onMap({ temperature: 1 })[0]);
});

test('beyond the ends of the scale the last colour stays', () => {
	expect(onMap({ temperature: -89.2 })).toEqual(onMap({ temperature: COLDEST }));
	expect(onMap({ temperature: 56.7 })).toEqual(onMap({ temperature: WARMEST }));
});

test('the legend shows the colours of the map at the same temperatures', () => {
	const stops = [...TEMPERATURE_GRADIENT.matchAll(/(#[0-9a-f]{6}) ([\d.]+)%/g)].map(
		([, colour = '', place]) => ({ colour: parse(colour), place: Number(place) })
	);

	expect(stops[0]?.place).toBe(0);
	expect(stops.at(-1)?.place).toBe(100);
	for (const temperature of degrees) {
		const place = placeOnScale(temperature);
		const next = stops.findIndex((stop) => stop.place >= place);
		const [from, to] = [stops[Math.max(0, next - 1)], stops[next]];
		if (!from || !to) throw new Error(`the legend has no colour for ${temperature}`);
		const part = from === to ? 0 : (place - from.place) / (to.place - from.place);
		const inLegend = from.colour.map((c, i) => c + ((to.colour[i] ?? NaN) - c) * part);
		onMap({ temperature }).forEach((channel, i) => expect(channel).toBeCloseTo(inLegend[i] ?? NaN));
	}
});

test('every colour can be seen on black', () => {
	// WCAG asks for 3:1 for graphics.
	for (const temperature of degrees) {
		expect(contrastOnBlack(onMap({ temperature }))).toBeGreaterThan(3);
	}
	expect(contrastOnBlack(grey)).toBeGreaterThan(3);
});

describe.each(Object.keys(VISION))('for eyes with %s', (vision) => {
	test('each degree is lighter than the one below', () => {
		const lightness = degrees.map((temperature) => seen(onMap({ temperature }), vision)[0]);

		expect(lightness).toEqual(lightness.toSorted((a, b) => a - b));
		expect(new Set(lightness).size).toBe(degrees.length);
	});

	// A difference of about 0.02 can just be noticed between two areas beside each other.
	test('-5 and +5 °C differ clearly, and no temperature looks like none', () => {
		expect(
			difference(onMap({ temperature: -5 }), onMap({ temperature: 5 }), vision)
		).toBeGreaterThan(0.1);
		for (const temperature of degrees) {
			expect(difference(onMap({ temperature }), grey, vision)).toBeGreaterThan(0.08);
		}
	});
});
