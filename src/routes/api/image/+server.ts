import type { RequestHandler } from './$types';
import { normalizeImageUrl } from '$lib/server/allowed-image-hosts';

const MAX_REDIRECTS = 3;

// Raster types only: SVG can carry script, and the response is served from
// this site's origin.
const ALLOWED_TYPES = new Set([
	'image/jpeg',
	'image/jpg',
	'image/png',
	'image/gif',
	'image/webp',
	'image/avif',
]);

export const GET: RequestHandler = async ({ url, fetch }) => {
	const raw = url.searchParams.get('url');
	if (!raw) {
		return new Response('Missing url parameter', { status: 400 });
	}

	const first = normalizeImageUrl(raw);
	if (!first) {
		return new Response('Image URL not allowed', { status: 403 });
	}
	let imageUrl: string = first;

	try {
		let upstream: Response | undefined;
		// Follow redirects by hand so every hop is checked against the allowlist.
		for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
			// Some hosts (e.g. Cloudflare-fronted WordPress stores) enforce hotlink
			// protection and return 404 unless the request carries a same-origin
			// Referer/Origin. Send the image's own origin so cold (uncached) fetches succeed.
			const { origin } = new URL(imageUrl);
			upstream = await fetch(imageUrl, {
				headers: {
					Accept: 'image/*,*/*;q=0.8',
					'User-Agent':
						'Mozilla/5.0 (compatible; IslamicBookSearch/1.0; +https://github.com/PhantomLel/Islamic-Book-Compare)',
					Referer: `${origin}/`,
					Origin: origin,
				},
				redirect: 'manual',
			});

			if (upstream.status < 300 || upstream.status >= 400) break;

			const location: string | null = upstream.headers.get('location');
			const next: string | null = location ? normalizeImageUrl(new URL(location, imageUrl).toString()) : null;
			if (!next) {
				return new Response('Image redirect not allowed', { status: 403 });
			}
			if (hop === MAX_REDIRECTS) {
				return new Response('Too many redirects', { status: 502 });
			}
			imageUrl = next;
		}

		if (!upstream || !upstream.ok) {
			return new Response('Image unavailable', {
				status: upstream && upstream.status >= 500 ? 502 : 404,
			});
		}

		const contentType = (upstream.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
		if (!ALLOWED_TYPES.has(contentType)) {
			return new Response('Not an image', { status: 400 });
		}

		return new Response(upstream.body, {
			headers: {
				'Content-Type': contentType,
				'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
				'X-Content-Type-Options': 'nosniff',
				'Content-Security-Policy': "default-src 'none'; sandbox",
			},
		});
	} catch {
		return new Response('Failed to fetch image', { status: 502 });
	}
};
