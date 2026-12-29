import { defineEnvVars } from '@sveltejs/kit/env';

const OPENFREEMAP = 'https://tiles.openfreemap.org/planet';

/** Settings that SvelteKit reads when the server starts. */
export const variables = defineEnvVars({
	PUBLIC_TILES_URL: {
		public: true,
		description: 'Address of the TileJSON of an OpenFreeMap server, such as one of your own.',
		schema: (value) => {
			if (!value) return OPENFREEMAP;
			if (!/^https?:$/.test(URL.parse(value)?.protocol ?? '')) {
				throw new Error('PUBLIC_TILES_URL must be an http or https address');
			}
			return value;
		}
	}
});
