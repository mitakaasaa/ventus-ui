// Whole runs of browser tests, as `bun run test:browser` starts them: what makes a test fail, and
// what is left afterwards.
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, onTestFinished, test } from 'vitest';
import { COPIES } from './build-site.ts';
import { shellEnvironment } from './environment.ts';
import { processesWith } from './processes.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

interface Report {
	testResults: {
		assertionResults: { title: string; status: string; failureMessages: string[] }[];
	}[];
}

/**
 * Runs one file of nested/ and watches the processes that belong to this run. With `killWhen` the
 * run is killed as soon as one of them has this text in its command line.
 */
async function run(file: string, killWhen?: string) {
	const folder = await mkdtemp(join(tmpdir(), 'ventus-runs-'));
	onTestFinished(() => rm(folder, { recursive: true, force: true }));
	const temporary = await mkdtemp(join(folder, 'tmp-'));
	const report = join(folder, 'report.json');
	const mark = `VENTUS_TEST_RUN=${crypto.randomUUID()}`;
	const [name = '', value = ''] = mark.split('=');
	const child = Bun.spawn(
		[
			...[process.execPath, '--bun', 'vitest', 'run', file],
			...['--config', 'tests/browser/nested/vitest.config.ts'],
			...['--reporter=json', `--outputFile=${report}`]
		],
		{
			cwd: ROOT,
			env: shellEnvironment({ [name]: value, TMPDIR: temporary }),
			// A process group of its own, which can be killed as a whole.
			detached: true,
			stdio: ['ignore', 'ignore', 'ignore']
		}
	);
	onTestFinished(() => child.kill());

	const commands = new Set<string>();
	while (child.exitCode === null && child.signalCode === null) {
		for (const { command } of await processesWith(mark)) commands.add(command);
		if (killWhen && [...commands].some((command) => command.includes(killWhen))) {
			process.kill(-child.pid, 'SIGKILL');
			await child.exited;
		}
		await Promise.race([child.exited, Bun.sleep(100)]);
	}
	const seen = [...commands].join('\n');
	return {
		code: child.exitCode,
		seen,
		/** What is there of the run at this moment. */
		left: async () => ({
			processes: await processesWith(mark),
			// Bun's cache of compiled modules is not ours; profiles of Firefox would be.
			files: (await readdir(temporary)).filter((name) => name !== 'node-compile-cache'),
			copies: (await readdir(COPIES)).filter((name) => seen.includes(join(COPIES, name)))
		}),
		failures: async () => {
			const { testResults } = (await Bun.file(report).json()) as Report;
			return Object.fromEntries(
				testResults
					.flatMap((result) => result.assertionResults)
					.filter((result) => result.status === 'failed')
					.map((result) => [result.title, result.failureMessages.join('\n')])
			);
		}
	};
}

test('a failing, a passing and a killed run at the same time end as they should and leave nothing', async () => {
	const [failing, passing, killed] = await Promise.all([
		run('failing.nested.ts'),
		run('passing.nested.ts'),
		// The hardest end: nothing in the run can react to it, and Firefox goes on.
		run('failing.nested.ts', '--remote-debugging-port')
	]);

	expect(await passing.failures()).toEqual({});
	expect(passing.code).toBe(0);
	expect(failing.code).toBe(1);
	expect(await failing.failures()).toEqual({
		assertion: expect.stringContaining('something else'),
		'request of the page': expect.stringContaining('https://page.example/data'),
		'request of a worker': expect.stringContaining('https://worker.example/tile'),
		'request of a shared worker': expect.stringContaining('https://shared.example'),
		'message in the console': expect.stringContaining('the globe is flat'),
		'uncaught error': expect.stringContaining('nobody catches this')
	});
	expect(killed.code).toBeNull();
	for (const { seen, left } of [failing, passing, killed]) {
		// Otherwise "nothing is left" would also hold if the search found nothing at all.
		expect(seen).toContain('--remote-debugging-port');
		expect(seen).toContain('site-process.ts');
		expect(seen).toContain(COPIES);
		// Removed right after the run, by a process that outlives it.
		await expect.poll(left, { timeout: 10_000 }).toEqual({ processes: [], files: [], copies: [] });
	}
	// Three builds, which wait for each other, and tests in three Firefoxes: 24 seconds here.
}, 60_000);
