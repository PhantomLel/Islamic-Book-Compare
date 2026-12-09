import { describe, expect, it, vi } from 'vitest';
import { GET } from './+server';

type Hop = { status: number; headers?: Record<string, string> };

async function proxy(target: string, hops: Hop[]) {
	const fetch = vi.fn();
	for (const hop of hops) {
		fetch.mockResolvedValueOnce(new Response(hop.status < 300 ? 'x' : null, hop));
	}
	const url = new URL(`https://site.test/api/image?url=${encodeURIComponent(target)}`);
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const res = await GET({ url, fetch } as any);
	return { res, fetch };
}

describe('/api/image', () => {
	it('serves an allowed raster image with safe headers', async () => {
		const { res } = await proxy('https://cdn.shopify.com/a.jpg', [
			{ status: 200, headers: { 'content-type': 'image/jpeg' } },
		]);
		expect(res.status).toBe(200);
		expect(res.headers.get('x-content-type-options')).toBe('nosniff');
		expect(res.headers.get('content-security-policy')).toContain('sandbox');
	});

	it('rejects SVG', async () => {
		const { res } = await proxy('https://cdn.shopify.com/a.svg', [
			{ status: 200, headers: { 'content-type': 'image/svg+xml' } },
		]);
		expect(res.status).toBe(400);
	});

	it('follows a redirect to another allowed host', async () => {
		const { res, fetch } = await proxy('https://idara.com/a.jpg', [
			{ status: 301, headers: { location: 'https://cdn.shopify.com/a.jpg' } },
			{ status: 200, headers: { 'content-type': 'image/png' } },
		]);
		expect(res.status).toBe(200);
		expect(fetch).toHaveBeenCalledTimes(2);
	});

	it('refuses a redirect off the allowlist', async () => {
		const { res, fetch } = await proxy('https://idara.com/a.jpg', [
			{ status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } },
		]);
		expect(res.status).toBe(403);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it('stops after too many redirects', async () => {
		const loop = { status: 302, headers: { location: 'https://idara.com/b.jpg' } };
		const { res } = await proxy('https://idara.com/a.jpg', [loop, loop, loop, loop, loop]);
		expect(res.status).toBe(502);
	});
});
