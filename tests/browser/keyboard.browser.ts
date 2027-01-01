// How the globe turns by the arrow keys, in every frame that the browser draws. The physics alone is
// tested in src/lib/globe/flywheel.test.ts, reduced motion in globe.browser.ts.
import type { Page } from 'puppeteer-core';
import { expect } from 'vitest';
import { globeRadius } from '../../src/lib/globe/view.ts';
import { jump, openGlobe, type Place } from './globe.ts';
import {
	atRest,
	gesture,
	pass,
	record,
	steadyClock,
	steps,
	type Frame,
	type Gesture,
	type Step
} from './hand.ts';
import { FIRST_START, startFirefox, test, type Site } from './site.ts';

test.beforeAll(startFirefox, FIRST_START);

/** A turn takes seconds, and most tests need several. */
const slow = { timeout: 120_000 };
const START: Place = [5, 20];

type Arrow = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';
/** What a finger does to a key, and how many milliseconds after the beginning. */
type Stroke = readonly [ms: number, does: 'press' | 'repeat' | 'release', key: Arrow];

/** Opens the globe with a clock that goes by the frames, and with the focus on the map. */
async function open(site: Site): Promise<Page> {
	const page = await openGlobe(site);
	await steadyClock(page);
	await page.focus('canvas');
	return page;
}

/** Presses and releases keys at exact times. Returns when it did that, by the clock of the page. */
function strike(page: Page, strokes: readonly Stroke[]): Promise<number[]> {
	return page.evaluate(async (strokes) => {
		const start = performance.now();
		const times: number[] = [];
		for (const [ms, does, key] of strokes) {
			const left = start + ms - performance.now();
			if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
			const init = { key, code: key, bubbles: true, cancelable: true, repeat: does === 'repeat' };
			const event = new KeyboardEvent(does === 'release' ? 'keyup' : 'keydown', init);
			Object.defineProperty(event, 'timeStamp', { value: performance.now() });
			window.__ventusMap?.getCanvas().dispatchEvent(event);
			times.push(performance.now());
		}
		return times;
	}, strokes);
}

/** A key that is held, with the repetitions of the system. */
function hold(key: Arrow, ms: number): Stroke[] {
	const repeats: Stroke[] = [];
	for (let at = 400; at < ms; at += 32) repeats.push([at, 'repeat', key]);
	return [[0, 'press', key], ...repeats, [ms, 'release', key]];
}

/** Records from before `action` until the globe rests. */
async function during<Result>(page: Page, action: () => Promise<Result>) {
	const read = await record(page);
	const result = await action();
	await atRest(page);
	const recording = await read();
	return { ...recording, result, steps: steps(recording.frames) };
}

const sum = (all: readonly Step[], what: 'east' | 'north') =>
	all.reduce((sum, step) => sum + step[what], 0);
/** When the globe came to rest. Names are drawn anew for some moments more. */
const lastMove = (all: readonly Step[]) => all.findLast(({ speed }) => speed > 0.5)?.at ?? NaN;

/** From each frame to the next the speed changes by at most this many pixels per second. */
function expectNoStep(all: readonly Step[], most: number): void {
	for (const [i, { speed }] of all.entries()) {
		expect(Math.abs(speed - (all[i - 1]?.speed ?? speed)), `frame ${i}`).toBeLessThan(most);
	}
}

/** To a thousandth. */
function expectSameSize(frames: readonly Frame[]): void {
	const sizes = frames.map(({ zoom, lat }) => globeRadius(zoom, lat));
	expect(Math.max(...sizes) / Math.min(...sizes)).toBeLessThan(1.001);
}

