import { NextRequest, NextResponse } from 'next/server';

const BACKEND_ORIGIN =
  process.env.BACKEND_INTERNAL_URL ??
  process.env.NEXT_PUBLIC_API_URL ??
  'http://127.0.0.1:3000';

async function proxyRequest(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  const targetUrl = `${BACKEND_ORIGIN.replace(/\/$/, '')}/v1/${path.join('/')}${req.nextUrl.search}`;

  const headers: Record<string, string> = {};
  const forwardHeaders = [
    'cookie',
    // The backend uses Origin to refuse cross-site writes (CSRF), so pass the browser's value through.
    'origin',
    'idempotency-key',
    'content-type',
    'user-agent',
    'referer',
    'x-forwarded-for',
    'x-forwarded-host',
    'x-forwarded-proto',
    'cf-ipcountry',
    'x-vercel-ip-city',
    'x-vercel-ip-country',
    // Visitor country from the edge, used only to default the signup country and currency.
    'cloudfront-viewer-country',
    'x-geo-country',
  ];
  for (const name of forwardHeaders) {
    const val = req.headers.get(name);
    if (val) headers[name] = val;
  }

  try {
    const body =
      req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.text();
    if (!body) {
      delete headers['content-type'];
    }
    if (!headers['x-forwarded-host']) {
      const host = req.headers.get('host');
      if (host) headers['x-forwarded-host'] = host;
    }
    const upstream = await fetch(targetUrl, {
      method: req.method,
      headers,
      body: body || undefined,
      cache: 'no-store',
      redirect: 'manual',
    });

    const getSetCookie = (
      upstream.headers as Headers & { getSetCookie?: () => string[] }
    ).getSetCookie;
    const setCookies =
      typeof getSetCookie === 'function'
        ? getSetCookie.call(upstream.headers)
        : upstream.headers.get('set-cookie')
          ? [upstream.headers.get('set-cookie')!]
          : [];

    const location = upstream.headers.get('location');
    if (upstream.status >= 300 && upstream.status < 400 && location) {
      const redirectRes = NextResponse.redirect(location, { status: upstream.status });
      for (const cookie of setCookies) {
        redirectRes.headers.append('set-cookie', cookie);
      }
      return redirectRes;
    }

    // Bytes, not text: invoices are PDFs and would be corrupted by text decoding.
    const payload = await upstream.arrayBuffer();
    const passHeaders: Record<string, string> = {
      'Content-Type': upstream.headers.get('content-type') ?? 'application/json',
    };
    for (const name of ['content-disposition', 'cache-control']) {
      const v = upstream.headers.get(name);
      if (v) passHeaders[name] = v;
    }
    // 204/205/304 must not carry a body: passing even an empty one makes Response throw,
    // which turned successful "no content" replies (e.g. password set) into a false 503.
    const noBody = upstream.status === 204 || upstream.status === 205 || upstream.status === 304;
    const response = new NextResponse(noBody ? null : payload, { status: upstream.status, headers: passHeaders });

    for (const cookie of setCookies) {
      response.headers.append('set-cookie', cookie);
    }

    return response;
  } catch {
    return NextResponse.json(
      {
        type: 'https://zoikodomains.com/problems/service_unavailable',
        title: 'SERVICE_UNAVAILABLE',
        status: 503,
        detail: 'Zoiko Domains API server is currently unreachable. Start the backend service and try again.',
      },
      {
        status: 503,
        headers: { 'Content-Type': 'application/problem+json' },
      },
    );
  }
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxyRequest(req, context);
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxyRequest(req, context);
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxyRequest(req, context);
}

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxyRequest(req, context);
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxyRequest(req, context);
}
