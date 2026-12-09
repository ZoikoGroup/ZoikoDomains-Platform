import { currencyForCountry } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { FakeRegistrarAdapter } from '../src/registrar/fake.js';
import { AuthService } from '../src/services/auth-service.js';
import { DomainService } from '../src/services/domain-service.js';
import { countryFromHeaders } from '../src/services/geo.js';
import { MemoryStore } from '../src/store/memory.js';

function setup() {
  const store = new MemoryStore();
  const app = buildApp(new DomainService(store, new FakeRegistrarAdapter()), new AuthService(store, { exposeDevPreviewOtp: true }), { store });
  return { app, store };
}

const PHONES: Record<string, { dial: string; phone: string; postal: string; city: string; state: string }> = {
  US: { dial: '+1', phone: '4155551234', postal: '94105', city: 'San Francisco', state: 'CA' },
  IN: { dial: '+91', phone: '9876543210', postal: '560001', city: 'Bengaluru', state: 'Karnataka' },
  GB: { dial: '+44', phone: '7911123456', postal: 'SW1A 1AA', city: 'London', state: 'England' },
  DE: { dial: '+49', phone: '15123456789', postal: '10115', city: 'Berlin', state: 'Berlin' },
};

function profileFor(country: string) {
  const p = PHONES[country]!;
  return {
    accountType: 'personal', country, phoneCountryCode: country, phoneDialCode: p.dial, phoneNumber: p.phone,
    addressLine1: '1 Main Street', city: p.city, stateRegion: p.state, postalCode: p.postal,
  };
}

async function signUp(app: ReturnType<typeof buildApp>, email: string, country: string) {
  const res = await app.inject({
    method: 'POST', url: '/v1/auth/signup',
    payload: { account: { firstName: 'Cur', lastName: 'Test', email, password: 'StrongPassword1!' }, profile: { ...profileFor(country), acceptedTerms: true } },
  });
  expect(res.statusCode, res.body).toBeLessThan(300);
  const verify = await app.inject({ method: 'POST', url: '/v1/auth/signup/verify-otp', payload: { email, code: res.json().devPreviewCode } });
  const raw = verify.headers['set-cookie'];
  const cookie = (Array.isArray(raw) ? raw[0]! : String(raw)).split(';')[0]!;
  await app.inject({ method: 'POST', url: '/v1/auth/signup/complete', headers: { cookie }, payload: { twoFactorEnabled: false } });
  return cookie;
}

const me = async (app: ReturnType<typeof buildApp>, cookie: string) =>
  (await app.inject({ method: 'GET', url: '/v1/auth/me', headers: { cookie } })).json().user;

async function stepUp(app: ReturnType<typeof buildApp>, cookie: string): Promise<string> {
  const { devPreviewCode } = (await app.inject({ method: 'POST', url: '/v1/auth/step-up/request-otp', headers: { cookie } })).json();
  const verify = await app.inject({ method: 'POST', url: '/v1/auth/step-up/verify', headers: { cookie }, payload: { method: 'email_otp', code: devPreviewCode } });
  if (verify.statusCode !== 200) throw new Error(`step-up ${verify.statusCode} ${verify.body}`);
  const raw = verify.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : [String(raw)];
  return `${cookie}; ${list.find((c) => c.startsWith('zoiko_stepup='))!.split(';')[0]}`;
}

const saveProfile = async (app: ReturnType<typeof buildApp>, cookie: string, country: string, defaultCurrency?: string) =>
  app.inject({
    method: 'PATCH', url: '/v1/auth/profile', headers: { cookie: await stepUp(app, cookie) },
    payload: { firstName: 'Cur', lastName: 'Test', ...profileFor(country), ...(defaultCurrency ? { defaultCurrency } : {}) },
  });

describe('display currency defaults', () => {
  it('maps countries to their currency, USD otherwise', () => {
    expect(currencyForCountry('IN')).toBe('INR');
    expect(currencyForCountry('gb')).toBe('GBP');
    expect(currencyForCountry('DE')).toBe('EUR');
    expect(currencyForCountry('CA')).toBe('CAD');
    expect(currencyForCountry('AU')).toBe('AUD');
    expect(currencyForCountry('JP')).toBe('USD');
    expect(currencyForCountry('')).toBe('USD');
    expect(currencyForCountry(null)).toBe('USD');
  });

  it('sets the currency from the signup country', async () => {
    const { app } = setup();
    expect((await me(app, await signUp(app, 'in@example.com', 'IN'))).defaultCurrency).toBe('INR');
    expect((await me(app, await signUp(app, 'us@example.com', 'US'))).defaultCurrency).toBe('USD');
    expect((await me(app, await signUp(app, 'de@example.com', 'DE'))).defaultCurrency).toBe('EUR');
  });

  it('follows a country change, but keeps a currency the customer chose', async () => {
    const { app } = setup();
    const cookie = await signUp(app, 'mover@example.com', 'IN');

    expect((await saveProfile(app, cookie, 'GB', 'INR')).statusCode).toBe(200); // currency untouched in the form
    expect((await me(app, cookie)).defaultCurrency).toBe('GBP');

    expect((await saveProfile(app, cookie, 'GB', 'USD')).statusCode).toBe(200); // deliberate choice
    expect((await me(app, cookie)).defaultCurrency).toBe('USD');

    expect((await saveProfile(app, cookie, 'DE', 'USD')).statusCode).toBe(200); // chosen USD is kept on moving
    expect((await me(app, cookie)).defaultCurrency).toBe('USD');
  });

  it('reads the visitor country from edge headers and ignores unknown values', async () => {
    expect(countryFromHeaders({ 'cf-ipcountry': 'in' })).toBe('IN');
    expect(countryFromHeaders({ 'x-vercel-ip-country': 'GB' })).toBe('GB');
    expect(countryFromHeaders({ 'cf-ipcountry': 'XX' })).toBeNull();
    expect(countryFromHeaders({ 'cf-ipcountry': 'T1' })).toBeNull();
    expect(countryFromHeaders({ 'x-geo-country': '<script>' })).toBeNull();

    const { app } = setup();
    const geo = await app.inject({ method: 'GET', url: '/v1/geo', headers: { 'cf-ipcountry': 'AU' } });
    expect(geo.json()).toEqual({ country: 'AU', currency: 'AUD', source: 'header' });
    const none = await app.inject({ method: 'GET', url: '/v1/geo' });
    expect(none.json()).toEqual({ country: null, currency: 'USD', source: 'none' });
  });
});
