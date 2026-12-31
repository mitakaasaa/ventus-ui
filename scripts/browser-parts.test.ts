import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import type { TestSpecification, Vitest } from 'vitest/node';
import { shellEnvironment } from '../tests/browser/environment.ts';
import { EvenParts } from './browser-parts.ts';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const FOLDER = 'tests/browser/';

interface Job {
	strategy?: { 'fail-fast'?: boolean; matrix?: Record<string, unknown> };
	'timeout-minutes'?: number;
	'continue-on-error'?: unknown;
	if?: unknown;
	steps: { run?: string; if?: unknown; 'continue-on-error'?: unknown }[];
}

async function browserJob(): Promise<Job> {
	const workflow = Bun.YAML.parse(await readFile(`${ROOT}.github/workflows/ci.yml`, 'utf8'));
	const job = (workflow as { jobs: Record<string, Job> }).jobs.browser;
	if (!job) throw new Error('no job "browser"');
	return job;
}

/** The files that `bun run test:browser` would run with these arguments, without running them. */
async function listed(...args: string[]): Promise<string[]> {
	const { scripts } = (await Bun.file(`${ROOT}package.json`).json()) as {
		scripts: Record<string, string>;
	};
	const run = scripts['test:browser']?.split(' && ').at(-1) ?? '';
	expect(run).toContain('vitest run ');
	const list = run.replace('vitest run ', 'vitest list --filesOnly ').split(' ').slice(1);
	const child = Bun.spawn([process.execPath, ...list, ...args], {
		cwd: ROOT,
		env: shellEnvironment(),
		stdio: ['ignore', 'pipe', 'inherit']
	});
	const output = await new Response(child.stdout).text();
	expect(await child.exited).toBe(0);
	return output.split('\n').filter((line) => line.startsWith(FOLDER));
}

/** The parts as GitHub runs them. */
async function parts(): Promise<string[][]> {
	const { strategy, steps } = await browserJob();
	const numbers = strategy?.matrix?.part as number[];
	const command = steps.find(({ run }) => run?.includes('test:browser'))?.run ?? '';
	const shard = /test:browser (--shard=\$\{\{ matrix\.part \}\}\/\d+)$/.exec(command)?.[1] ?? '';
	expect(shard).not.toBe('');
	return Promise.all(numbers.map((part) => listed(shard.replace(/\$\{\{.*\}\}/, String(part)))));
}

test('GitHub runs two parts, each with its own limit, and none may fail', async () => {
	const job = await browserJob();
	expect(job.strategy).toEqual({ 'fail-fast': false, matrix: { part: [1, 2] } });
	expect(job['timeout-minutes']).toBe(15);
	for (const one of [job, ...job.steps]) {
		expect(one).not.toHaveProperty('continue-on-error');
		expect(one).not.toHaveProperty('if');
	}
});

test('each file of browser tests is in exactly one of the parts', async () => {
	const files = (await readdir(ROOT + FOLDER))
		.filter((name) => name.endsWith('.browser.ts'))
		.map((name) => FOLDER + name)
		.toSorted();

	const [both, all] = await Promise.all([parts(), listed()]);

	expect(both).toHaveLength(2);
	expect(both.flat().toSorted()).toEqual(files);
	// Without a part, as on the computer of a developer.
	expect(all.toSorted()).toEqual(files);
}, 30_000);

test('new files run too, in the part that has less to do', async () => {
	const file = (name: string) =>
		({ moduleId: `/repository/${FOLDER}${name}.browser.ts` }) as TestSpecification;
	const [long, one, other] = ['flywheel', 'never-measured', 'also-new'].map(file) as [
		TestSpecification,
		TestSpecification,
		TestSpecification
	];
	const part = (index: number, files: TestSpecification[]) =>
		new EvenParts({ config: { shard: { index, count: 2 } } } as Vitest).shard(files);

	expect(await part(1, [one, long, other])).toEqual([long]);
	// Each part runs on a computer of its own, which may find the files in another order.
	expect(await part(2, [other, one, long])).toEqual([other, one]);
	expect(await part(2, [long, one, other])).toEqual([other, one]);
});
