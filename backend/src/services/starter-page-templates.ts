import type { StarterPageCategory, StarterPageContent, StarterPageSection } from '@zoiko/shared';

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

type Icon = (typeof STARTER_ICONS)[number];
type TemplateSection = StarterPageSection & { icon: Icon };

const H = (title: string, body: string): TemplateSection => ({ title, body, icon: 'spark', kind: 'heading' });
const D = (): TemplateSection => ({ title: 'Divider', body: '', icon: 'star', kind: 'divider' });
/** Figures, prices and reviews are placeholders ("sample"): the owner replaces or confirms them before publishing. */
const STATS = (rows: string, title = 'Our numbers'): TemplateSection => ({ kind: 'stats', title, body: rows, icon: 'trending', sample: true });
const PRICES = (title: string, rows: string): TemplateSection => ({ kind: 'price_pills', title, body: rows, icon: 'tag', sample: true });
const REVIEWS = (rows: string, title = 'What customers say'): TemplateSection => ({ kind: 'reviews', title, body: rows, icon: 'message', sample: true });
const FAQ = (question: string, answer: string): TemplateSection => ({ kind: 'accordion', title: question, body: answer, icon: 'message' });
const BAND = (title: string, body: string, button: string): TemplateSection => ({ kind: 'booking_band', title, body, ctaLabel: button, icon: 'send' });

interface TemplateText {
  headline: (name: string) => string;
  tagline: string;
  description: string;
  cta: string;
  sections: TemplateSection[];
}

/**
 * Ready-made text for each category: what a visitor sees when no AI text is available.
 * Each one is a run of separate bands (split by dividers) that differ by website type: figures, prices,
 * reviews, questions and a closing call to action, not only cards. Keep under 21 blocks so the customer's own words can add a few.
 */
