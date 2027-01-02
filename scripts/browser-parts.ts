// Which files of browser tests run together when GitHub runs them in several parts side by side.
import { BaseSequencer, type TestSpecification } from 'vitest/node';

/**
 * How long a file takes on GitHub, in seconds. Only the balance of the parts depends on it: a file that
 * is not here runs too, and one that no longer exists changes nothing.
 */
const SECONDS: Readonly<Record<string, number>> = {
	'country-text': 45,
	'date-line': 25,
	'fake-backend': 1,
	'country-names': 110,
	flywheel: 125,
	globe: 50,
	'globe-fallback': 80,
	'globe-views': 15,
	idle: 40,
	keyboard: 60,
	'moved-names': 15,
	'name-fade': 115,
	'names-behind': 150,
	network: 5,
	offline: 10,
	runs: 15,
	site: 10,
	'start-page': 10,
	'station-card': 65,
	stations: 25
};
/** For a file that nobody has measured yet. */
const USUAL = 30;

/** Vitest with `--shard=1/2` runs the first of two parts that take about the same time. */
export class EvenParts extends BaseSequencer {
	/** Every part calculates the same division of the same files, and then takes its own share of it. */
	override shard(files: TestSpecification[]): Promise<TestSpecification[]> {
		const { index, count } = this.ctx.config.shard ?? { index: 1, count: 1 };
		const parts = Array.from({ length: count }, () => ({
			seconds: 0,
			files: [] as TestSpecification[]
		}));
		const all = files
			.map((file) => {
				const name = file.moduleId.replace(/^.*\/|\.browser\.ts$/g, '');
				return { file, name, seconds: SECONDS[name] ?? USUAL };
			})
			.toSorted((a, b) => b.seconds - a.seconds || (a.name < b.name ? -1 : 1));
		// The longest first, each to the part that has the least to do so far.
		for (const { file, seconds } of all) {
			const part = parts.reduce((least, one) => (one.seconds < least.seconds ? one : least));
			part.files.push(file);
			part.seconds += seconds;
		}
		return Promise.resolve(parts[index - 1]?.files ?? []);
	}
}
