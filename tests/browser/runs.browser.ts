// Whole runs of browser tests, as `bun run test:browser` starts them: what makes a test fail, and
// what is left afterwards.
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, onTestFinished, test } from 'vitest';
import { shellEnvironment } from './environment.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

interface Report {
	testResults: {
		assertionResults: { title: string; status: string; failureMessages: string[] }[];
	}[];
}

/** Command lines of the running processes that got this variable, directly or from a parent. */
async function processesWith(variable: string): Promise<string[]> {
	const ids = (await readdir('/proc')).filter((name) => /^\d+$/.test(name));
	const commands = await Promise.all(
		ids.map(async (id) => {
			try {
				const environment = await readFile(`/proc/${id}/environ`, 'utf8');
				if (!environment.split('\0').includes(variable)) return [];
				return [(await readFile(`/proc/${id}/cmdline`, 'utf8')).replaceAll('\0', ' ')];
			} catch {
				// Ended meanwhile, or belongs to somebody else.
				return [];
			}
		})
	);
	return commands.flat();
}

/** Runs one file of nested/ and watches the processes that belong to this run. */
async function run(file: string) {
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
			stdio: ['ignore', 'ignore', 'ignore']
		}
	);
	onTestFinished(() => child.kill());

	const seen = new Set<string>();
	while (child.exitCode === null) {
		for (const command of await processesWith(mark)) seen.add(command);
		await Promise.race([child.exited, Bun.sleep(100)]);
	}
	const { testResults } = (await Bun.file(report).json()) as Report;
	return {
		code: child.exitCode,
		seen: [...seen].join('\n'),
		left: await processesWith(mark),
		// Bun's cache of compiled modules is not ours; profiles of Firefox would be.
		leftFiles: (await readdir(temporary)).filter((name) => name !== 'node-compile-cache'),
		failures: Object.fromEntries(
			testResults
				.flatMap((result) => result.assertionResults)
				.filter((result) => result.status === 'failed')
				.map((result) => [result.title, result.failureMessages.join('\n')])
		)
	};
}

test('a failing and a passing run at the same time end as they should and leave nothing', async () => {
	const [failing, passing] = await Promise.all([
		run('failing.nested.ts'),
		run('passing.nested.ts')
	]);

	expect(passing.failures).toEqual({});
	expect(passing.code).toBe(0);
	expect(failing.code).toBe(1);
	expect(failing.failures).toEqual({
		assertion: expect.stringContaining('something else'),
		'request of the page': expect.stringContaining('https://page.example/data'),
		'request of a worker': expect.stringContaining('https://worker.example/tile'),
		'request of a shared worker': expect.stringContaining('https://shared.example'),
		'message in the console': expect.stringContaining('the globe is flat'),
		'uncaught error': expect.stringContaining('nobody catches this')
	});
	for (const { seen, left, leftFiles } of [failing, passing]) {
		// Otherwise "nothing is left" would also hold if the search found nothing at all.
		expect(seen).toContain('--remote-debugging-port');
		expect(seen).toContain('site-process.ts');
		expect(left).toEqual([]);
		expect(leftFiles).toEqual([]);
	}
	// Two builds, which wait for each other, and seven tests in two Firefoxes: 15 seconds here.
}, 60_000);
