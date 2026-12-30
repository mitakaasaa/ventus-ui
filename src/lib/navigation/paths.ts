import { resolve } from '$app/paths';

/** Where the globe is. `resolve('/globe')` is a type error as long as that route does not exist. */
export function globePath(): string {
	return `${resolve('/')}globe`;
}