const TEMPLATES: Record<StarterPageCategory, TemplateText> = {
  business: {
    headline: (n) => `Welcome to ${n}`,
    tagline: 'Friendly, reliable service you can count on.',
    description: 'We help customers get things done with clear advice, fair prices and a personal touch. Get in touch to find out how we can help.',
    cta: 'Get in touch',
    sections: [
      H('What we do', 'Practical help, explained clearly and delivered with care.'),
      { title: 'Our services', body: 'Planning and advice\nHands-on delivery\nOngoing support after the work is done\nHonest, written quotes', icon: 'check', kind: 'points' },
      { title: 'Our approach', body: 'Clear advice and dependable work, from the first conversation to the finished job. We listen first, explain your options in plain words and agree the price before we start.', icon: 'star' },
      D(),
      STATS('10+|Years of experience\n100+|Happy customers\n5.0|Average rating'),
      D(),
      H('How it works', 'Three simple steps from first message to finished work.'),
      { title: 'Tell us what you need', body: 'Send a few details about what you are after. There is no pressure and no jargon.', icon: 'message' },
      { title: 'Get a clear plan', body: 'We reply with a straightforward plan and a fair quote, so you know the cost up front.', icon: 'clipboard' },
      { title: 'We get it done', body: 'We do the work and keep you updated until you are happy with the result.', icon: 'check' },
      D(),
      PRICES('Simple pricing', '*Standard visit|$40\nExtended visit|$65\nConsultation|$20'),
      D(),
      REVIEWS('Friendly, quick and great value.|Customer name|5\nExactly what we needed.|Customer name|5'),
      D(),
      FAQ('How quickly will you reply?', 'We reply to every message as soon as we can, usually within one working day.'),
      FAQ('Do you give written quotes?', 'Yes. We agree the price with you before we start, so there are no surprises.'),
      FAQ('What if I am not happy with the result?', 'Tell us straight away and we will put it right.'),
      D(),
      BAND('Ready to get started?', 'Tell us what you need and we will get back to you.', 'Get in touch'),
    ],
  },
  blog: {
    headline: (n) => `${n}: stories and ideas`,
    tagline: 'Thoughts, tips and things worth reading.',
    description: 'A place to share what we are learning. New posts are on their way. Check back soon.',
    cta: 'Read the latest',
    sections: [
      H('Fresh from the blog', 'New articles, ideas and guides, written to be useful and easy to read.'),
      { title: 'Latest posts', body: 'Our newest articles appear here, with a short summary so you can pick what to read first.', icon: 'book' },
      { title: 'Start here', body: 'New to the blog? Begin with the most popular posts, then browse by topic to find more of what you enjoy.', icon: 'compass' },
      { title: 'Most read', body: 'The posts readers come back to again and again, all in one place.', icon: 'trending' },
      D(),
      H('What we write about', 'The topics we come back to most.'),
      { title: 'Practical guides', body: 'Step-by-step how-tos you can follow today.', icon: 'check' },
      { title: 'Honest reviews', body: 'Straight opinions on the things worth your time and money.', icon: 'star' },
      { title: 'Real stories', body: 'Lessons and stories from our own experience.', icon: 'heart' },
      D(),
      REVIEWS('Clear, useful and a pleasure to read.|Reader name|5\nI come back every week for the next post.|Reader name|5', 'Kind words from readers'),
      D(),
      H('The person behind it', 'A little about who writes here.'),
      { title: 'About the author', body: 'A short introduction to who writes here, what they care about and why they started sharing it.', icon: 'users' },
      D(),
      BAND('Never miss a post', 'Get new posts in your inbox, with no spam. Send us a message to be added to the list.', 'Join the newsletter'),
    ],
  },
  portfolio: {
    headline: (n) => `${n}: selected work`,
    tagline: 'A look at what I make and how I work.',
    description: 'Here are some projects I am proud of. If you like what you see, I would love to hear about yours.',
    cta: 'Work with me',
    sections: [
      H('Selected work', 'A closer look at recent projects and the results they achieved.'),
      { title: 'Project one', body: 'What the project set out to do, the approach taken and the result for the client.', icon: 'camera' },
      { title: 'Project two', body: 'A second example, showing a different kind of problem and how it was solved.', icon: 'layers' },
      { title: 'Project three', body: 'Another recent piece, with a short note on the tools and thinking behind it.', icon: 'palette' },
      D(),
      STATS('50+|Projects delivered\n8|Years of practice\n100%|Client satisfaction'),
      D(),
      H('Skills and tools', 'What I rely on to deliver good work.'),
      { title: 'What I bring', body: 'Planning and research\nDesign and build\nClear communication\nDelivery on time', icon: 'code', kind: 'points' },
      { title: 'How I work', body: 'We start with a conversation about your goals, agree a plan, share progress along the way and finish with an easy handover.', icon: 'compass' },
      D(),
      PRICES('Ways to work together', '*Single project|$900\nMonthly support|$400\nDiscovery call|$0'),
      D(),
      REVIEWS('Thoughtful, fast and a joy to work with.|Client name|5\nThe result was better than we hoped.|Client name|5', 'Kind words from clients'),
      D(),
      H('About me', 'The person behind the work.'),
      { title: 'My story', body: 'A short story about who I am, what I enjoy making and the kind of projects I like to take on.', icon: 'users' },
      D(),
      BAND('Have a project in mind?', 'Send a few details and I will reply with ideas and next steps.', 'Start a project'),
    ],
  },
  store: {
    headline: (n) => `Shop ${n}`,
    tagline: 'Good things, carefully chosen.',
    description: 'Take a look at what we sell and get in touch to find out how to order.',
    cta: 'Ask about ordering',
    sections: [
      H('Shop our favourites', 'A hand-picked selection, chosen for quality and value.'),
      { title: 'Featured products', body: 'Our most popular items, loved by customers and easy to choose.', icon: 'cart' },
      { title: 'New arrivals', body: 'Fresh in this season, in limited numbers.', icon: 'gift' },
      { title: 'Gift ideas', body: 'Thoughtful picks for every occasion and budget.', icon: 'heart' },
      { title: 'Shop by category', body: 'New in\nBestsellers\nGifts\nSale', icon: 'tag', kind: 'points' },
      D(),
      PRICES('Price guide', '*Everyday favourites|$20\nPremium range|$55\nGift sets|$40'),
      D(),
      H('Why shop with us', 'Honest descriptions, careful packing and friendly help.'),
      { title: 'Quality you can trust', body: 'Every product is chosen with care and described honestly.', icon: 'shield' },
      { title: 'Delivery', body: 'Orders are packed with care and sent on promptly, with tracking when it is available.', icon: 'truck' },
      { title: 'Easy returns', body: 'If something is not right, tell us and we will sort it out.', icon: 'check' },
      D(),
      REVIEWS('Lovely quality and it arrived quickly.|Customer name|5\nExactly as described. I will order again.|Customer name|5'),
      D(),
      FAQ('How long does delivery take?', 'Most orders are sent within a couple of working days. Tell us where you are and we will confirm.'),
      FAQ('Can I return something?', 'Yes. If it is not right, tell us and we will arrange a swap or a refund.'),
      FAQ('Can you help me choose?', 'Of course. Send us a message and we will help you pick the right one.'),
      D(),
      BAND('Need a hand before you buy?', 'Send us a message and our team will help you choose.', 'Ask a question'),
    ],
  },
  agency: {
    headline: (n) => `${n}: ideas that move you forward`,
    tagline: 'A small team doing careful work for clients we like.',
    description: 'We plan, design and deliver work that helps our clients grow. Tell us what you are aiming for.',
    cta: 'Start a project',
    sections: [
      H('What we do', 'Strategy, design and delivery for clients who want clear results.'),
      { title: 'Brand and identity', body: 'A clear look and voice that people remember.', icon: 'palette' },
      { title: 'Websites and apps', body: 'Fast, friendly digital products built to be used.', icon: 'laptop' },
      { title: 'Content and campaigns', body: 'Stories and campaigns that reach the right people.', icon: 'trending' },
      D(),
      STATS('80+|Projects delivered\n12|Years in business\n95%|Clients who return'),
      D(),
      H('How we work', 'A simple process, with you involved at every step.'),
      { title: 'Discover', body: 'We learn about your goals, customers and what has worked before.', icon: 'search' },
      { title: 'Design and build', body: 'We create in short steps and share progress often.', icon: 'layers' },
      { title: 'Launch and improve', body: 'We launch, measure what happens and keep improving.', icon: 'rocket' },
      D(),
      REVIEWS('They understood our brand from day one.|Client name|5\nOn time, on budget and genuinely creative.|Client name|5', 'What our clients say'),
      D(),
      PRICES('Ways to work with us', '*Project|From $3,000\nMonthly retainer|From $1,200\nStrategy workshop|$600'),
      D(),
      FAQ('How long does a project take?', 'Most projects take four to eight weeks, and we agree the timeline before we begin.'),
      FAQ('Do you work with small businesses?', 'Yes. Many of our clients are small teams who want careful, hands-on work.'),
      D(),
      BAND('Tell us what you are aiming for', 'We will come back with ideas, a plan and a clear quote.', 'Start a project'),
    ],
  },
  restaurant: {
    headline: (n) => `Welcome to ${n}`,
    tagline: 'Good food, warm welcome.',
    description: 'Come and enjoy a meal with us. Take a look at what is on the menu and when we are open.',
    cta: 'Find us',
    sections: [
      H('From our kitchen', 'Fresh, seasonal food made with care.'),
      { title: 'Starters and light bites', body: 'Small plates to share, made with fresh ingredients.', icon: 'leaf' },
      { title: 'Main dishes', body: 'Hearty, satisfying dishes, cooked to order.', icon: 'heart' },
      { title: 'Something sweet', body: 'Desserts and drinks to finish the meal.', icon: 'gift' },
      D(),
      PRICES('Menu highlights', '*Dish of the day|$14\nStarter to share|$8\nDessert|$7'),
      D(),
      H('Why guests love us', 'Good food, warm service and a place that feels like home.'),
      { title: 'What guests enjoy', body: 'Fresh ingredients\nGenerous portions\nWarm, friendly service\nOptions for different diets', icon: 'check', kind: 'points' },
      { title: 'Our story', body: 'We started with a simple idea: good food, shared in a place that feels like home. That is still how we cook today.', icon: 'users' },
      D(),
      REVIEWS('The best meal we have had in months.|Guest name|5\nWarm welcome and food made with real care.|Guest name|5', 'What guests say'),
      D(),
      H('Visit us', 'Come and eat with us.'),
      { title: 'Opening hours', body: 'Add the days and times you are open so guests know when to visit.', icon: 'clock' },
      { title: 'Find us', body: 'Add your address and how to reserve a table. We would love to welcome you.', icon: 'map' },
      D(),
      FAQ('Do I need to book a table?', 'Booking is welcome, especially at weekends. Send us a message and we will confirm.'),
      FAQ('Do you cater for special diets?', 'Yes. Tell us about any allergies or diets and we will look after you.'),
      D(),
      BAND('Reserve your table', 'Tell us the day, the time and how many of you, and we will confirm.', 'Book a table'),
    ],
  },
  healthcare: {
    headline: (n) => `${n}: care you can trust`,
    tagline: 'Caring for you and your family.',
    description: 'We provide friendly, professional care in a calm setting. Contact us to ask a question or arrange a visit.',
    cta: 'Contact the clinic',
    sections: [
      H('How we can help', 'Friendly, professional care for you and your family.'),
      { title: 'Check-ups and advice', body: 'Time to talk, with clear explanations in plain words.', icon: 'heart' },
      { title: 'Treatment and care', body: 'Careful treatment plans suited to you.', icon: 'shield' },
      { title: 'Follow-up support', body: 'We check in so you keep making progress.', icon: 'check' },
      D(),
      STATS('15+|Years of care\n5,000+|Patients helped\n4.9|Patient rating'),
      D(),
      H('What to expect', 'A calm, welcoming visit from start to finish.'),
      { title: 'Book a time', body: 'Choose a day that suits you. New patients are always welcome.', icon: 'calendar' },
      { title: 'A warm welcome', body: 'You are listened to carefully and given a clear explanation of your options before anything is done.', icon: 'smile' },
      { title: 'Follow-up care', body: 'We check how you are getting on and plan the next step together.', icon: 'check' },
      D(),
      REVIEWS('Gentle, thorough and so easy to talk to.|Patient name|5\nI felt looked after from start to finish.|Patient name|5', 'What patients say'),
      D(),
      FAQ('Do I need a referral?', 'In most cases you can book directly. Send us a message if you are unsure.'),
      FAQ('What should I bring to my first visit?', 'Bring any notes or letters you have, and a list of questions. We will take care of the rest.'),
      D(),
      H('Visit us', 'Getting here and booking a time.'),
      { title: 'Opening hours', body: 'Add the days and times you are open so patients know when to visit.', icon: 'clock' },
      { title: 'Find the clinic', body: 'Add your address and how to get here, including parking and transport.', icon: 'map' },
      D(),
      BAND('Book an appointment', 'Send us a message with a day that suits you and we will confirm it.', 'Book a visit'),
    ],
  },
  education: {
    headline: (n) => `${n}: learn with confidence`,
    tagline: 'Clear teaching and steady progress.',
    description: 'Whether you are starting out or building on what you know, we will help you reach your goals at your own pace.',
    cta: 'Ask about lessons',
    sections: [
      H('What you will learn', 'Clear lessons that build step by step.'),
      { title: 'Start from the basics', body: 'We begin where you are, with no assumptions.', icon: 'book' },
      { title: 'Practise with feedback', body: 'Regular practice with clear, kind feedback.', icon: 'message' },
      { title: 'Reach your goals', body: 'A plan for what comes next, at your own pace.', icon: 'target' },
      D(),
      H('Who it is for', 'Learners of every level.'),
      { title: 'Learners we welcome', body: 'Complete beginners\nPeople returning after a break\nLearners who want to go further\nAnyone who likes learning with support', icon: 'users', kind: 'points' },
      { title: 'How it works', body: 'Book a first session, agree your goals, then learn at a steady pace with regular feedback.', icon: 'clock' },
      D(),
      PRICES('Lesson options', '*Single lesson|$30\nMonthly plan|$100\nTrial session|$15'),
      D(),
      REVIEWS('I finally understand it, and I enjoy it.|Student name|5\nPatient, clear and encouraging.|Student name|5', 'What learners say'),
      D(),
      FAQ('Do I need any experience?', 'No. We start from wherever you are and build up step by step.'),
      FAQ('Can I try a lesson first?', 'Yes. Ask about a trial session and we will arrange one.'),
      D(),
      H('Meet your teacher', 'And how to get started.'),
      { title: 'Who will teach you', body: 'A short introduction to who teaches, their experience and what they enjoy most about helping people learn.', icon: 'graduation' },
      D(),
      BAND('Ready to start learning?', 'Send us a message to ask about times, levels or a trial session.', 'Ask about lessons'),
    ],
  },
  coming_soon: {
    headline: (n) => `${n} is coming soon`,
    tagline: 'Something new is on its way.',
    description: 'We are putting the finishing touches on our website. Please check back soon.',
    cta: 'Stay in touch',
    sections: [
      H('What is coming', 'Something new, designed to be simple and easy to use.'),
      { title: 'A new website', body: 'Everything you need in one place, fast and friendly.', icon: 'spark' },
      { title: 'Clear information', body: 'Straightforward details about what we offer.', icon: 'check' },
      { title: 'Easy to reach us', body: 'Simple ways to get in touch and ask questions.', icon: 'mail' },
      D(),
      H('Launch date', 'We are close.'),
      { title: 'When we open', body: 'Check back soon, or send us a message and we will tell you as soon as we are live.', icon: 'clock' },
      { title: 'Stay in touch', body: 'Leave us a message and we will keep you updated.', icon: 'mail' },
    ],
  },
};

