// How smoothly the globe moves, calculated from the times of its frames. All times in milliseconds.

export interface MovementStats {
	readonly duration: number;
	/** Average frames per second. Missing as long as there are no two frames to compare. */
	readonly perSecond: number | undefined;
	/** The longest time between two frames of the same movement. Missing like `perSecond`. */
	readonly longest: number | undefined;
}

export interface Stats {
	/** All frames, also those drawn while nothing moved. */
	readonly frames: number;
	/** The movement that goes on, or else the last one. */
	readonly last: MovementStats | undefined;
	/** All movements together, without the pauses between them. */
	readonly total: MovementStats;
}

/**
 * The parts from which the numbers follow. The average is taken from the first to the last frame,
 * not over `duration`: before and after these the globe can wait for the hand, with nothing to draw.
 */
interface Sums {
	readonly duration: number;
	/** The number of times between two frames, and how long these are together. */
	readonly gaps: number;
	readonly gapTime: number;
	readonly longest: number;
}

const NOTHING: Sums = { duration: 0, gaps: 0, gapTime: 0, longest: 0 };

const add = (a: Sums, b: Sums): Sums => ({
	duration: a.duration + b.duration,
	gaps: a.gaps + b.gaps,
	gapTime: a.gapTime + b.gapTime,
	longest: Math.max(a.longest, b.longest)
});

const toStats = ({ duration, gaps, gapTime, longest }: Sums): MovementStats => ({
	duration,
	perSecond: gapTime > 0 ? (gaps * 1000) / gapTime : undefined,
	longest: gaps > 0 ? longest : undefined
});

export class FrameStats {
	#frames = 0;
	/** The movement that goes on. */
	#current: { startedAt: number; lastFrameAt: number | undefined; sums: Sums } | undefined;
	/** The movement that ended last. */
	#last: Sums | undefined;
	/** All movements that have ended. */
	#ended = NOTHING;

	frame(at: number): void {
		this.#frames++;
		const current = this.#current;
		if (!current) return;
		const { startedAt, lastFrameAt, sums } = current;
		const gap = lastFrameAt === undefined ? NOTHING : gapOf(at - lastFrameAt);
		current.lastFrameAt = at;
		current.sums = { ...add(sums, gap), duration: at - startedAt };
	}

	moveStart(at: number): void {
		this.#current ??= { startedAt: at, lastFrameAt: undefined, sums: NOTHING };
	}

	moveEnd(at: number): void {
		if (!this.#current) return;
		const { startedAt, sums } = this.#current;
		this.#last = { ...sums, duration: at - startedAt };
		this.#ended = add(this.#ended, this.#last);
		this.#current = undefined;
	}

	/** Sets all numbers to zero. Of a movement that goes on, only the rest counts. */
	reset(at: number): void {
		const moving = this.#current !== undefined;
		this.#frames = 0;
		this.#current = undefined;
		this.#last = undefined;
		this.#ended = NOTHING;
		if (moving) this.moveStart(at);
	}

	read(): Stats {
		const current = this.#current?.sums;
		const last = current ?? this.#last;
		return {
			frames: this.#frames,
			last: last && toStats(last),
			total: toStats(current ? add(this.#ended, current) : this.#ended)
		};
	}
}

const gapOf = (time: number): Sums => ({ duration: 0, gaps: 1, gapTime: time, longest: time });
