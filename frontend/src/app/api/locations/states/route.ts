import { NextResponse } from 'next/server';
import { State } from 'country-state-city';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const country = (searchParams.get('country') ?? '').trim().toUpperCase();

  if (!country) {
    return NextResponse.json({ states: [] });
  }

  const states = State.getStatesOfCountry(country)
    .map((s) => ({ code: s.isoCode, name: s.name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return NextResponse.json({ states });
}
