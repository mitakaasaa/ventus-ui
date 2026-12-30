import { expect, test } from 'vitest';
import { GAP, isOnTheWay, MARGIN, placeCard } from './place-card';

const card = { width: 336, height: 400 };
const pc = { width: 1920, height: 1020 };
const phone = { width: 360, height: 540 };

test('in the middle the card stands to the right of the point, centred on it', () => {
	expect(placeCard({ x: 900, y: 500 }, card, pc)).toEqual({ x: 900 + GAP, y: 300 });
});

test.each([
	['left edge', { x: 0, y: 500 }, { x: GAP, y: 300 }],
	['right edge', { x: 1920, y: 500 }, { x: 1920 - GAP - 336, y: 300 }],
	['top edge', { x: 900, y: 0 }, { x: 900 + GAP, y: MARGIN }],
	['bottom edge', { x: 900, y: 1020 }, { x: 900 + GAP, y: 1020 - MARGIN - 400 }],
	['right corner below', { x: 1920, y: 1020 }, { x: 1568, y: 612 }]
])('at the %s it moves to where there is room', (_, point, corner) => {
	expect(placeCard(point, card, pc)).toEqual(corner);
});

test('it changes to the left as soon as it does not fit on the right', () => {
	const last = pc.width - MARGIN - card.width - GAP;

	expect(placeCard({ x: last, y: 500 }, card, pc).x).toBe(last + GAP);
	expect(placeCard({ x: last + 1, y: 500 }, card, pc).x).toBe(last + 1 - GAP - card.width);
});

test('without room beside the point it stands below or above it, and stays inside', () => {
	expect(placeCard({ x: 180, y: 100 }, card, phone)).toEqual({ x: 12, y: 100 + GAP });
	expect(placeCard({ x: 180, y: 450 }, card, phone)).toEqual({ x: 12, y: 450 - GAP - 400 });
	expect(placeCard({ x: 5, y: 100 }, card, phone).x).toBe(MARGIN);
	expect(placeCard({ x: 355, y: 100 }, card, phone).x).toBe(360 - MARGIN - 336);
});

test('without room on any side it covers the point, but stays inside', () => {
	expect(placeCard({ x: 180, y: 260 }, card, phone)).toEqual({ x: 12, y: 540 - MARGIN - 400 });
	expect(placeCard({ x: 180, y: 280 }, card, phone)).toEqual({ x: 12, y: MARGIN });
});

test('of a card that is larger than the area the beginning stays inside', () => {
	const corner = placeCard(
		{ x: 100, y: 100 },
		{ width: 336, height: 400 },
		{ width: 200, height: 200 }
	);

	expect(corner).toEqual({ x: MARGIN, y: MARGIN });
});

const point = { x: 100, y: 200 };
const beside = { x: 116, y: 0, width: 336, height: 400 };

test.each([
	['straight on', { x: 108, y: 200 }, true],
	['towards the lower end of the card', { x: 104, y: 245 }, true],
	['past the lower end of the card', { x: 104, y: 255 }, false],
	['straight down', { x: 100, y: 230 }, false],
	['away from the card', { x: 95, y: 200 }, false],
	['at the point itself', point, false],
	['inside the card', { x: 200, y: 250 }, true],
	['behind the card', { x: 500, y: 200 }, false]
])('a place %s: on the way is %s', (_, place, expected) => {
	expect(isOnTheWay(place, point, beside)).toBe(expected);
});

test('the way leads to a card on each side', () => {
	const size = { width: 336, height: 400 };
	const [left, below, above] = [
		{ x: -252, y: 0, ...size },
		{ x: -68, y: 216, ...size },
		{ x: -68, y: -216, ...size }
	];

	expect(isOnTheWay({ x: 90, y: 200 }, point, left)).toBe(true);
	expect(isOnTheWay({ x: 110, y: 200 }, point, left)).toBe(false);
	expect(isOnTheWay({ x: 100, y: 210 }, point, below)).toBe(true);
	expect(isOnTheWay({ x: 100, y: 190 }, point, below)).toBe(false);
	expect(isOnTheWay({ x: 100, y: 190 }, point, above)).toBe(true);
	expect(isOnTheWay({ x: 100, y: 210 }, point, above)).toBe(false);
});