test(
	'a held key speeds the globe up to a constant speed, and after it the globe runs out',
	slow,
	async ({ startSite }) => {
		const page = await open(await startSite());
		for (const [key, start] of [
			['ArrowRight', START],
			['ArrowUp', [5, -50]]
		] as const) {
			await jump(page, start, 2);
			const all = await during(page, () => strike(page, hold(key, 1_350)));
			const [pressedAt = NaN, releasedAt = NaN] = [all.result[0], all.result.at(-1)];

			expect({ started: all.started, ended: all.ended }).toEqual({ started: 1, ended: 1 });
			expectSameSize(all.frames);
			expectNoStep(all.steps, 45);
			const held = all.steps.filter(({ at }) => at <= releasedAt);
			for (const [i, { speed }] of held.entries()) {
				expect(speed, `${key} ${i}`).toBeGreaterThan((held[i - 1]?.speed ?? 0) * 0.99 - 1);
			}
			// Also while the system repeats the key.
			for (const { at, speed } of held) {
				if (at > pressedAt + 1_050) expect(Math.abs(speed / 500 - 1)).toBeLessThan(0.02);
			}
			const after = all.steps.filter(({ at, ms }) => at - ms >= releasedAt);
			for (const [i, { speed }] of after.entries()) {
				expect(speed, `${key} ${i}`).toBeLessThan((after[i - 1]?.speed ?? 510) * 1.01 + 1);
			}
			const rested = lastMove(all.steps) - releasedAt;
			expect(rested).toBeGreaterThan(500);
			expect(rested).toBeLessThan(2_000);
			const across = sum(all.steps, key === 'ArrowUp' ? 'east' : 'north');
			expect(Math.abs(across)).toBeLessThan(5);
			for (const { bearing } of all.frames) expect(bearing).toBe(0);
		}

		const read = await record(page);
		await pass(page, 2_000);
		expect((await read()).frames).toEqual([]);
	}
);

test(
	'a short press turns the globe a little, and it rests within a second',
	slow,
	async ({ startSite }) => {
		const page = await open(await startSite());
		for (const [key, ms, start] of [
			['ArrowRight', 0, [5, 48]],
			['ArrowLeft', 150, START],
			['ArrowUp', 80, START],
			['ArrowDown', 80, START]
		] as const) {
			await jump(page, start);
			const all = await during(page, () => strike(page, hold(key, ms)));
			const way = Math.hypot(sum(all.steps, 'east'), sum(all.steps, 'north'));
			expect(way, key).toBeGreaterThan(50);
			expect(way, key).toBeLessThan(150);
			expect(lastMove(all.steps) - (all.result[0] ?? NaN), key).toBeLessThan(1_000);
			expectSameSize(all.frames);
		}
	}
);

test('two arrows turn the globe diagonally, opposite ones do not', slow, async ({ startSite }) => {
	const page = await open(await startSite());
	await jump(page, [5, 0], 2);
	const both = await during(page, () =>
		strike(page, [
			[0, 'press', 'ArrowRight'],
			[0, 'press', 'ArrowUp'],
			[600, 'release', 'ArrowRight'],
			[600, 'release', 'ArrowUp']
		])
	);
	expect(sum(both.steps, 'east')).toBeGreaterThan(100);
	expect(sum(both.steps, 'north') / sum(both.steps, 'east')).toBeCloseTo(1, 1);
	expectSameSize(both.frames);

	const opposite = await during(page, () =>
		strike(page, [
			[0, 'press', 'ArrowRight'],
			[0, 'press', 'ArrowLeft'],
			[600, 'release', 'ArrowRight'],
			[600, 'release', 'ArrowLeft']
		])
	);
	for (const { speed } of opposite.steps) expect(speed).toBeLessThan(0.5);
});

