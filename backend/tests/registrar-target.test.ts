import { describe, expect, it } from 'vitest';
import { isLiveOpenproviderUrl, registrarTargetProblem } from '../src/registrar/target.js';

const SANDBOX = 'https://api.sandbox.openprovider.nl/v1';
const LIVE = 'https://api.openprovider.eu/v1';

describe('registrar target guard', () => {
  it('always allows the sandbox and the fake registrar', () => {
    expect(registrarTargetProblem({ adapter: 'openprovider', apiUrl: SANDBOX, allowLive: false })).toBeNull();
    expect(registrarTargetProblem({ adapter: 'fake', apiUrl: 'nonsense', allowLive: false })).toBeNull();
    expect(isLiveOpenproviderUrl(SANDBOX)).toBe(false);
  });

  it('allows live only with the explicit switch', () => {
    expect(registrarTargetProblem({ adapter: 'openprovider', apiUrl: LIVE, allowLive: false })).toMatch(/OPENPROVIDER_ALLOW_LIVE/);
    expect(registrarTargetProblem({ adapter: 'openprovider', apiUrl: LIVE, allowLive: true })).toBeNull();
    expect(isLiveOpenproviderUrl(LIVE)).toBe(true);
  });

  it('refuses any other URL, even with the switch on', () => {
    for (const url of ['https://api.openprovider.eu.evil.com/v1', 'https://api.openprovider.nl/v1', 'not a url']) {
      expect(registrarTargetProblem({ adapter: 'openprovider', apiUrl: url, allowLive: true })).not.toBeNull();
    }
  });
});
