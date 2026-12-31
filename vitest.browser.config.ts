import { defineConfig } from 'vitest/config';
import { EvenParts } from './scripts/browser-parts.ts';

// Not based on vite.config.ts: these tests open the built site and compile nothing of it.
export default defineConfig({
	test: {
		environment: 'node',
		include: ['tests/browser/*.browser.ts'],
		globalSetup: 'tests/browser/build-site.ts',
		// One Firefox at a time: each needs several hundred megabytes.
		fileParallelism: false,
		// Only for `--shard`, with which GitHub runs the tests in parts.
		sequence: { sequencer: EvenParts },
		// The first test of a file also starts Firefox, which takes about 3 seconds.
		testTimeout: 30_000
	}
});
