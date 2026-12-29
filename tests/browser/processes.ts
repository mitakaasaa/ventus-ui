import { readdir, readFile } from 'node:fs/promises';

export interface RunningProcess {
	readonly id: number;
	readonly command: string;
}

/**
 * The running processes, except this one, that were started with this text in their environment.
 * They inherit it from the process that started them. Only Linux can tell; elsewhere none are found.
 */
export async function processesWith(text: string): Promise<RunningProcess[]> {
	const names = await readdir('/proc').catch(() => []);
	const ids = names.filter((name) => /^\d+$/.test(name) && Number(name) !== process.pid);
	const found = await Promise.all(
		ids.map(async (id) => {
			try {
				if (!(await readFile(`/proc/${id}/environ`, 'utf8')).includes(text)) return [];
				const command = await readFile(`/proc/${id}/cmdline`, 'utf8');
				return [{ id: Number(id), command: command.replaceAll('\0', ' ') }];
			} catch {
				// Ended meanwhile, or belongs to somebody else.
				return [];
			}
		})
	);
	return found.flat();
}
