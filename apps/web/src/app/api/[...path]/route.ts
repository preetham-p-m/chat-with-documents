import { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const API_INTERNAL_URL = process.env.API_INTERNAL_URL || 'http://localhost:4000';

async function proxyRequest(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<Response> {
  const { path } = await context.params;
  const search = req.nextUrl.search;
  const targetUrl = `${API_INTERNAL_URL}/api/${path.join('/')}${search}`;

  const headers = new Headers();
  const forwardHeaders = ['cookie', 'content-type', 'accept', 'content-length'];
  for (const name of forwardHeaders) {
    const val = req.headers.get(name);
    if (val) headers.set(name, val);
  }

  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const init: RequestInit & { duplex?: 'half' } = {
    method: req.method,
    headers,
    cache: 'no-store',
  };

  if (hasBody && req.body) {
    init.body = req.body;
    init.duplex = 'half';
  }

  const upstream = await fetch(targetUrl, init);

  const respHeaders = new Headers();
  const copyHeaders = [
    'content-type',
    'content-disposition',
    'cache-control',
    'x-accel-buffering',
    'x-content-type-options',
  ];
  for (const name of copyHeaders) {
    const val = upstream.headers.get(name);
    if (val) respHeaders.set(name, val);
  }

  // Forward all Set-Cookie headers intact
  const getSetCookie = (upstream.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  if (typeof getSetCookie === 'function') {
    for (const cookie of getSetCookie.call(upstream.headers)) {
      respHeaders.append('set-cookie', cookie);
    }
  } else {
    const sc = upstream.headers.get('set-cookie');
    if (sc) respHeaders.set('set-cookie', sc);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: respHeaders,
  });
}

export const GET = proxyRequest;
export const POST = proxyRequest;
export const PATCH = proxyRequest;
export const PUT = proxyRequest;
export const DELETE = proxyRequest;
