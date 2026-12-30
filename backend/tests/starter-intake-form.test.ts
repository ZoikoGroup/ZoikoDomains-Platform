// The guided questions' form rules (frontend/src/features/builder/intake.ts), tested without a browser.
import { StarterIntakeBrandingSchema, StarterIntakeSchema, STARTER_DESIGN_PRESET_IDS, starterIntakeQuestions } from '@zoiko/shared';
import { describe, expect, it } from 'vitest';
import {
  brandingForIntake,
  addGalleryImage,
  setContactForm,
  setTone,
  togglePage,
  addService,
  addTestimonial,
  buildIntake,
  decideContent,
  removeService,
  setContentText,
  setService,
  setSocialLink,
  setTestimonial,
  cleanIntakeText,
  decideBranding,
  decideEverything,
  decideQuestions,
  emptyIntakeForm,
  nameFromForm,
  setBrandingValue,
  setContactValue,
  setFieldValue,
  toggleBrandingDecided,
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

// A 1x1 PNG, small enough to pass the image check.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('the brand step: data contract', () => {
  it('accepts an empty brand and a full one', () => {
    expect(StarterIntakeBrandingSchema.safeParse({}).success).toBe(true);
    expect(StarterIntakeBrandingSchema.parse({}).primary).toBe('');
    const full = {
      primary: '#0a7c78', secondary: '#f59e0b', highlight: '#ec4899', scheme: 'dark', radius: 'round',
      headingFont: 'playfair', bodyFont: 'inter', presetId: STARTER_DESIGN_PRESET_IDS[0], logoDataUrl: PNG, faviconDataUrl: PNG,
    };
    expect(StarterIntakeBrandingSchema.safeParse(full).success).toBe(true);
  });

  it('refuses values the design system does not know', () => {
    for (const bad of [
      { primary: 'teal' }, { primary: '#12345' }, { scheme: 'sepia' }, { radius: 'pill' },
      { headingFont: 'comic' }, { presetId: 'made-up' }, { logoDataUrl: 'https://x.test/a.png' }, { logoDataUrl: 'data:image/svg+xml;base64,AAAA' },
    ]) {
      expect(StarterIntakeBrandingSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('keeps the existing intake valid with or without a brand', () => {
    expect(StarterIntakeSchema.safeParse({ version: 1, answers: [] }).success).toBe(true);
    expect(StarterIntakeSchema.safeParse({ version: 1, answers: [], branding: { primary: '#112233' } }).success).toBe(true);
  });
});

describe('the brand step: form state', () => {
  it('sends no brand when nothing was chosen, so nothing changes for anyone who skips it', () => {
    expect(buildIntake('business', emptyIntakeForm()).branding).toBeUndefined();
    expect(buildIntake('business', decideEverything('business', emptyIntakeForm())).branding).toBeUndefined();
    expect(buildIntake('business', decideBranding(emptyIntakeForm())).branding).toBeUndefined();
  });

  it('sends what was chosen, and only that', () => {
    let f = setBrandingValue(emptyIntakeForm(), 'primary', '#0A7C78');
    f = setBrandingValue(f, 'scheme', 'dark');
    f = setBrandingValue(f, 'headingFont', 'playfair');
    f = setBrandingValue(f, 'logoDataUrl', PNG);
    const intake = buildIntake('business', f);
    expect(intake.branding).toEqual({
      primary: '#0a7c78', secondary: '', highlight: '', scheme: 'dark', radius: '', headingFont: 'playfair', bodyFont: '', presetId: '', logoDataUrl: PNG, faviconDataUrl: '',
    });
    expect(StarterIntakeSchema.safeParse(intake).success).toBe(true);
  });

  it('"Decide for me" on a field empties it, and choosing again cancels it', () => {
    let f = setBrandingValue(emptyIntakeForm(), 'radius', 'round');
    f = toggleBrandingDecided(f, 'radius');
    expect(f.branding.radius).toEqual({ value: '', decided: true });
    expect(buildIntake('business', f).branding).toBeUndefined();
    f = setBrandingValue(f, 'radius', 'sharp');
    expect(f.branding.radius).toEqual({ value: 'sharp', decided: false });
    f = toggleBrandingDecided(toggleBrandingDecided(f, 'radius'), 'radius');
    expect(f.branding.radius.decided).toBe(false);
  });

  it('"Decide everything for me" also leaves the whole look to the builder', () => {
    let f = setBrandingValue(emptyIntakeForm(), 'primary', '#112233');
    f = decideEverything('business', f);
    expect(Object.values(f.branding).every((x) => x.decided && x.value === '')).toBe(true);
    expect(buildIntake('business', f).branding).toBeUndefined();
  });

  it('never sends a value the server would refuse', () => {
    let f = setBrandingValue(emptyIntakeForm(), 'primary', '#0a7'); // half typed
    f = setBrandingValue(f, 'secondary', 'red');
    f = setBrandingValue(f, 'bodyFont', 'comic');
    f = setBrandingValue(f, 'presetId', 'made-up');
    f = setBrandingValue(f, 'logoDataUrl', 'https://x.test/a.png');
    f = setBrandingValue(f, 'highlight', '#ec4899');
    const brand = brandingForIntake(f.branding);
    expect(brand).toEqual({ primary: '', secondary: '', highlight: '#ec4899', scheme: '', radius: '', headingFont: '', bodyFont: '', presetId: '', logoDataUrl: '', faviconDataUrl: '' });
    expect(StarterIntakeSchema.safeParse(buildIntake('business', f)).success).toBe(true);
  });

  it('keeps colours short while typing', () => {
    expect(setBrandingValue(emptyIntakeForm(), 'primary', 'zz#0a7c78ff99').branding.primary.value).toBe('#0a7c78');
  });
});

describe('deciding step by step', () => {
  it('"Decide everything" on the questions step leaves the look for the next step', () => {
    let f = setBrandingValue(emptyIntakeForm(), 'primary', '#112233');
    f = decideQuestions('business', f);
    expect(buildIntake('business', f).answers.every((a) => a.source === 'decided')).toBe(true);
    expect(f.branding.primary).toEqual({ value: '#112233', decided: false });
    expect(buildIntake('business', f).branding?.primary).toBe('#112233');
  });
});

describe('content step: form state', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  it('sends nothing for an untouched step', () => {
    const i = buildIntake('business', emptyIntakeForm());
    expect(i.content).toBeUndefined();
    expect(i.links).toBeUndefined();
  });
  it('drops half-filled rows and keeps real ones', () => {
    let f = emptyIntakeForm();
    f = addService(addService(f));
    f = setService(f, 0, 'title', ' Bath ');
    f = setService(f, 1, 'body', 'no name, so dropped');
    f = addTestimonial(addTestimonial(f));
    f = setTestimonial(f, 0, 'quote', 'Lovely');
    f = setTestimonial(f, 1, 'name', 'no words');
    const c = buildIntake('business', f).content!;
    expect(c.services).toEqual([{ title: 'Bath', body: '' }]);
    expect(c.testimonials).toEqual([{ quote: 'Lovely', name: '' }]);
    expect(StarterIntakeSchema.safeParse(buildIntake('business', f)).success).toBe(true);
  });
  it('cleans text, caps rows, and only takes allowed photos', () => {
    let f = setContentText(emptyIntakeForm(), 'tagline', '<b>Hi</b>' + 'x'.repeat(200));
    expect(f.content.tagline.length).toBe(140);
    expect(f.content.tagline).not.toContain('<');
    for (let n = 0; n < 12; n++) f = addService(f);
    expect(f.content.services).toHaveLength(8);
    expect(addGalleryImage(emptyIntakeForm(), 'data:image/svg+xml;base64,AAAA').content.gallery).toEqual([]);
    expect(addGalleryImage(emptyIntakeForm(), PNG).content.gallery).toEqual([PNG]);
    expect(removeService(addService(emptyIntakeForm()), 0).content.services).toEqual([]);
  });
  it('sends social links that were typed', () => {
    const i = buildIntake('business', setSocialLink(emptyIntakeForm(), 'instagram', ' @paws '));
    expect(i.links).toMatchObject({ instagram: '@paws', facebook: '' });
    expect(StarterIntakeSchema.safeParse(i).success).toBe(true);
  });
  it('"Decide everything" clears the step and the whole-wizard version clears it too', () => {
    let f = setContentText(emptyIntakeForm(), 'tagline', 'Hello');
    expect(buildIntake('business', decideContent(f)).content).toBeUndefined();
    expect(buildIntake('business', decideEverything('business', f)).content).toBeUndefined();
  });
});

describe('finish step: form state', () => {
  it('sends nothing when untouched', () => {
    expect(buildIntake('business', emptyIntakeForm()).finish).toBeUndefined();
  });
  it('ticks pages in a steady order, toggles the form and tone, and returns to "decide for me"', () => {
    let f = togglePage(togglePage(emptyIntakeForm(), 'blog'), 'about');
    expect(f.finish.pages).toEqual(['about', 'blog']);
    f = togglePage(f, 'about');
    expect(f.finish.pages).toEqual(['blog']);
    f = setContactForm(f, 'on');
    expect(f.finish.contactForm).toBe('on');
    expect(setContactForm(f, 'on').finish.contactForm).toBe('');
    f = setTone(f, 'calm');
    const i = buildIntake('business', f);
    expect(i.finish).toEqual({ pages: ['blog'], contactForm: 'on', tone: 'calm' });
    expect(StarterIntakeSchema.safeParse(i).success).toBe(true);
    expect(setTone(f, 'calm').finish.tone).toBe('');
    expect(buildIntake('business', decideEverything('business', f)).finish).toBeUndefined();
  });
});
