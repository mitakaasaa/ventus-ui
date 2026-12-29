import { expect, test } from 'vitest';
import { graticule, RADIUS } from './horizon';

test('the lines lie on the visible half of the Earth and meet at the pole', () => {
	const points = [...graticule().matchAll(/[ML](-?\d+) (-?\d+)/g)].map(
		([, x, y]) => [Number(x), Number(y)] as const
	);
	const distances = points.map(([x, y]) => Math.hypot(x, y));
	const pole = -Math.round(RADIUS * Math.cos((38 * Math.PI) / 180));

	expect(points.length).toBeGreaterThan(0);
	// One more for the rounding.
	expect(Math.max(...distances)).toBeLessThanOrEqual(RADIUS + 1);
	expect(points.filter(([x, y]) => x === 0 && y === pole)).toHaveLength(24);
});
