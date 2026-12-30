import { expect, test } from 'vitest';
import { FrameStats } from './frame-stats';

/** Moves from the first to the last of these times, with a frame at each. */
function move(stats: FrameStats, ...times: number[]): void {
	stats.moveStart(times[0] ?? NaN);
	for (const at of times) stats.frame(at);
	stats.moveEnd(times.at(-1) ?? NaN);
}

test('before the first movement there are no numbers but zero frames', () => {
	expect(new FrameStats().read()).toEqual({
		frames: 0,
		last: undefined,
		total: { duration: 0, perSecond: undefined, longest: undefined }
	});
});

test('gives duration, average and longest frame of a movement', () => {
	const stats = new FrameStats();

	move(stats, 1000, 1010, 1050, 1060, 1080);

	const movement = { duration: 80, perSecond: 50, longest: 40 };
	expect(stats.read()).toEqual({ frames: 5, last: movement, total: movement });
});

test('a movement counts while it goes on', () => {
	const stats = new FrameStats();
	stats.moveStart(1000);
	stats.frame(1010);
	stats.frame(1030);

	const soFar = { duration: 30, perSecond: 50, longest: 20 };
	expect(stats.read()).toEqual({ frames: 2, last: soFar, total: soFar });

	stats.frame(1070);
	const now = { duration: 70, perSecond: 2000 / 60, longest: 40 };
	expect(stats.read()).toEqual({ frames: 3, last: now, total: now });
});

test('waiting before the first and after the last frame belongs only to the duration', () => {
	const stats = new FrameStats();
	stats.moveStart(1000);
	stats.frame(1200);
	stats.frame(1220);
	stats.moveEnd(1500);

	expect(stats.read().last).toEqual({ duration: 500, perSecond: 50, longest: 20 });
});

test('several movements are added up without the pause between them', () => {
	const stats = new FrameStats();

	move(stats, 1000, 1025, 1050);
	move(stats, 61_000, 61_010, 61_020, 61_030);

	expect(stats.read()).toEqual({
		frames: 7,
		last: { duration: 30, perSecond: 100, longest: 10 },
		// Five times between frames in 80 ms.
		total: { duration: 80, perSecond: 62.5, longest: 25 }
	});
});

test('the total holds the ended movements and the one that goes on', () => {
	const stats = new FrameStats();
	move(stats, 1000, 1040);
	stats.moveStart(5000);
	stats.frame(5000);
	stats.frame(5010);

	expect(stats.read()).toEqual({
		frames: 4,
		last: { duration: 10, perSecond: 100, longest: 10 },
		total: { duration: 50, perSecond: 40, longest: 40 }
	});
});

test('frames without a movement are only counted', () => {
	const stats = new FrameStats();
	move(stats, 1000, 1020);
	const before = stats.read();

	stats.frame(3000);
	stats.frame(9000);

	expect(stats.read()).toEqual({ ...before, frames: 4 });
});

test('a jump, with one frame or none, has no average and no longest frame', () => {
	const stats = new FrameStats();
	move(stats, 1000);
	const jump = { duration: 0, perSecond: undefined, longest: undefined };
	expect(stats.read()).toEqual({ frames: 1, last: jump, total: jump });

	stats.moveStart(2000);
	stats.moveEnd(2000);
	expect(stats.read()).toEqual({ frames: 1, last: jump, total: jump });
});

test('a reset sets everything to zero', () => {
	const stats = new FrameStats();
	move(stats, 1000, 1200);

	stats.reset(2000);
	expect(stats.read()).toEqual(new FrameStats().read());

	move(stats, 3000, 3020);
	const movement = { duration: 20, perSecond: 50, longest: 20 };
	expect(stats.read()).toEqual({ frames: 2, last: movement, total: movement });
});

test('after a reset in the middle of a movement only its rest counts', () => {
	const stats = new FrameStats();
	stats.moveStart(1000);
	stats.frame(1000);
	stats.frame(1200);

	stats.reset(1205);
	stats.frame(1215);
	stats.frame(1235);
	stats.moveEnd(1235);

	const rest = { duration: 30, perSecond: 50, longest: 20 };
	expect(stats.read()).toEqual({ frames: 2, last: rest, total: rest });
});

test('an end without a start and a second start change nothing', () => {
	const stats = new FrameStats();
	stats.moveEnd(500);
	expect(stats.read().last).toBeUndefined();

	stats.moveStart(1000);
	stats.frame(1000);
	stats.moveStart(1010);
	stats.frame(1020);
	stats.moveEnd(1020);
	expect(stats.read().last).toEqual({ duration: 20, perSecond: 50, longest: 20 });
});
