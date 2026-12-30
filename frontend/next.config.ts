import type { NextConfig } from 'next';

const isProd = process.env.NODE_ENV === 'production';
const apiOrigin = (() => {
  try {
    return process.env.NEXT_PUBLIC_API_URL ? new URL(process.env.NEXT_PUBLIC_API_URL).origin : '';
  } catch {
    return '';
  }
})();

/**
 * Content Security Policy. Scripts only from this site and Stripe (card form), no plugins,
 * no framing by other sites, forms only post here. 'unsafe-inline' for scripts is needed by
 * Next.js hydration and the theme bootstrap script; development also needs 'unsafe-eval'.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://js.stripe.com${isProd ? '' : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.stripe.com",
  "font-src 'self' data:",
  `connect-src 'self' https://api.stripe.com https://m.stripe.network${apiOrigin ? ` ${apiOrigin}` : ''}${isProd ? '' : ' ws: http://localhost:* http://127.0.0.1:*'}`,
  'frame-src https://js.stripe.com https://hooks.stripe.com',
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

/**
 * Webmail (mail.zoikodomains.com, /webmail locally): no Stripe, and https images are allowed
 * because email images load only after the reader clicks "Show images" (the server strips them
 * otherwise). Email bodies render in a sandboxed srcdoc frame that cannot run scripts.
 */
const webmailCsp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProd ? '' : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self'${apiOrigin ? ` ${apiOrigin}` : ''}${isProd ? '' : ' ws: http://localhost:* http://127.0.0.1:*'}`,
  "frame-src 'self'",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

/** Host that serves the webmail at its root in production. */
const webmailHost = process.env.WEBMAIL_HOST ?? 'mail.zoikodomains.com';

const webmailHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  // Links clicked inside an email must not tell the other site which message they came from.
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Content-Security-Policy', value: webmailCsp },
  ...(isProd ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }] : []),
];

const nextConfig: NextConfig = {
  // Lets a verification build write elsewhere so it never overwrites a running dev server's .next folder.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  compress: true,
  poweredByHeader: false,
  images: { unoptimized: true },
  transpilePackages: ['@zoiko/shared'],
  // @zoiko/shared uses NodeNext imports ('./mail.js' for mail.ts); let webpack resolve them to the .ts source.
  webpack(config) {
    config.resolve.extensionAlias = { ...config.resolve.extensionAlias, '.js': ['.ts', '.tsx', '.js'] };
    return config;
  },
  experimental: {
    optimizePackageImports: ['lucide-react', '@zoiko/shared'],
  },
  async redirects() {
    // The builder moved from /website-builder to /zalfie. Old links, bookmarks and open tabs keep working (the query string is kept).
    return [
      { source: '/website-builder', destination: '/zalfie', permanent: false },
      { source: '/website-builder/:path*', destination: '/zalfie/:path*', permanent: false },
    ];
  },
  async rewrites() {
    // mail.zoikodomains.com/ shows the webmail; everything else on that host works as usual.
    // beforeFiles: "/" is a real page (it redirects to /login), so a plain rewrite never fires.
    return {
      beforeFiles: [{ source: '/', has: [{ type: 'host', value: webmailHost }], destination: '/webmail' }],
    };
  },
  async headers() {
    return [
      // Fonts for generated websites; the sandboxed full-preview frame loads them cross-origin.
      {
        source: '/zf-fonts/:path*',
        headers: [
          { key: 'Access-Control-Allow-Origin', value: '*' },
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
      { source: '/webmail', headers: webmailHeaders },
      { source: '/webmail/:path*', headers: webmailHeaders },
      { source: '/:path*', has: [{ type: 'host', value: webmailHost }], headers: webmailHeaders },
      {
        source: '/((?!webmail).*)',
        missing: [{ type: 'host', value: webmailHost }],
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=()' },
          { key: 'Content-Security-Policy', value: csp },
          ...(isProd ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }] : []),
        ],
      },
    ];
  },
};

export default nextConfig;
