// Runs once before all browser tests: builds the site and gives the tests a copy of their own.
import { Database } from 'bun:sqlite';
import { rmSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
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
const COPIES = join(ROOT, 'node_modules/.cache/browser-tests');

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

/** A killed run cannot remove its copy. After a day no run can still be using one. */
async function removeOldCopies(): Promise<void> {
	for (const name of await readdir(COPIES)) {
		if (!name.startsWith('run-')) continue;
		const path = join(COPIES, name);
		const copy = await stat(path).catch(() => undefined);
		if (copy && Date.now() - copy.mtimeMs > 86_400_000)
			await rm(path, { recursive: true, force: true });
	}
}

export default async function setup(project: TestProject): Promise<() => void> {
	await mkdir(COPIES, { recursive: true });
	await removeOldCopies();
	const directory = await mkdtemp(join(COPIES, 'run-'));
	const remove = () => rmSync(directory, { recursive: true, force: true });
	process.once('exit', remove);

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
	return remove;
}
