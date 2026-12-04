import { NextResponse } from 'next/server';
import { City, State } from 'country-state-city';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const country = (searchParams.get('country') ?? '').trim().toUpperCase();
  const stateParam = (searchParams.get('state') ?? '').trim();

  if (!country) {
    return NextResponse.json({ cities: [] });
  }

  let stateCode = stateParam;
  if (stateParam) {
    const states = State.getStatesOfCountry(country);
    const matched = states.find(
      (s) =>
        s.isoCode.toUpperCase() === stateParam.toUpperCase() ||
        s.name.toLowerCase() === stateParam.toLowerCase(),
    );
    if (matched) {
      stateCode = matched.isoCode;
    }
  }

  const rawCities = stateCode
    ? City.getCitiesOfState(country, stateCode)
    : City.getCitiesOfCountry(country) ?? [];

  // Deduplicate by city name while keeping sorted order
  const seen = new Set<string>();
  const cities: { name: string }[] = [];
  for (const c of rawCities) {
    if (!seen.has(c.name)) {
      seen.add(c.name);
      cities.push({ name: c.name });
    }
  }
  cities.sort((a, b) => a.name.localeCompare(b.name));

  return NextResponse.json({ cities });
}