/** Blocks a customer's own words ask for ("menu", "pricing", "team" ...), so the page reflects what they typed. */
const WORD_BLOCKS: Array<{ re: RegExp; section: TemplateSection; skipIfKind?: string }> = [
  { re: /\b(?:menu|dishes|food)\b/i, section: { title: 'Our menu', body: 'A short look at what we serve, made fresh and with care. Ask us about options for different diets.', icon: 'heart' } },
  { re: /\b(?:pric(?:e|es|ing)|packages?|plans?|rates?)\b/i, skipIfKind: 'price_pills', section: { title: 'Simple pricing', body: 'Clear prices with no surprises. Tell us what you need and we will confirm the cost before we begin.', icon: 'tag' } },
  { re: /\b(?:team|staff|people|about us|our story)\b/i, section: { title: 'Meet the team', body: 'Friendly, experienced people who care about doing the job properly and treating every customer well.', icon: 'users' } },
  { re: /\b(?:reviews?|testimonials?|clients?|customers?)\b/i, skipIfKind: 'reviews', section: { title: 'What customers say', body: 'People tell us we are friendly, reliable and easy to work with.', icon: 'smile' } },
  { re: /\b(?:gallery|photos?|pictures?|images?)\b/i, section: { title: 'Gallery', body: 'A few photos of our work and the places and people behind it.', icon: 'camera' } },
  { re: /\b(?:faq|questions?)\b/i, skipIfKind: 'accordion', section: { title: 'Frequently asked questions', body: 'Short answers to what people ask us most. If yours is not here, send us a message.', icon: 'message' } },
  { re: /\b(?:hours|opening|timetable|schedule|classes)\b/i, section: { title: 'Hours and timetable', body: 'Add the days and times you are open or running sessions, so visitors know when to come.', icon: 'clock' } },
  { re: /\b(?:book(?:ing|ings)?|appointments?|reservations?)\b/i, section: { title: 'Booking and appointments', body: 'Tell us the day and time that suits you and we will confirm it by message.', icon: 'calendar' } },
  { re: /\b(?:projects?|case stud(?:y|ies)|work)\b/i, section: { title: 'Featured projects', body: 'A closer look at recent projects: the goal, what was done and the result.', icon: 'briefcase' } },
  { re: /\b(?:skills?|expertise|tools?)\b/i, section: { title: 'Skills and expertise', body: 'The skills and tools I rely on most, built up through real projects.', icon: 'code' } },
  { re: /\b(?:services?|treatments?|offer(?:s|ings)?)\b/i, section: { title: 'What we offer', body: 'The main services we provide, explained simply so you can see what suits you.', icon: 'star' } },
  { re: /\b(?:products?|shop|store|items?)\b/i, section: { title: 'Popular products', body: 'A selection of favourites, chosen for quality and value.', icon: 'cart' } },
  { re: /\b(?:delivery|shipping|returns?)\b/i, section: { title: 'Delivery and returns', body: 'Orders are sent promptly. If something is not right, tell us and we will put it right.', icon: 'truck' } },
  { re: /\b(?:courses?|lessons?|classes|learn(?:ing)?)\b/i, section: { title: 'Courses and lessons', body: 'Lessons for different levels, with a clear plan so you can see your progress.', icon: 'book' } },
  { re: /\b(?:newsletter|subscribe)\b/i, section: { title: 'Join the newsletter', body: 'Get news and new posts in your inbox. Send us a message to be added.', icon: 'mail' } },
];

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
    sections: mergedSections(t.sections, custom ?? ''),
  };
}

