// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
import type { Map as GlobeMap } from 'maplibre-gl';
import type { TileWaits } from './lib/globe/tiles';
import type { Lang } from './lib/i18n/messages';

declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			lang: Lang;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}

	interface Window {
		/** Set to `true` by browser tests before the page loads. */
		__ventusTest?: boolean;
		/** The map of the globe, only if `__ventusTest` is `true`. */
		__ventusMap?: GlobeMap;
		/** Shorter waiting times for the tiles, only if `__ventusTest` is `true`. */
		__ventusTileWaits?: Partial<TileWaits>;
	}
}

export {};
