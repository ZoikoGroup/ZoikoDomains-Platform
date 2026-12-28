import {
  starterIntakeQuestions,
  type StarterIntake,
  type StarterIntakeKey,
  type StarterPageCategory,
} from '@zoiko/shared';

/**
 * State of the guided questions shown before the first build. Pure functions, so the rules
 * (what "Decide for me" does, what is sent) can be tested without a browser.
 */

export interface IntakeFieldState {
  value: string;
  /** The customer pressed "Decide for me" for this question. */
  decided: boolean;
}

export interface IntakeContactState {
  phone: string;
  address: string;
  hours: string;
}

export interface IntakeFormState {
  fields: Partial<Record<StarterIntakeKey, IntakeFieldState>>;
  contact: IntakeContactState;
}

export const INTAKE_ANSWER_MAX = 200;
const CONTACT_MAX = { phone: 40, address: 160, hours: 160 } as const;

export function emptyIntakeForm(): IntakeFormState {
  return { fields: {}, contact: { phone: '', address: '', hours: '' } };
}

/** The server accepts plain text only: no angle brackets and no control characters. */
export function cleanIntakeText(text: string, max: number): string {
  return text.replace(/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max);
}

/** Typing an answer cancels "Decide for me" for that question. */
export function setFieldValue(form: IntakeFormState, key: StarterIntakeKey, value: string): IntakeFormState {
  return { ...form, fields: { ...form.fields, [key]: { value: cleanIntakeText(value, INTAKE_ANSWER_MAX), decided: false } } };
}

/** "Decide for me" on one question, pressed again to go back to typing. */
export function toggleDecided(form: IntakeFormState, key: StarterIntakeKey): IntakeFormState {
  const now = form.fields[key]?.decided ?? false;
  return { ...form, fields: { ...form.fields, [key]: { value: '', decided: !now } } };
}

export function setContactValue(form: IntakeFormState, field: keyof IntakeContactState, value: string): IntakeFormState {
  return { ...form, contact: { ...form.contact, [field]: cleanIntakeText(value, CONTACT_MAX[field]) } };
}

/** "Decide everything for me": every question of this website type is left to the builder. */
export function decideEverything(category: StarterPageCategory, form: IntakeFormState): IntakeFormState {
  const fields: IntakeFormState['fields'] = {};
  for (const q of starterIntakeQuestions(category)) fields[q.key] = { value: '', decided: true };
  return { ...form, fields };
}

/**
 * What is sent to the server. A question that was skipped or left empty counts as "decided",
 * so nothing blocks the build and the builder knows it may choose.
 */
export function buildIntake(category: StarterPageCategory, form: IntakeFormState): StarterIntake {
  const answers = starterIntakeQuestions(category).map((q) => {
    const f = form.fields[q.key];
    const value = f && !f.decided ? f.value.trim() : '';
    return { key: q.key, value, source: value ? ('customer' as const) : ('decided' as const) };
  });
  const phone = form.contact.phone.trim();
  const address = form.contact.address.trim();
  const hours = form.contact.hours.trim();
  return {
    version: 1,
    answers,
    ...(phone || address || hours ? { contact: { phone, address, hours } } : {}),
  };
}

/**
 * A name typed on the last step wins over "Decide for me" on the questions step, so the builder
 * never replaces a name the customer actually wrote.
 */
export function withTypedName(intake: StarterIntake, typedName: string): StarterIntake {
  const name = cleanIntakeText(typedName, INTAKE_ANSWER_MAX).trim();
  if (!name) return intake;
  const answers = intake.answers.map((a) => (a.key === 'name' ? { ...a, value: name, source: 'customer' as const } : a));
  return { ...intake, answers };
}

/** The business name the customer typed, or '' when it was left for the builder to decide. */
export function nameFromForm(form: IntakeFormState): string {
  const f = form.fields.name;
  return f && !f.decided ? f.value.trim() : '';
}
