// Removes the folders of a run when it is over, however it ended. A process of its own, because a
// run that is stopped cannot wait until its Firefox has written its last file.
// Arguments: the temporary folder of the run, then other folders to remove.
import { rm } from 'node:fs/promises';
import { processesWith } from './processes.ts';

const folders = process.argv.slice(2);
const [temporary] = folders;
if (!temporary) throw new Error('no folder given');

/** How long the processes of the run may take to end by themselves, in milliseconds. */
const PATIENCE = 3_000;

// The channel closes when the process of the run is no longer there.
process.on('disconnect', async () => {
	const patientUntil = performance.now() + PATIENCE;
	// Whatever a test has started has this folder in its environment.
	for (;;) {
		const left = await processesWith(temporary);
		if (left.length === 0) break;
		if (performance.now() > patientUntil) for (const { id } of left) kill(id);
		await Bun.sleep(50);
	}
	await Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true })));
	process.exit();
});

function kill(id: number): void {
	try {
		process.kill(id, 'SIGKILL');
	} catch {
		// Ended meanwhile.
	}
}

process.send?.('ready');