test('the mouse takes over from a key, and a key from a glide', slow, async ({ startSite }) => {
	const page = await open(await startSite());
	const hand: Gesture = { from: [640, 430], speed: [300, 0], moving: 256, resting: 200 };
	await jump(page, START, 2);
	const grabbed = await during(page, async () => {
		await strike(page, [[0, 'press', 'ArrowRight']]);
		await pass(page, 800);
		const { at } = await gesture(page, 'mouse', hand);
		return at - hand.moving - 200;
	});
	// At 500 pixels per second a frame takes 8. A jump would be more.
	for (const { speed } of grabbed.steps) expect(speed).toBeLessThan(510);
	const held = grabbed.steps.filter(({ at, ms }) => at - ms > grabbed.result + 16);
	// The hand pulls to the right, against the key.
	expect(sum(held, 'east')).toBeLessThan(-50);
	for (const { east } of held) expect(east).toBeLessThan(0.01);
	await strike(page, [[0, 'release', 'ArrowRight']]);

	for (const key of ['ArrowLeft', 'ArrowRight'] as const) {
		await jump(page, START, 2);
		const taken = await during(page, async () => {
			await gesture(page, 'mouse', { ...hand, speed: [1_600, 0], resting: 0 });
			await pass(page, 200);
			const [pressedAt = NaN] = await strike(page, hold(key, 700));
			return pressedAt;
		});
		const after = taken.steps.filter(({ at }) => at > taken.result);
		const speeds = after.map(({ east, ms }) => (east * 1_000) / ms);
		expect(speeds[0], key).toBeLessThan(-600);
		for (const [i, speed] of speeds.entries()) {
			const before = speeds[i - 1] ?? speed;
			expect(Math.abs(speed - before), `${key} ${i}`).toBeLessThan(
				(Math.abs(before) + 500) * 0.08 + 10
			);
		}
		expect(Math.sign(sum(after.slice(35), 'east'))).toBe(key === 'ArrowLeft' ? -1 : 1);
	}
});

test(
	'plus and minus zoom during a turn without a jump, and the turn goes on',
	slow,
	async ({ startSite }) => {
		const page = await open(await startSite());
		for (const [key, by] of [
			['+', 1],
			['-', -1]
		] as const) {
			await jump(page, [5, 0], 2);
			const all = await during(page, async () => {
				await strike(page, [[0, 'press', 'ArrowRight']]);
				await pass(page, 1_000);
				await page.keyboard.press(key);
				await pass(page, 1_000);
				return strike(page, [[0, 'release', 'ArrowRight']]);
			});
			expectNoStep(all.steps, 120);
			const sizes = all.frames.map(({ zoom, lat }) => Math.log2(globeRadius(zoom, lat)));
			expect((sizes.at(-1) ?? NaN) - (sizes[0] ?? NaN)).toBeCloseTo(by, 2);
			for (const [i, size] of sizes.entries()) {
				expect(Math.abs(size - (sizes[i - 1] ?? size)), `frame ${i}`).toBeLessThan(0.2);
			}
			const before = all.steps.findLast(({ at }) => at <= (all.result[0] ?? NaN));
			// Some 600 ms after the zoom it has not quite reached its speed yet.
			expect(before?.speed).toBeGreaterThan(400);
			expect(all.started).toBe(all.ended);
		}
	}
);

test('the keys belong to the globe only while it has the focus', slow, async ({ startSite }) => {
	// With real keys, and so on the real clock.
	const page = await openGlobe(await startSite());
	await page.evaluate(() => void (document.body.style.minHeight = '300vh'));
	const scrolled = () => page.evaluate(() => scrollY);
	const isMoving = () => page.evaluate(() => window.__ventusMap?.isMoving());
	const button = 'button[aria-label="Zoom in"]';

	await page.focus('canvas');
	const lost = await during(page, async () => {
		await page.keyboard.down('ArrowDown');
		await expect.poll(isMoving).toBe(true);
		await page.focus(button);
		await page.keyboard.up('ArrowDown');
	});
	expect(sum(lost.steps, 'north')).toBeLessThan(-50);
	expect(await isMoving()).toBe(false);
	expect(await scrolled()).toBe(0);

	const elsewhere = await during(page, async () => {
		await page.keyboard.press('ArrowDown');
		await expect.poll(scrolled).toBeGreaterThan(0);
	});
	expect(elsewhere.started).toBe(0);

	await page.focus('canvas');
	const blurred = await during(page, async () => {
		await page.keyboard.down('ArrowUp');
		await expect.poll(isMoving).toBe(true);
		await page.evaluate(() => void window.dispatchEvent(new Event('blur')));
	});
	expect(sum(blurred.steps, 'north')).toBeGreaterThan(50);
	await page.keyboard.up('ArrowUp');
});
