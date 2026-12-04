import { NextResponse } from 'next/server';

const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none">
  <rect width="32" height="32" rx="8" fill="#062038" />
  <path d="M9 10H23L10.5 22H23" stroke="#FFFFFF" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round" />
  <path d="M8.5 26.2C13.5 24.9 18.5 24.9 23.5 26.2" stroke="#F2B544" stroke-width="2" stroke-linecap="round" />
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
