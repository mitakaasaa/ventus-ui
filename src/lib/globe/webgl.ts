/** Whether the browser can draw the globe: MapLibre needs WebGL2. */
export function hasWebGl2(): boolean {
	const gl = document.createElement('canvas').getContext('webgl2');
	// Browsers allow only a few contexts at a time. This one gives its place back at once.
	gl?.getExtension('WEBGL_lose_context')?.loseContext();
	return gl !== null;
}

/** MapLibre throws this if it gets no context, which can happen although the check went well. */
export function isWebGlError(error: unknown): boolean {
	return error instanceof Error && error.name === 'GPUInitializationError';
}
