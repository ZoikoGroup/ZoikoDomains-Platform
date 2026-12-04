import { NextResponse } from 'next/server';

const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none">
  <rect width="32" height="32" rx="8" fill="#252820" />
  <rect x="8.5" y="12" width="3" height="3" rx="0.8" fill="#D8EC36" />
  <rect x="8.5" y="17.5" width="3" height="3" rx="0.8" fill="#D8EC36" />
  <path d="M16.2 9.5L13.2 22.5M22.2 9.5L19.2 22.5" stroke="#D8EC36" stroke-width="2.4" stroke-linecap="round" />
</svg>`;

export function GET() {
  return new NextResponse(ICON_SVG, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml',
      'Cache-Control': 'public, max-age=86400',
    },
  });
}
