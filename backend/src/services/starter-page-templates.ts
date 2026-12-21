import type { StarterPageCategory, StarterPageContent } from '@zoiko/shared';

/** Icons the page renderer can draw. The AI reply may only use these. */
export const STARTER_ICONS = [
  'star', 'heart', 'clock', 'map', 'mail', 'phone', 'book', 'camera', 'cart', 'leaf', 'shield', 'users', 'spark',
  'code', 'briefcase', 'award', 'globe', 'rocket', 'layers', 'zap', 'compass', 'palette', 'check', 'laptop', 'graduation', 'message', 'trending',
  'video', 'music', 'mic', 'coffee', 'home', 'building', 'calendar', 'tag', 'gift', 'trophy', 'target', 'sun', 'cloud', 'lock', 'smile', 'share',
  'bell', 'bookmark', 'flame', 'key', 'moon', 'pen', 'pin', 'play', 'search', 'settings', 'sliders', 'smartphone', 'truck', 'umbrella', 'wallet', 'wrench',
  'activity', 'anchor', 'aperture', 'archive', 'battery', 'box', 'car', 'clipboard', 'cpu', 'creditCard', 'crown', 'database', 'dollar', 'download', 'droplet', 'eye', 'feather', 'film', 'flag', 'folder', 'gem', 'headphones', 'hourglass', 'inbox', 'link', 'mapPin', 'medal', 'monitor', 'navigation', 'package', 'paperclip', 'percent', 'pieChart', 'plane', 'printer', 'radio', 'rss', 'scissors', 'send', 'server', 'shoppingBag',
] as const;

const ACCENT_NAMES: Record<string, string> = {
  teal: '#0a7c78', green: '#15803d', lime: '#65a30d', blue: '#1d4ed8', navy: '#1e3a8a', purple: '#7e22ce',
  pink: '#be185d', red: '#b91c1c', orange: '#c2410c', gold: '#a16207', black: '#171717', grey: '#525252', gray: '#525252',
};
export const DEFAULT_ACCENT = '#0a7c78';