/** The category's blocks, plus one for each thing the customer's description mentions that is not already there. */
function mergedSections(base: TemplateSection[], description: string): TemplateSection[] {
  const out = base.map((s) => ({ ...s }));
  if (description.length < 10) return out;
  const have = (title: string) => out.some((x) => x.title.toLowerCase() === title.toLowerCase());
  const covers = (sec: TemplateSection) => {
    const w = sec.title.toLowerCase().split(/[^a-z]+/).filter((x) => x.length > 3);
    return out.some((x) => w.some((word) => x.title.toLowerCase().includes(word)));
  };
  const extra: TemplateSection[] = [];
  for (const { re, section, skipIfKind } of WORD_BLOCKS) {
    if (skipIfKind && out.some((x) => x.kind === skipIfKind)) continue;
    if (re.test(description) && !have(section.title) && !covers(section)) extra.push({ ...section });
    if (extra.length >= 3) break;
  }
  // The last block is the contact prompt: extra blocks go before it.
  // The page holds at most 24 blocks: extras (plus their divider and heading) only use what is left, never the closing band.
  extra.splice(Math.max(0, 24 - out.length - 2));
  if (extra.length === 0) return out;
  // Extras form a band of their own, ahead of the closing band.
  let at = out.length;
  for (let i = out.length - 1; i >= 0; i--) if (out[i]!.kind === 'divider') { at = i; break; }
  return [...out.slice(0, at), D(), H('More about us', 'A few more things you may be looking for.'), ...extra, ...out.slice(at)].slice(0, 24);
}

