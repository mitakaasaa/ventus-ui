import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vitest/config';
import browserConfig from '../../../vitest.browser.config.ts';

// Tests that runs.browser.ts starts as runs of their own. One file of them has to fail.
const config = mergeConfig(
	browserConfig,
	defineConfig({ root: fileURLToPath(new URL('../../../', import.meta.url)) })
);
// mergeConfig would add to this list.
config.test.include = ['tests/browser/nested/*.nested.ts'];
export default config;
