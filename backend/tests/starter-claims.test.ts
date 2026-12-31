import { describe, expect, it, vi } from 'vitest';
import { inventedClaims, inventedPerson } from '../src/services/starter-claims.js';

describe('claims the AI cannot know', () => {
  const cases: Array<[string, boolean]> = [
    ['Monday-Friday: 7 am – 6 pm / Saturday: 8 am – 4 pm / Sunday: Closed', true],
    ['Sunday: Closed', true],
    ['Open daily from 9:30', true],
    ['Sourdough loaf $5, croissant £2.50', true],
    ['10+ Years of Baking Experience', true],
    ['Baking in Leeds since 1998', true],
    ['200+ custom cakes completed', true],
    ['We guarantee 100% satisfaction', true],
    ['An award-winning team', true],
    ['Call us on +44 113 496 0000', true],
    ['Free delivery on every order', true],
    ['We bake sourdough, pastries and cakes every morning.', false],
    ['Get in touch for the latest opening hours and prices.', false],
    ['Slow-fermented for 24 hours', false],
    ['Three simple steps from first message to finished work.', false],
  ];
  for (const [text, bad] of cases) {
    it(`${bad ? 'flags' : 'allows'}: ${text}`, () => {
      expect(inventedClaims(text, 'A bakery in Leeds').length > 0).toBe(bad);
    });
  }
  it('allows a fact the customer gave, in any spacing or case', () => {
    expect(inventedClaims('Open 7 AM – 6 PM, Monday-Friday', 'we are open monday-friday, 7 am – 6 pm')).toEqual([]);
    expect(inventedClaims('Since 1998', 'we started in leeds since 1998')).toEqual([]);
    expect(inventedClaims('Cakes from £30', 'prices: cakes from £30')).toEqual([]);
  });
  it('knows a named reviewer only when the customer named them', () => {
    expect(inventedPerson('Emily R.', 'a bakery in Leeds')).toBe(true);
    expect(inventedPerson('Maria', 'add a testimonial from Maria')).toBe(false);
    expect(inventedPerson('Customer name', '')).toBe(false);
  });
});