const mix = (a: string, b: string, t: number): string => {
  const p = (h: string, i: number) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  const c = (i: number) => Math.round(p(a, i) * (1 - t) + p(b, i) * t).toString(16).padStart(2, '0');
  return `#${c(0)}${c(1)}${c(2)}`;
};

/**
 * Gives a new page's separate outer sections (the ones split by dividers) a rhythm of backgrounds, so it does not
 * read as one flat column: every other band gets a soft tint of the page's brand colour, and a closing band a stronger one.
 * Anything the customer or the AI has already styled is left alone.
 */
export function tintBands(
  content: StarterPageContent,
  palette: { primary: string; background: string; surface: string },
): StarterPageContent {
  const hex = /^#[0-9a-f]{6}$/i;
  if (!hex.test(palette.primary) || !hex.test(palette.background)) return content;
  const grid = content.sections.filter((s) => !s.placement || s.placement === 'grid');
  let bands = 1;
  let prevDivider = true;
  for (const s of grid) {
    if ((s.kind ?? 'card') === 'divider') {
      if (!prevDivider) bands += 1;
      prevDivider = true;
    } else prevDivider = false;
  }
  if (bands < 2) return content;
  const styles = { ...(content.styles ?? {}) };
  for (let i = 1; i < bands; i++) {
    const key = `gridSection-${i}`;
    if (styles[key]) continue;
    const last = i === bands - 1 && bands >= 3;
    styles[key] = { bgColor: mix(palette.background, palette.primary, last ? 0.14 : 0.07) };
  }
  return { ...content, styles };
}