/** A #RRGGBB colour, or a plain colour name, found in what the customer typed; null when there is none. */
export function findAccent(text?: string | null): string | null {
  const t = (text ?? '').toLowerCase();
  const hex = t.match(/#[0-9a-f]{6}\b/);
  if (hex) return hex[0];
  // The colour word written first wins, so "navy blue" is navy, not blue.
  let best: { at: number; value: string } | null = null;
  for (const [name, value] of Object.entries(ACCENT_NAMES)) {
    const at = t.search(new RegExp(`\\b${name}\\b`));
    if (at >= 0 && (!best || at < best.at)) best = { at, value };
  }
  return best?.value ?? null;
}

export const accentFromPreference = (text?: string | null): string => findAccent(text) ?? DEFAULT_ACCENT;

interface TemplateText {
  headline: (name: string) => string;
  tagline: string;
  description: string;
  cta: string;
  sections: Array<{ title: string; body: string; icon: (typeof STARTER_ICONS)[number] }>;
}

/** Ready-made text for each category: what a visitor sees when no AI text is available. */
const TEMPLATES: Record<StarterPageCategory, TemplateText> = {
  business: {
    headline: (n) => `Welcome to ${n}`,
    tagline: 'Friendly, reliable service you can count on.',
    description: 'We help customers get things done with clear advice, fair prices and a personal touch. Get in touch to find out how we can help.',
    cta: 'Get in touch',
    sections: [
      { title: 'What we do', body: 'Tell visitors about the services you offer and who they are for.', icon: 'star' },
      { title: 'Why choose us', body: 'Share what makes your business different: experience, quality or care.', icon: 'shield' },
      { title: 'Talk to us', body: 'Send a message and we will reply as soon as we can.', icon: 'mail' },
    ],
  },
  blog: {
    headline: (n) => `${n}: stories and ideas`,
    tagline: 'Thoughts, tips and things worth reading.',
    description: 'A place to share what we are learning. New posts are on their way. Check back soon.',
    cta: 'Read the latest',
    sections: [
      { title: 'Latest posts', body: 'Your newest articles will appear here.', icon: 'book' },
      { title: 'Topics', body: 'Group your writing into topics so readers can find what they like.', icon: 'star' },
      { title: 'About the author', body: 'Say a little about who writes here and why.', icon: 'users' },
    ],
  },
  portfolio: {
    headline: (n) => `${n}: selected work`,
    tagline: 'A look at what I make and how I work.',
    description: 'Here are some projects I am proud of. If you like what you see, I would love to hear about yours.',
    cta: 'Work with me',
    sections: [
      { title: 'Selected projects', body: 'Show your best work with a short note on each one.', icon: 'camera' },
      { title: 'Skills', body: 'List the things you do best.', icon: 'spark' },
      { title: 'Contact', body: 'Tell people how to reach you about new projects.', icon: 'mail' },
    ],
  },
  store: {
    headline: (n) => `Shop ${n}`,
    tagline: 'Good things, carefully chosen.',
    description: 'Take a look at what we sell and get in touch to find out how to order.',
    cta: 'Ask about ordering',
    sections: [
      { title: 'Featured products', body: 'Show a few of your most popular items here.', icon: 'cart' },
      { title: 'Delivery and returns', body: 'Explain how orders are delivered and how returns work.', icon: 'shield' },
      { title: 'Questions?', body: 'Our team is happy to help before and after you buy.', icon: 'mail' },
    ],
  },
  agency: {
    headline: (n) => `${n}: ideas that move you forward`,
    tagline: 'A small team doing careful work for clients we like.',
    description: 'We plan, design and deliver work that helps our clients grow. Tell us what you are aiming for.',
    cta: 'Start a project',
    sections: [
      { title: 'Services', body: 'List the kinds of work your team takes on.', icon: 'spark' },
      { title: 'How we work', body: 'Explain your process in a few clear steps.', icon: 'users' },
      { title: 'Recent clients', body: 'Mention a few clients and what you did for them.', icon: 'star' },
    ],
  },
  restaurant: {
    headline: (n) => `Welcome to ${n}`,
    tagline: 'Good food, warm welcome.',
    description: 'Come and enjoy a meal with us. Take a look at what is on the menu and when we are open.',
    cta: 'Find us',
    sections: [
      { title: 'Menu highlights', body: 'Show a few dishes your guests love.', icon: 'heart' },
      { title: 'Opening hours', body: 'Add the days and times you are open.', icon: 'clock' },
      { title: 'Find us', body: 'Add your address and how to book a table.', icon: 'map' },
    ],
  },
  healthcare: {
    headline: (n) => `${n}: care you can trust`,
    tagline: 'Caring for you and your family.',
    description: 'We provide friendly, professional care in a calm setting. Contact us to ask a question or arrange a visit.',
    cta: 'Contact the clinic',
    sections: [
      { title: 'Our services', body: 'List the treatments and services you provide.', icon: 'heart' },
      { title: 'Opening hours', body: 'Add the days and times you are open.', icon: 'clock' },
      { title: 'Visit us', body: 'Add your address and how to make an appointment.', icon: 'map' },
    ],
  },
  education: {
    headline: (n) => `${n}: learn with confidence`,
    tagline: 'Clear teaching and steady progress.',
    description: 'Whether you are starting out or building on what you know, we will help you reach your goals at your own pace.',
    cta: 'Ask about lessons',
    sections: [
      { title: 'What you will learn', body: 'Describe your courses or sessions in a few lines.', icon: 'book' },
      { title: 'How it works', body: 'Explain how lessons are held and how often.', icon: 'clock' },
      { title: 'About your teacher', body: 'Say who you are and why you teach.', icon: 'users' },
    ],
  },
  coming_soon: {
    headline: (n) => `${n} is coming soon`,
    tagline: 'Something new is on its way.',
    description: 'We are putting the finishing touches on our website. Please check back soon.',
    cta: 'Stay in touch',
    sections: [
      { title: 'What is coming', body: 'Give visitors a hint of what to expect.', icon: 'spark' },
      { title: 'Launch date', body: 'Tell people roughly when to come back.', icon: 'clock' },
      { title: 'Contact', body: 'Let people know how to reach you in the meantime.', icon: 'mail' },
    ],
  },
};

/** A complete starter page for a category. It needs no AI, and is what the AI limits fall back to. */
export function templateContent(
  category: StarterPageCategory,
  input: { siteTitle: string; description?: string | null; colorPreference?: string | null },
): StarterPageContent {
  const t = TEMPLATES[category];
  const custom = input.description?.trim();
  return {
    category,
    siteTitle: input.siteTitle,
    headline: t.headline(input.siteTitle).slice(0, 120),
    tagline: t.tagline,
    // The customer's own description is used as written; the template wording fills the gap.
    description: (custom && custom.length >= 10 ? custom : t.description).slice(0, 1000),
    contactEmail: null,
    ctaLabel: t.cta,
    ctaUrl: '#contact',
    themePreset: 'teal',
    accentColor: accentFromPreference(input.colorPreference),
    sections: t.sections.map((s) => ({ ...s })),
  };
}
