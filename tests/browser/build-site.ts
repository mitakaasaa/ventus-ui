// Runs once before all browser tests: builds the site and gives the tests a copy of their own and a
// temporary folder, which are removed after the run.
import { Database } from 'bun:sqlite';
import { cp, mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestProject } from 'vitest/node';
import { shellEnvironment } from './environment.ts';

declare module 'vitest' {
	interface ProvidedContext {
		/** Has `build/` and `scripts/serve.ts`, like the repository. */
		siteDirectory: string;
	}
}

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
// Inside the repository, so that the server still finds its packages.
export const COPIES = join(ROOT, 'node_modules/.cache/browser-tests');

async function build(): Promise<void> {
	const child = Bun.spawn([process.execPath, 'run', 'build'], {
		cwd: ROOT,
		env: shellEnvironment(),
		stdio: ['ignore', 'pipe', 'pipe']
	});
	const [code, output, errors] = await Promise.all([
		child.exited,
		new Response(child.stdout).text(),
		new Response(child.stderr).text()
	]);
	if (code !== 0) throw new Error(`the site cannot be built:\n${output}\n${errors}`);
}

/** A computer that is switched off leaves copies behind. After a day no run can still be using one. */
async function removeOldCopies(): Promise<void> {
	for (const name of await readdir(COPIES)) {
		if (!name.startsWith('run-')) continue;
		const path = join(COPIES, name);
		const copy = await stat(path).catch(() => undefined);
		if (copy && Date.now() - copy.mtimeMs > 86_400_000)
			await rm(path, { recursive: true, force: true });
	}
}

/** Lets a cleaner remove these folders as soon as this process ends, also if it is killed. */
async function removeAfterRun(folders: [temporary: string, ...string[]]): Promise<void> {
	const { promise: ready, resolve } = Promise.withResolvers<void>();
	const script = fileURLToPath(new URL('cleaner.ts', import.meta.url));
	const cleaner = Bun.spawn([process.execPath, script, ...folders], {
		env: shellEnvironment(),
		// Ctrl+C reaches all processes of the terminal but not this one.
		detached: true,
		stdio: ['ignore', 'ignore', 'inherit'],
		ipc: () => resolve()
	});
	await Promise.race([ready, cleaner.exited]);
	if (cleaner.exitCode !== null) throw new Error('the cleaner of the run has stopped');
	// The end of the run must not wait for it: the cleaner waits for the end of the run.
	cleaner.unref();
}

export default async function setup(project: TestProject): Promise<void> {
	await mkdir(COPIES, { recursive: true });
	await removeOldCopies();
	const directory = await mkdtemp(join(COPIES, 'run-'));
	const temporary = await mkdtemp(join(tmpdir(), 'ventus-tests-'));
	await removeAfterRun([temporary, directory]);
	// For all that the tests start: Firefox puts its profiles there.
	process.env.TMPDIR = temporary;

	// Two runs in one worktree write to the same build/. The transaction is a lock that the
	// system releases even if this process is killed.
	const lock = new Database(join(COPIES, 'build-lock.sqlite'));
	try {
		lock.run('PRAGMA busy_timeout = 60000');
		lock.run('BEGIN EXCLUSIVE');
		await build();
		await cp(join(ROOT, 'build'), join(directory, 'build'), { recursive: true });
		await cp(join(ROOT, 'scripts/serve.ts'), join(directory, 'scripts/serve.ts'));
	} finally {
		lock.close();
	}
	project.provide('siteDirectory', directory);
}
