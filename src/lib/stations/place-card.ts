import type { ScreenPoint } from './pointing';

export interface Size {
	readonly width: number;
	readonly height: number;
}

/** Between a point and its card, in pixels. Leaves room for the mark. */
export const GAP = 16;
/** Between a card and the edge of the area, in pixels. */
export const MARGIN = 8;

/** Limits a coordinate so that the card stays inside. If it is too large, its start stays in sight. */
function inside(start: number, length: number, available: number): number {
	return Math.max(MARGIN, Math.min(start, available - MARGIN - length));
}

/**
 * The top left corner of the card for a point: to the right of it, else to the left, below or above,
 * wherever there is room. If there is none, the card covers the point, on the side with more room.
 */
export function placeCard(point: ScreenPoint, card: Size, area: Size): ScreenPoint {
	const right = point.x + GAP;
	const left = point.x - GAP - card.width;
	const below = point.y + GAP;
	const above = point.y - GAP - card.height;

	const centred = {
		x: inside(point.x - card.width / 2, card.width, area.width),
		y: inside(point.y - card.height / 2, card.height, area.height)
	};
	if (right + card.width <= area.width - MARGIN) return { x: right, y: centred.y };
	if (left >= MARGIN) return { x: left, y: centred.y };
	if (below + card.height <= area.height - MARGIN) return { x: centred.x, y: below };
	if (above >= MARGIN) return { x: centred.x, y: above };
	const y = point.y < area.height / 2 ? below : above;
	return { x: centred.x, y: inside(y, card.height, area.height) };
}

/** Whether a place lies between a point and its card: on a straight way from the point into it. */
export function isOnTheWay(
	place: ScreenPoint,
	point: ScreenPoint,
	card: ScreenPoint & Size
): boolean {
	// Where the way through this place crosses the lines along the edges of the card: 0 is the point,
	// 1 the place. A way along such a line divides by 0, and the infinite result is right.
	const x = [card.x, card.x + card.width].map((edge) => (edge - point.x) / (place.x - point.x));
	const y = [card.y, card.y + card.height].map((edge) => (edge - point.y) / (place.y - point.y));
	const enters = Math.max(Math.min(...x), Math.min(...y));
	const leaves = Math.min(Math.max(...x), Math.max(...y));
	return Math.max(enters, 1) < leaves;
}