const SPECIAL_KINDS = ['stats', 'price_pills', 'reviews', 'quote', 'accordion', 'gallery', 'booking_band', 'pricing_card', 'image'];

/**
 * A new page whose blocks come as one long run is split into separate outer sections: feature cards in groups of
 * three, and each special block (figures, prices, reviews, FAQ, gallery, call-to-action) in a band of its own.
 * A page that already has dividers, or has styles tied to block numbers, is left as it is.
 */
export function autoBands(content: StarterPageContent): StarterPageContent {
  const sections = content.sections;
  if (sections.some((x) => x.kind === 'divider')) return content;
  if (Object.keys(content.styles ?? {}).some((k) => k.startsWith('card-'))) return content;
  const inGrid = (x: StarterPageContent['sections'][number]) => !x.placement || x.placement === 'grid';
  if (sections.filter(inGrid).length < 5) return content;
  const out: StarterPageContent['sections'] = [];
  let run = 0;
  let prevSpecial = false;
  let prevKind = '';
  let started = false;
  for (const sec of sections) {
    if (!inGrid(sec)) {
      out.push(sec);
      continue;
    }
    const special = SPECIAL_KINDS.includes(sec.kind ?? 'card');
    // The questions of a FAQ stay together in one band, and a heading stays with the block it introduces.
    const together = (sec.kind === 'accordion' && prevKind === 'accordion') || (special && prevKind === 'heading');
    const breakHere = started && !together && (special || prevSpecial || run >= 3);
    if (breakHere) {
      out.push({ kind: 'divider', title: 'Divider', body: '', icon: 'star', placement: 'grid' } as StarterPageContent['sections'][number]);
      run = 0;
    }
    out.push(sec);
    started = true;
    prevSpecial = special;
    prevKind = sec.kind ?? 'card';
    run = special ? 0 : run + 1;
  }
  return { ...content, sections: out };
}
