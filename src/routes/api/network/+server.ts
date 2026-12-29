import { json } from '@sveltejs/kit';
import { networkAnswer } from '../../../lib/server/network/store';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ request }) => {
	const answer = networkAnswer();
	if (!answer) {
		return json(
			{
				error: {
					code: 'network_not_ready',
					message: 'The station data has not been read yet. Try again in a few seconds.'
				}
			},
			{ status: 503, headers: { 'Retry-After': '5' } }
		);
	}

	const headers = new Headers({
		'Cache-Control': 'no-cache',
		ETag: answer.etag,
		Vary: 'Accept-Encoding'
	});
	if (matches(request.headers.get('if-none-match'), answer.etag)) {
		return new Response(null, { status: 304, headers });
	}

	const packed = acceptsGzip(request.headers.get('accept-encoding'));
	const body = packed ? answer.gzip : answer.json;
	headers.set('Content-Type', 'application/json');
	headers.set('Content-Length', String(body.length));
	if (packed) headers.set('Content-Encoding', 'gzip');
	return new Response(body, { headers });
};

/** `If-None-Match` is `*` or a list. Weak and strong tags count as equal in it. */
function matches(header: string | null, etag: string): boolean {
	const opaque = (tag: string) => tag.trim().replace(/^W\//, '');
	return header?.trim() === '*' || !!header?.split(',').some((tag) => opaque(tag) === opaque(etag));
}

function acceptsGzip(header: string | null): boolean {
	const weights = new Map<string, number>();
	for (const entry of header?.toLowerCase().split(',') ?? []) {
		const [coding = '', ...parameters] = entry.split(';').map((part) => part.trim());
		const weight = parameters.find((parameter) => parameter.startsWith('q='))?.slice(2);
		weights.set(coding, Number(weight ?? 1));
	}
	return (weights.get('gzip') ?? weights.get('*') ?? 0) > 0;
}
