// The guided questions' form rules (frontend/src/features/builder/intake.ts), tested without a browser.
import { StarterIntakeSchema, starterIntakeQuestions } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import {
  buildIntake,
  cleanIntakeText,
  decideEverything,
  emptyIntakeForm,
  nameFromForm,
  setContactValue,
  setFieldValue,
  toggleDecided,
  withTypedName,
} from '../../frontend/src/features/builder/intake.js';

describe('typing and "Decide for me"', () => {
  it('records what the customer types', () => {
    const f = setFieldValue(emptyIntakeForm(), 'location', ' Leeds, UK ');
    expect(f.fields.location).toEqual({ value: ' Leeds, UK ', decided: false });
    expect(buildIntake('business', f).answers.find((a) => a.key === 'location')).toEqual({ key: 'location', value: 'Leeds, UK', source: 'customer' });
  });

  it('"Decide for me" empties the answer, and pressing it again goes back to typing', () => {
    let f = setFieldValue(emptyIntakeForm(), 'audience', 'busy dog owners');
    f = toggleDecided(f, 'audience');
    expect(f.fields.audience).toEqual({ value: '', decided: true });
    expect(buildIntake('business', f).answers.find((a) => a.key === 'audience')).toEqual({ key: 'audience', value: '', source: 'decided' });
    f = toggleDecided(f, 'audience');
    expect(f.fields.audience!.decided).toBe(false);
  });

  it('typing after "Decide for me" cancels it', () => {
    const f = setFieldValue(toggleDecided(emptyIntakeForm(), 'goal'), 'goal', 'Get calls');
    expect(f.fields.goal).toEqual({ value: 'Get calls', decided: false });
  });

  it('"Decide everything for me" leaves every question of the type to the builder', () => {
    for (const category of ['business', 'portfolio', 'blog', 'coming_soon'] as const) {
      const intake = buildIntake(category, decideEverything(category, emptyIntakeForm()));
      expect(intake.answers).toHaveLength(starterIntakeQuestions(category).length);
      expect(intake.answers.every((a) => a.source === 'decided' && a.value === ''), category).toBe(true);
    }
  });

  it('counts a question that was never touched as decided, so nothing blocks the build', () => {
    const intake = buildIntake('business', emptyIntakeForm());
    expect(intake.answers).toHaveLength(4);
    expect(intake.answers.every((a) => a.source === 'decided')).toBe(true);
  });

  it('only asks the questions of the chosen website type', () => {
    const intake = buildIntake('coming_soon', emptyIntakeForm());
    expect(intake.answers.map((a) => a.key)).toEqual(['name', 'focus', 'launch', 'goal']);
  });
});

describe('what is sent', () => {
  it('always passes the server schema, including with typed, decided and contact values', () => {
    let f = setFieldValue(emptyIntakeForm(), 'name', 'Paws and Polish');
    f = toggleDecided(f, 'location');
    f = setFieldValue(f, 'goal', 'Get bookings');
    f = setContactValue(f, 'phone', '+44 113 496 0000');
    f = setContactValue(f, 'hours', 'Mon–Fri 9am–6pm');
    const intake = buildIntake('business', f);
    expect(StarterIntakeSchema.safeParse(intake).success).toBe(true);
    expect(intake.contact).toEqual({ phone: '+44 113 496 0000', address: '', hours: 'Mon–Fri 9am–6pm' });
  });

  it('leaves contact details out when none were entered', () => {
    expect(buildIntake('business', emptyIntakeForm()).contact).toBeUndefined();
  });

  it('removes characters the server would refuse, and stops at the length limits', () => {
    expect(cleanIntakeText('a<b>c\u0007d', 50)).toBe('abcd');
    const f = setFieldValue(emptyIntakeForm(), 'focus', 'x'.repeat(500));
    expect(f.fields.focus!.value).toHaveLength(200);
    expect(setContactValue(emptyIntakeForm(), 'phone', '1'.repeat(100)).contact.phone).toHaveLength(40);
    expect(StarterIntakeSchema.safeParse(buildIntake('portfolio', setFieldValue(emptyIntakeForm(), 'focus', '<script>x</script>'))).success).toBe(true);
  });
});

describe('the business name', () => {
  it('is empty when the customer left it to the builder', () => {
    expect(nameFromForm(toggleDecided(emptyIntakeForm(), 'name'))).toBe('');
    expect(nameFromForm(emptyIntakeForm())).toBe('');
    expect(nameFromForm(setFieldValue(emptyIntakeForm(), 'name', '  Paws and Polish '))).toBe('Paws and Polish');
  });

  it('a name typed on the last step wins over "Decide for me"', () => {
    const decided = buildIntake('business', decideEverything('business', emptyIntakeForm()));
    const typed = withTypedName(decided, '  Happy Tails ');
    expect(typed.answers.find((a) => a.key === 'name')).toEqual({ key: 'name', value: 'Happy Tails', source: 'customer' });
    expect(typed.answers.find((a) => a.key === 'goal')!.source).toBe('decided');
    expect(withTypedName(decided, '   ')).toBe(decided);
  });
});
