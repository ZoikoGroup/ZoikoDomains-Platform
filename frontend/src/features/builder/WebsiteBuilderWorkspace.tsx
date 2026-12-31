'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowRight,
  ArrowUp,
  Bold,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Copy,
  Crop,
  ExternalLink,
  FileText,
  Globe,
  GripVertical,
  ImagePlus,
  Italic,
  Maximize2,
  Mic,
  Monitor,
  Palette,
  Paperclip,
  Plus,
  Redo2,
  RotateCcw,
  Send,
  Smartphone,
  Tablet,
  Check,
  Share2,
  Sparkles,
  Trash2,
  Underline,
  Undo2,
  X,
} from 'lucide-react';
import type {
  SiteConnectionDto,
  StarterBlockStyle,
  StarterFontFamily,
  StarterIntake,
  StarterPageCategory,
  StarterPageCategoryInfo,
  StarterPageContent,
  StarterPageDto,
  StarterWidgetKind,
} from '@zoiko/shared';
import { parseSocialLinks, STARTER_SOCIAL_INFO, STARTER_SOCIAL_PLATFORMS, clipColoredText, isPageScopeQuestion, isSafeStarterBgColor, STARTER_MAX_NESTING, STARTER_RULES_SUMMARY, starterEditClearsSample, starterSampleBlocks, starterSubPageContent, STARTER_ANCHORS, normalizeStarterPath, starterHasContactPage, starterSectionAnchor, syncStarterMenuLink, type StarterPageSection } from '@zoiko/shared';
import { PagesPanel } from './PagesPanel';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Select } from '@/components/ui/ListSelect';
import { Loader } from '@/components/ui/Loader';
import { PageBackButton } from '@/components/ui/PageBackButton';
import { usePortal } from '@/features/portal/PortalShell';
import { CategoryIcon } from '@/features/builder/CategoryIcon';
import {
  deleteStarterPage,
  discardStarterPageChanges,
  isDraftChangedError,
  generateStarterPage,
  getStarterPage,
  listManagedDomains,
  listStarterProjects,
  publishStarterPage,
  restorePreviousStarterPage,
  saveStarterPageDraft,
  fillStarterImages,
  getStarterImageStatus,
  createStarterShare,
  type StarterShareDto,
  previewStarterPages,
  unpublishStarterPage,
  type ManagedDomainDto,
} from '@/lib/domain-api';
import { ZalfieStatusBanner } from '@/features/zalfie/ZalfieStatusBanner';
import { describeCredits, isPlanError, needsConfirmation } from '@/features/zalfie/status';
import { errorCode, newRequestKey, zalfieApi } from '@/lib/zalfie-api';
import type { ZalfieCreditQuote } from '@/lib/zalfie-types';
import { ContactFormToggle } from './ContactFormToggle';
import { BlockEffectsControls, PageEffectsControls } from './EffectsControls';
import { DesignControls } from './DesignControls';
import { ChromeControls, HeroStyleControls } from './ChromeControls';
import { BlockExtras, ContactLinkFields, FixedMenuOption, OuterMenuOption } from './BlockExtras';
import { isLineBlockKind } from './LineBlockEditor';
import { SampleBanner } from './SampleBanner';
import { AiImagePanel } from './AiImagePanel';
import { IntakeQuestions } from './IntakeQuestions';
import { IntakeBrand } from './IntakeBrand';
import { IntakeContent } from './IntakeContent';
import { IntakeFinish } from './IntakeFinish';
import { FirstBuildScreen } from './FirstBuildScreen';
import { buildIntake, decideBranding, decideContent, decideFinish, decideEverything, decideQuestions, emptyIntakeForm, INTAKE_STEP_TOTAL, nameFromForm, withTypedName, type IntakeFormState } from './intake';
import { PreparingProjectScreen } from './PreparingProjectScreen';
import { SelectionToolbar } from './SelectionToolbar';
import { StarterPagePreview, type BuilderEditTarget } from './StarterPagePreview';

const COLOR_PRESETS = [
  { id: 'teal', label: 'Teal', hex: '#0a7c78' },
  { id: 'black', label: 'Charcoal', hex: '#171717' },
  { id: 'blue', label: 'Blue', hex: '#1d4ed8' },
  { id: 'navy', label: 'Navy', hex: '#1e3a8a' },
  { id: 'green', label: 'Green', hex: '#15803d' },
  { id: 'purple', label: 'Purple', hex: '#7e22ce' },
  { id: 'orange', label: 'Orange', hex: '#c2410c' },
];

const SECTION_ICONS = [
  'star', 'heart', 'clock', 'map', 'mail', 'phone', 'book', 'camera', 'cart', 'leaf', 'shield', 'users', 'spark',
  'code', 'briefcase', 'award', 'globe', 'rocket', 'layers', 'zap', 'compass', 'palette', 'check', 'laptop', 'graduation', 'message', 'trending',
  'video', 'music', 'mic', 'coffee', 'home', 'building', 'calendar', 'tag', 'gift', 'trophy', 'target', 'sun', 'cloud', 'lock', 'smile', 'share',
  'bell', 'bookmark', 'flame', 'key', 'moon', 'pen', 'pin', 'play', 'search', 'settings', 'sliders', 'smartphone', 'truck', 'umbrella', 'wallet', 'wrench',
  'activity', 'anchor', 'aperture', 'archive', 'battery', 'box', 'car', 'clipboard', 'cpu', 'creditCard', 'crown', 'database', 'dollar', 'download', 'droplet', 'eye', 'feather', 'film', 'flag', 'folder', 'gem', 'headphones', 'hourglass', 'inbox', 'link', 'mapPin', 'medal', 'monitor', 'navigation', 'package', 'paperclip', 'percent', 'pieChart', 'plane', 'printer', 'radio', 'rss', 'scissors', 'send', 'server', 'shoppingBag',
];

type PageSectionNode = StarterPageContent['sections'][number];

function getSectionAtPath(sections: PageSectionNode[], path: number[]): PageSectionNode | undefined {
  let cur: PageSectionNode | undefined = sections[path[0] ?? -1];
  for (let i = 1; i < path.length && cur; i++) {
    cur = cur.children?.[path[i]!];
  }
  return cur;
}

function updateSectionAtPath(
  sections: PageSectionNode[],
  path: number[],
  updater: (s: PageSectionNode) => PageSectionNode,
): PageSectionNode[] {
  if (path.length === 0) return sections;
  const [head, ...rest] = path;
  return sections.map((s, i) => {
    if (i !== head) return s;
    if (rest.length === 0) {
      const next = updater(s);
      // Typing real details over sample text makes it the customer's own (reviews need every review replaced).
      if (s.sample && next.sample === s.sample && starterEditClearsSample(s.kind, s, next)) {
        const { sample: _sample, ...own } = next;
        void _sample;
        return own;
      }
      return next;
    }
    return { ...s, children: updateSectionAtPath(s.children ?? [], rest, updater) };
  });
}

function deleteSectionAtPath(sections: PageSectionNode[], path: number[]): PageSectionNode[] {
  if (path.length === 0) return sections;
  const [head, ...rest] = path;
  if (rest.length === 0) return sections.filter((_, i) => i !== head);
  return sections.map((s, i) =>
    i === head ? { ...s, children: deleteSectionAtPath(s.children ?? [], rest) } : s,
  );
}

const NEST_MESSAGE = `Boxes can only be placed ${STARTER_MAX_NESTING} levels deep. Move this one out of the others first.`;

/** How many levels of boxes sit below this block (0 for a block with no children). */
function sectionHeight(s: PageSectionNode): number {
  return (s.children ?? []).reduce((max, c) => Math.max(max, 1 + sectionHeight(c)), 0);
}

/** Whether a block (and everything inside it) can be put inside the box at `parentPath` without going too deep. */
function fitsNesting(parentPath: number[], moved?: PageSectionNode): boolean {
  return parentPath.length + (moved ? sectionHeight(moved) : 0) <= STARTER_MAX_NESTING;
}

function appendChildAtPath(
  sections: PageSectionNode[],
  parentPath: number[],
  child: PageSectionNode,
): PageSectionNode[] {
  return updateSectionAtPath(sections, parentPath, (s) => ({
    ...s,
    children: [...(s.children ?? []), child],
  }));
}

function remapTopLevelCardStyles(
  styles: StarterPageContent['styles'] | undefined,
  from: number,
  to: number,
  len: number,
): StarterPageContent['styles'] | undefined {
  if (!styles) return styles;
  const order = Array.from({ length: len }, (_, i) => i);
  const [moved] = order.splice(from, 1);
  if (moved === undefined) return styles;
  order.splice(to, 0, moved);
  const newIndexByOld = new Map<number, number>();
  order.forEach((oldIdx, newIdx) => newIndexByOld.set(oldIdx, newIdx));

  const next: Record<string, StarterBlockStyle> = {};
  for (const [k, v] of Object.entries(styles)) {
    const m = k.match(/^(mobile:)?card-(\d+)(.*)$/);
    if (m) {
      const prefix = m[1] ?? '';
      const oldIdx = Number(m[2]);
      const mapped = newIndexByOld.get(oldIdx);
      if (mapped !== undefined) {
        next[`${prefix}card-${mapped}${m[3] ?? ''}`] = v;
        continue;
      }
    }
    next[k] = v;
  }
  return next;
}

function cloneSectionDeep(s: PageSectionNode): PageSectionNode {
  return {
    ...s,
    ...(s.children ? { children: s.children.map(cloneSectionDeep) } : {}),
  };
}

function duplicateSectionWithStyles(
  sections: PageSectionNode[],
  styles: StarterPageContent['styles'] | undefined,
  path: number[],
): { sections: PageSectionNode[]; styles: StarterPageContent['styles'] | undefined; newPath: number[] } | null {
  if (path.length === 0) return null;
  const parentPath = path.slice(0, -1);
  const targetIdx = path[path.length - 1]!;
  const siblings = parentPath.length === 0 ? sections : getSectionAtPath(sections, parentPath)?.children ?? [];
  const orig = siblings[targetIdx];
  if (!orig || siblings.length >= 24) return null;
  const cloned = cloneSectionDeep(orig);
  const nextSiblings = [...siblings];
  nextSiblings.splice(targetIdx + 1, 0, cloned);

  const nextSections =
    parentPath.length === 0
      ? nextSiblings
      : updateSectionAtPath(sections, parentPath, (p) => ({ ...p, children: nextSiblings }));

  const prefix = parentPath.length === 0 ? 'card-' : `card-${parentPath.join('-')}-`;
  let nextStyles = styles;
  if (styles) {
    const out: Record<string, StarterBlockStyle> = {};
    for (const [k, v] of Object.entries(styles)) {
      if (k.startsWith(prefix)) {
        const rest = k.slice(prefix.length);
        const m = rest.match(/^(\d+)(.*)$/);
        if (m) {
          const i = Number(m[1]);
          const suffix = m[2] ?? '';
          if (i === targetIdx) {
            out[k] = v;
            out[`${prefix}${targetIdx + 1}${suffix}`] = { ...v };
            continue;
          }
          if (i > targetIdx) {
            out[`${prefix}${i + 1}${suffix}`] = v;
            continue;
          }
        }
      }
      out[k] = v;
    }
    nextStyles = out;
  }

  return { sections: nextSections, styles: nextStyles, newPath: [...parentPath, targetIdx + 1] };
}

type PageSingletonKind = 'siteTitle' | 'headline' | 'tagline' | 'cta' | 'media' | 'description' | 'contact';

function elementToExactBlock(
  draft: StarterPageContent,
  elKind: PageSingletonKind,
): { block: PageSectionNode; style?: StarterBlockStyle; defaultIdx: number; placement: 'before_hero' | 'grid' | 'after_contact' } | null {
  const baseStyle = draft.styles?.[elKind];
  if (elKind === 'siteTitle') {
    return {
      block: { kind: 'heading', title: draft.siteTitle.slice(0, 60) || 'Site Title', body: '', icon: 'layers', placement: 'before_hero' },
      style: { fontSizePx: 18, bold: true, ...(baseStyle ?? {}) },
      defaultIdx: 0,
      placement: 'before_hero',
    };
  }
  if (elKind === 'headline') {
    return {
      block: { kind: 'heading', title: draft.headline.slice(0, 60) || 'Headline', body: '', icon: 'layers', placement: 'grid' },
      style: { fontSizePx: 44, bold: true, ...(baseStyle ?? {}) },
      defaultIdx: 0,
      placement: 'grid',
    };
  }
  if (elKind === 'tagline') {
    return {
      block: {
        kind: 'heading',
        title: draft.tagline.slice(0, 60) || 'Tagline',
        body: draft.tagline.length > 60 ? draft.tagline.slice(0, 400) : '',
        icon: 'book',
        placement: 'grid',
      },
      style: { fontSizePx: 20, bold: false, color: '#525252', ...(baseStyle ?? {}) },
      defaultIdx: 0,
      placement: 'grid',
    };
  }
  if (elKind === 'cta') {
    return {
      block: {
        kind: 'button',
        title: draft.ctaLabel.slice(0, 60) || 'Get in touch',
        body: '',
        icon: 'send',
        linkUrl: draft.ctaUrl ?? '#contact',
        placement: 'grid',
      },
      style: {
        ...(baseStyle ?? {}),
        bgColor: baseStyle?.bgColor ?? draft.accentColor,
        color: baseStyle?.color ?? '#ffffff',
      },
      defaultIdx: 0,
      placement: 'grid',
    };
  }
  if (elKind === 'media' && draft.mediaDataUrl) {
    return {
      block: {
        kind: 'image',
        title: draft.siteTitle.slice(0, 60) || 'Image',
        body: '',
        icon: 'camera',
        imageDataUrl: draft.mediaDataUrl,
        placement: 'grid',
      },
      style: baseStyle ? { ...baseStyle } : undefined,
      defaultIdx: 0,
      placement: 'grid',
    };
  }
  if (elKind === 'description') {
    return {
      block: {
        kind: 'text',
        title: 'About',
        body: draft.description.slice(0, 400),
        icon: 'book',
        placement: 'grid',
      },
      style: baseStyle ? { ...baseStyle } : undefined,
      defaultIdx: 0,
      placement: 'grid',
    };
  }
  if (elKind === 'contact') {
    return {
      block: {
        kind: 'text',
        title: 'Get in touch',
        body: draft.contactEmail ? `Email us at ${draft.contactEmail}` : 'Contact details will be added soon.',
        icon: 'mail',
        placement: 'after_contact',
      },
      style: baseStyle ? { ...baseStyle } : undefined,
      defaultIdx: draft.sections.length,
      placement: 'after_contact',
    };
  }
  return null;
}

function insertSectionWithStyles(
  sections: PageSectionNode[],
  styles: StarterPageContent['styles'] | undefined,
  idx: number,
  block: PageSectionNode,
  blockStyle?: StarterBlockStyle,
): { sections: PageSectionNode[]; styles: StarterPageContent['styles'] | undefined } {
  const nextSections = [...sections];
  nextSections.splice(idx, 0, block);
  let nextStyles = styles;
  if (styles || blockStyle) {
    const out: Record<string, StarterBlockStyle> = {};
    for (const [k, v] of Object.entries(styles ?? {})) {
      const m = k.match(/^card-(\d+)(.*)$/);
      if (m) {
        const i = Number(m[1]);
        out[i >= idx ? `card-${i + 1}${m[2] ?? ''}` : k] = v;
      } else {
        out[k] = v;
      }
    }
    if (blockStyle) out[`card-${idx}`] = blockStyle;
    nextStyles = out;
  }
  return { sections: nextSections, styles: nextStyles };
}

/** The Add-block menu, grouped so about twenty blocks stay easy to find. */
const WIDGET_GROUPS: Array<{ label: string; kinds: StarterWidgetKind[] }> = [
  { label: 'Text', kinds: ['heading', 'text', 'quote', 'accordion', 'bullets', 'points'] },
  { label: 'Pictures', kinds: ['image', 'image_card', 'gallery', 'social_links'] },
  { label: 'Business', kinds: ['stats', 'price_pills', 'pricing_card', 'reviews', 'booking_band'] },
  { label: 'Layout', kinds: ['button', 'divider', 'spacer', 'container', 'card'] },
];

const ELEMENTOR_WIDGETS: Array<{
  kind: StarterWidgetKind;
  label: string;
  title: string;
  body: string;
  icon: string;
  priceLabel?: string;
  ctaLabel?: string;
  sample?: boolean;
}> = [
    { kind: 'heading', label: 'Heading', title: 'Section Heading', body: 'Optional subtitle or intro line', icon: 'layers' },
    { kind: 'text', label: 'Text', title: 'Text Block', body: 'Write your paragraph or story here.', icon: 'book' },
    { kind: 'image', label: 'Image', title: 'Image Caption', body: 'Describe this image', icon: 'camera' },
    { kind: 'gallery', label: 'Image Gallery', title: 'Photo Gallery', body: 'Explore selected moments side by side.', icon: 'camera' },
    { kind: 'button', label: 'Button', title: 'Click Here', body: '', icon: 'send' },
    { kind: 'divider', label: 'Divider', title: 'Divider', body: '', icon: 'sliders' },
    { kind: 'spacer', label: 'Spacer', title: 'Spacer', body: '', icon: 'box' },
    { kind: 'image_card', label: 'Image Card', title: 'Featured Card', body: 'Add a short description for this card.', icon: 'palette' },
    { kind: 'bullets', label: 'Bullets', title: 'Key Highlights', body: 'First bullet point\nSecond bullet point\nThird bullet point', icon: 'check' },
    { kind: 'points', label: 'Points', title: 'Why Choose Us', body: 'Fast turnaround\nClear communication\nReliable quality', icon: 'spark' },
    { kind: 'stats', label: 'Stats Row', title: 'Our numbers', body: '15+|Years in business\n500+|Happy customers\n4.9|Average rating', icon: 'trending', sample: true },
    { kind: 'price_pills', label: 'Price List', title: 'Prices', body: '*Standard visit|$40\nExtended visit|$65\nConsultation|$20', icon: 'tag', sample: true },
    { kind: 'reviews', label: 'Reviews', title: 'What customers say', body: 'Friendly, quick and great value.|Customer name|5\nExactly what we needed.|Customer name|5', icon: 'message', sample: true },
    { kind: 'booking_band', label: 'Booking Band', title: 'Ready to get started?', body: 'Tell us what you need and we will get back to you.', ctaLabel: 'Get in touch', icon: 'send' },
    { kind: 'pricing_card', label: 'Pricing Card', title: 'Pro Plan', priceLabel: '$49/mo', ctaLabel: 'Get Started', body: 'Custom domain included\nPriority support\nFast turnaround', icon: 'tag' },
    { kind: 'quote', label: 'Quote', title: 'Client Name', body: 'Share a customer testimonial or featured quote here.', icon: 'message' },
    { kind: 'accordion', label: 'Accordion', title: 'Frequently Asked Question', body: 'Write the detailed answer here.', icon: 'bookmark' },
    {
      kind: 'social_links',
      label: 'Social Links',
      title: 'Follow Us',
      body: 'instagram|https://instagram.com/yourbrand\nlinkedin|https://linkedin.com/in/yourbrand\nx|https://x.com/yourbrand\nyoutube|https://youtube.com/@yourbrand\nwhatsapp|https://wa.me/15551234567\ngithub|https://github.com/yourbrand',
      icon: 'globe',
    },
    { kind: 'card', label: 'Icon Card', title: 'Feature Card', body: 'Describe this feature or service.', icon: 'star' },
  ];

const SECTION_ICON_PATHS: Record<string, string> = {
  star: '<path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  map: '<path d="M12 21s-6-5.7-6-11a6 6 0 0 1 12 0c0 5.3-6 11-6 11z"/><circle cx="12" cy="10" r="2"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  cart: '<path d="M3 4h2l2.4 11h10.2L20 8H7"/><circle cx="9" cy="19" r="1.5"/><circle cx="17" cy="19" r="1.5"/>',
  leaf: '<path d="M5 19c0-8 5-14 15-14 0 10-6 15-14 15"/><path d="M5 19c3-5 6-8 10-10"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/>',
  users: '<circle cx="9" cy="9" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><circle cx="17" cy="10" r="2.5"/><path d="M16 14.5A5 5 0 0 1 21 20"/>',
  spark: '<path d="M12 3v5M12 16v5M3 12h5M16 12h5M6 6l3 3M15 15l3 3M18 6l-3 3M9 15l-3 3"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  briefcase: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/>',
  award: '<circle cx="12" cy="8" r="6"/><path d="M15.477 12.89 17 22l-5-3-5 3 1.523-9.11"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/>',
  layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
  zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  compass: '<circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/>',
  palette: '<circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/><circle cx="6.5" cy="12.5" r=".5"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/>',
  laptop: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M2 20h20"/>',
  graduation: '<path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  trending: '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
  video: '<rect x="2" y="6" width="14" height="12" rx="2"/><polygon points="23 7 16 12 23 17 23 7"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  mic: '<rect x="9" y="2" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="19" x2="12" y2="22"/>',
  coffee: '<path d="M17 8h1a4 4 0 0 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/>',
  home: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
  building: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M9 22v-4h6v4M8 6h.01M16 6h.01M8 10h.01M16 10h.01M8 14h.01M16 14h.01"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  tag: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><circle cx="7" cy="7" r="1.5"/>',
  gift: '<polyline points="20 12 20 22 4 22 4 12"/><rect x="2" y="7" width="20" height="5"/><line x1="12" y1="22" x2="12" y2="7"/><path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"/><path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"/>',
  trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>',
  bell: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
  bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
  pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
  smartphone: '<rect x="5" y="2" width="14" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/>',
  truck: '<rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/>',
  umbrella: '<path d="M23 12a11.05 11.05 0 0 0-22 0zm-5 7a3 3 0 0 1-6 0v-7"/>',
  wallet: '<path d="M21 12V7H5a2 2 0 0 1 0-4h14v4"/><path d="M3 5v14a2 2 0 0 0 2 2h16v-5"/><path d="M18 12a2 2 0 0 0 0 4h4v-4Z"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
  anchor: '<circle cx="12" cy="5" r="3"/><line x1="12" y1="22" x2="12" y2="8"/><path d="M5 12H2a10 10 0 0 0 20 0h-3"/>',
  aperture: '<circle cx="12" cy="12" r="10"/><line x1="14.31" y1="8" x2="20.05" y2="17.94"/><line x1="9.69" y1="8" x2="21.17" y2="8"/><line x1="7.38" y1="12" x2="13.12" y2="2.06"/><line x1="9.69" y1="16" x2="3.95" y2="6.06"/><line x1="14.31" y1="16" x2="2.83" y2="16"/><line x1="16.62" y1="12" x2="10.88" y2="21.94"/>',
  archive: '<polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/>',
  battery: '<rect x="1" y="6" width="18" height="12" rx="2"/><line x1="23" y1="13" x2="23" y2="11"/>',
  box: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>',
  car: '<path d="M14 16H9m10 0h3v-3.15a1 1 0 0 0-.84-.99L16 11l-2.7-3.6a1 1 0 0 0-.8-.4H5.24a2 2 0 0 0-1.8 1.1l-.8 1.63A6 6 0 0 0 2 12.42V16h2"/><circle cx="6.5" cy="16.5" r="2.5"/><circle cx="16.5" cy="16.5" r="2.5"/>',
  clipboard: '<path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/>',
  cpu: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><line x1="9" y1="1" x2="9" y2="4"/><line x1="15" y1="1" x2="15" y2="4"/><line x1="9" y1="20" x2="9" y2="23"/><line x1="15" y1="20" x2="15" y2="23"/><line x1="20" y1="9" x2="23" y2="9"/><line x1="20" y1="14" x2="23" y2="14"/><line x1="1" y1="9" x2="4" y2="9"/><line x1="1" y1="14" x2="4" y2="14"/>',
  creditCard: '<rect x="1" y="4" width="22" height="16" rx="2"/><line x1="1" y1="10" x2="23" y2="10"/>',
  crown: '<path d="m2 4 3 12h14l3-12-6 7-4-7-4 7-6-7zm3 16h14"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/>',
  dollar: '<line x1="12" y1="1" x2="12" y2="23"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  droplet: '<path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  feather: '<path d="M20.24 12.24a6 6 0 0 0-8.49-8.49L5 10.5V19h8.5z"/><line x1="16" y1="8" x2="2" y2="22"/><line x1="17.5" y1="15" x2="9" y2="15"/>',
  film: '<rect x="2" y="2" width="20" height="20" rx="2.18"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/>',
  folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
  gem: '<path d="M6 3h12l4 6-10 13L2 9Z"/><path d="M11 3 8 9l4 13 4-13-3-6"/><path d="M2 9h20"/>',
  headphones: '<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/>',
  hourglass: '<path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/>',
  inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  mapPin: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
  medal: '<path d="M7.21 15 2.66 7.14a2 2 0 0 1 .13-2.2L4.4 2.8A2 2 0 0 1 6 2h12a2 2 0 0 1 1.6.8l1.6 2.14a2 2 0 0 1 .14 2.2L16.79 15"/><path d="M11 12 5.12 2.2"/><path d="m13 12 5.88-9.8"/><path d="M8 7h8"/><circle cx="12" cy="17" r="5"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>',
  navigation: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
  package: '<line x1="16.5" y1="9.4" x2="7.5" y2="4.21"/><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>',
  paperclip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  percent: '<line x1="19" y1="5" x2="5" y2="19"/><circle cx="6.5" cy="6.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/>',
  pieChart: '<path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/>',
  plane: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
  printer: '<polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
  radio: '<circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"/>',
  rss: '<path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/>',
  scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/>',
  send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
  server: '<rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/>',
  shoppingBag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/>',
};

function SectionIconGlyph({ name }: { name: string }) {
  const body = SECTION_ICON_PATHS[name] ?? SECTION_ICON_PATHS.star!;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: body }}
    />
  );
}

function SectionIconPicker({ value, onChange }: { value: string; onChange: (icon: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="Choose card icon"
        title="Choose icon"
        className="flex h-9 w-11 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-200 dark:hover:bg-neutral-800"
      >
        <SectionIconGlyph name={value} />
      </button>
      {open && (
        <div className="absolute right-0 top-10 z-30 grid max-h-60 w-[256px] grid-cols-7 gap-1 overflow-y-auto rounded-xl border border-neutral-200 bg-white p-2 shadow-xl dark:border-neutral-700 dark:bg-[#1a1a1a]">
          {SECTION_ICONS.map((ic) => (
            <button
              key={ic}
              type="button"
              title={ic}
              aria-label={ic}
              onClick={() => {
                onChange(ic);
                setOpen(false);
              }}
              className={`flex h-8 w-8 items-center justify-center rounded-lg transition ${value === ic
                ? 'bg-[#D8EC36] text-[#171717]'
                : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
                }`}
            >
              <SectionIconGlyph name={ic} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
  snapshot?: StarterPageContent;
  /** How long the reply took, shown as "Completed in 11s". */
  seconds?: number;
}

/**
 * "Continue building" ideas: some follow on from what was just asked for, some are about what the page is still
 * missing, and some are general polish. Ideas already asked for (or already done on the page) are left out, and the
 * order changes after every message so the list does not stay the same.
 */
function getQuickRefinements(draft: StarterPageContent | null, chat: ChatTurn[], max = 2): string[] {
  const userTurns = chat.filter((m) => m.role === 'user').map((m) => m.text.trim());
  const used = new Set(userTurns.map((t) => t.toLowerCase()));
  const recent = userTurns.slice(-3).join(' ').toLowerCase();
  const kinds = new Set((draft?.sections ?? []).map((s) => s.kind ?? 'card'));
  const titles = [...(draft?.sections ?? []).map((s) => s.title), ...(draft?.pages ?? []).map((p) => `${p.title} ${p.path}`)].join(' | ').toLowerCase();
  const has = (re: RegExp) => re.test(titles) || re.test(recent);

  /** Follow-ups to what the customer has just been working on. */
  const followUps: string[] = [];
  const talkedAbout = (re: RegExp) => re.test(recent);
  if (talkedAbout(/pric|plan|cost/)) followUps.push('Add a "Most popular" label to the best plan', 'Add a short FAQ about pricing');
  if (talkedAbout(/review|testimonial|quote/)) followUps.push('Add the customer\'s name and role under each review', 'Move the reviews higher on the page');
  if (talkedAbout(/gallery|photo|image|picture/)) followUps.push('Add short captions to the gallery images', 'Make the main picture bigger');
  if (talkedAbout(/social|facebook|instagram|linkedin|youtube/)) followUps.push('Add my WhatsApp number to the footer icons', 'Add a "Follow us" line above the footer icons');
  if (talkedAbout(/contact|email|phone|hours|address/)) followUps.push('Add opening hours to the footer', 'Make the contact button stand out more');
  if (talkedAbout(/tone|warm|friendly|formal|casual/)) followUps.push('Make the headline match the new tone', 'Rewrite the description in the same tone');
  if (talkedAbout(/colou?r|red|blue|green|teal|purple|orange|dark|light/)) followUps.push('Use the same colour on the buttons', 'Make the heading colour match the buttons');
  if (talkedAbout(/animat/)) followUps.push('Make the animations slower', 'Turn off animations on the header and footer');
  if (talkedAbout(/headline|heading|title/)) followUps.push('Add a short tagline under the headline', 'Make the headline bigger');
  if (talkedAbout(/button|cta/)) followUps.push('Make the button text clearer', 'Add a second button for contact');
  if (talkedAbout(/faq|question/)) followUps.push('Add three more questions to the FAQ');
  if (talkedAbout(/menu|nav|header/)) followUps.push('Add a Services link to the menu', 'Make the header stay at the top while scrolling');

  /** What the page is still missing, by the kind of site. */
  const missing: string[] = [];
  if (draft) {
    if (!draft.contactEmail) missing.push('Add contact details in get in touch');
    if (!kinds.has('quote') && !has(/review|testimonial/)) missing.push('Add customer reviews');
    if (!kinds.has('accordion') && !has(/faq|question/)) missing.push('Add an FAQ accordion section');
    if (!has(/pric|plan/)) missing.push('Add a pricing section');
    if (!kinds.has('gallery') && !has(/gallery|photos/)) missing.push('Add an image gallery');
    if (!has(/team|about us|our story/)) missing.push('Add an "About us" section about the team');
    if (draft.sections.length < 3) missing.push('Add 3 feature cards');
    if (!(draft.chrome?.footer.socialLinksBody ?? draft.sections.find((x) => x.kind === 'social_links')?.body)) missing.push('Add facebook and instagram icons in social links');
    if (!has(/how it works|steps|process/)) missing.push('Add a "How it works" section with 3 steps');
    const cat = String(draft.category);
    if (cat === 'portfolio') missing.push('Add a section for my selected projects');
    else if (cat === 'blog') missing.push('Add a newsletter sign-up section');
    else if (cat === 'restaurant' || cat === 'store') missing.push('Add a section for the menu or best sellers');
    else missing.push('Add a section that lists my services');
  }

  /** General polish that suits any page. */
  const general: string[] = [];
  if (draft) {
    if (draft.headline.trim().length > 36) general.push('Make the headline shorter');
    if (draft.ctaLabel.trim().length > 18) general.push('Make the button text shorter');
    const hasDuplicateTitles = draft.sections.some(
      (x, i) => draft.sections.findIndex((y) => y.title.trim().toLowerCase() === x.title.trim().toLowerCase()) !== i,
    );
    if (hasDuplicateTitles) general.push('Remove duplicate sections');
    if (draft.sections.some((x) => (x.kind ?? 'card') === 'card' && x.direction === 'column')) general.push('Arrange cards left to right');
    if (!draft.animation || draft.animation === 'none') general.push('Add animations');
  }
  general.push('Make the tone warmer', 'Make the page feel more modern', 'Write a stronger headline', 'Add a clear call to action near the top', 'Use shorter paragraphs', 'Make the text easier to read');

  // A different order after each message, so the list is not the same every time.
  let seed = (chat.length + 1) * 2654435761 + (draft?.sections.length ?? 0) * 40503;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const shuffle = (list: string[]) => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
  const fresh = (list: string[]) => list.filter((c, i) => list.indexOf(c) === i && !used.has(c.toLowerCase()));
  // Follow-ups first (they are about what was just asked), then a mix of what is missing and general polish.
  const f = fresh(followUps);
  const m = shuffle(fresh(missing));
  const g = shuffle(fresh(general));
  const out: string[] = [];
  const takeFrom = [f, m, g];
  let guard = 0;
  while (out.length < max && guard++ < 50) {
    let added = false;
    for (const list of takeFrom) {
      const next = list.shift();
      if (next && !out.includes(next)) {
        out.push(next);
        added = true;
        if (out.length >= max) break;
      }
    }
    if (!added) break;
  }
  return out;
}

const CATEGORY_PROMPT_EXAMPLES: Record<string, string[]> = {
  business: [
    'A consulting studio that helps small businesses grow, in teal and charcoal',
    'A local bakery with warm tones and a friendly welcome',
    'A home cleaning service with online booking and clear prices',
    'A family-run garage with services, opening hours and reviews',
    'A wedding photographer with a gallery and a contact form',
    'A fitness coach offering classes and personal training plans',
  ],
  blog: [
    'A personal technology and design journal with a calm, minimal feel',
    'A travel and food stories blog with bold headlines and orange accents',
    'A parenting tips blog with a newsletter sign-up',
    'A book review blog with a reading list and categories',
    'A startup news blog with featured stories and an about page',
    'A fitness journey blog with weekly progress posts',
  ],
  portfolio: [
    'A freelance product designer showing selected projects and contact details',
    'A photography portfolio with clean dark charcoal styling',
    'A web developer portfolio with projects, skills and a contact form',
    'An illustrator portfolio with a bright gallery and a shop link',
    'A video editor showreel with client logos and testimonials',
    'An architect portfolio with large project images and a short bio',
  ],
  store: [
    'An online shop for handmade candles with a featured products section',
    'A clothing boutique with new arrivals, sizes and delivery details',
    'A jewellery store with a gallery, reviews and a gift guide',
    'A plant shop with care tips and a seasonal offers banner',
    'A pet supplies store with categories and a loyalty offer',
    'A coffee roaster selling beans online with a subscription option',
  ],
  agency: [
    'A digital marketing agency with services, case studies and pricing',
    'A branding studio showing past work and a simple process',
    'A web design agency with a bold hero and a free quote button',
    'A social media agency with packages and client reviews',
    'A recruitment agency for tech roles with job categories',
    'A creative video agency with a showreel and a team section',
  ],
  restaurant: [
    'A cosy Italian restaurant with a menu, opening hours and bookings',
    'A street food truck with todays specials and locations',
    'A coffee shop with a breakfast menu and a gallery of the space',
    'A bakery and cafe with signature bakes and online orders',
    'A sushi restaurant with an elegant dark style and a booking button',
    'A family restaurant with a kids menu and catering for events',
  ],
  healthcare: [
    'A family dental clinic with treatments, team and an appointment button',
    'A physiotherapy clinic with services, pricing and patient reviews',
    'A yoga and wellness studio with a class timetable',
    'A mental health counselling practice with a calm, gentle look',
    'A veterinary clinic with services, emergency contact and opening hours',
    'A skin care clinic with treatments and before and after photos',
  ],
  education: [
    'An online coding school with courses, mentors and a sign-up button',
    'A maths tutoring service with plans, results and a free trial',
    'A language school with levels, a timetable and student stories',
    'A music academy with instruments, teachers and a booking form',
    'A university department page with programmes and admissions details',
    'A kids art class with a gallery of work and term dates',
  ],
  coming_soon: [
    'A sleek coming soon page for a new SaaS launch with an email button',
    'A minimalist brand launch teaser in black and teal',
    'A product pre-launch page with a countdown and a waiting list',
    'A new restaurant opening soon with the date and a booking link',
    'An app launch teaser with three highlights and a sign-up',
    'A fashion label coming soon page with a bold image and a newsletter',
  ],
};

// "v2": chats saved before the mix-up fix could hold another domain's messages, so they are not read any more.
const chatStorageKey = (domainId: string) => `zoiko.builder.chat.v2.${domainId}`;
const LEGACY_CHAT_KEY_PREFIX = 'zoiko.builder.chat.';

function removeLegacyChats() {
  if (typeof window === 'undefined') return;
  try {
    const old: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith(LEGACY_CHAT_KEY_PREFIX) && !k.startsWith(`${LEGACY_CHAT_KEY_PREFIX}v2.`)) old.push(k);
    }
    old.forEach((k) => window.localStorage.removeItem(k));
  } catch {
    // Storage unavailable: nothing to clean.
  }
}

function loadStoredChat(domainId: string): ChatTurn[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(chatStorageKey(domainId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (t): t is ChatTurn =>
        Boolean(t) && (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string',
    );
  } catch {
    return [];
  }
}

async function extractDocxText(buffer: ArrayBuffer): Promise<string> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  // Locate End of Central Directory (PK\x05\x06)
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65558); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return '';
  let offset = view.getUint32(eocd + 16, true);
  const total = view.getUint16(eocd + 10, true);
  const dec = new TextDecoder();
  for (let n = 0; n < total && offset + 46 <= bytes.length; n++) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compSize = view.getUint32(offset + 20, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localOff = view.getUint32(offset + 42, true);
    const name = dec.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));
    offset += 46 + nameLen + extraLen + commentLen;
    if (name !== 'word/document.xml') continue;
    const lNameLen = view.getUint16(localOff + 26, true);
    const lExtraLen = view.getUint16(localOff + 28, true);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const slice = bytes.subarray(dataStart, dataStart + compSize);
    let xml = '';
    if (method === 0) {
      xml = dec.decode(slice);
    } else if (method === 8 && typeof DecompressionStream !== 'undefined') {
      const ds = new DecompressionStream('deflate-raw');
      const stream = new Blob([slice]).stream().pipeThrough(ds);
      xml = await new Response(stream).text();
    }
    return xml
      .replace(/<\/w:p>/g, '\n')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/[ \t]+/g, ' ')
      .replace(/\n\s*\n+/g, '\n')
      .trim();
  }
  return '';
}

async function extractDocumentText(file: File): Promise<string> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.txt') || lower.endsWith('.md') || lower.endsWith('.csv') || lower.endsWith('.json')) {
    return (await file.text()).replace(/\s+/g, ' ').trim();
  }
  if (lower.endsWith('.docx')) {
    const text = await extractDocxText(await file.arrayBuffer());
    if (!text) throw new Error('Could not read text from this Word document. Try saving as .txt or pasting the text.');
    return text;
  }
  if (lower.endsWith('.pdf')) {
    const raw = new TextDecoder('latin1').decode(await file.arrayBuffer());
    const parts: string[] = [];
    const regex = /\(([^()\\]{3,}(?:\\.[^()\\]*)*)\)\s*Tj/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(raw)) !== null) {
      const cleaned = m[1]!.replace(/\\([()\\])/g, '$1').replace(/[^\x20-\x7E]/g, ' ').trim();
      if (cleaned) parts.push(cleaned);
    }
    const text = parts.join(' ').replace(/\s+/g, ' ').trim();
    if (!text) throw new Error('Could not extract text from this PDF (it may be compressed or scanned). Try a .docx/.txt file or paste your text.');
    return text;
  }
  throw new Error('Supported files: PNG, JPEG, WebP images, or .txt, .md, .docx, .pdf documents.');
}

const SOCIAL_ROWS = STARTER_SOCIAL_PLATFORMS.map((p) => [p, STARTER_SOCIAL_INFO[p].label, STARTER_SOCIAL_INFO[p].placeholder] as const);

async function compressImageToDataUrl(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Please upload a PNG, JPEG, or WebP image.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image.'));
      el.src = objectUrl;
    });
    const maxDim = 960;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Browser canvas is unavailable.');
    ctx.drawImage(img, 0, 0, width, height);
    for (const quality of [0.82, 0.68, 0.52, 0.38]) {
      const url = canvas.toDataURL('image/jpeg', quality);
      if (url.length <= 155_000) return url;
    }
    throw new Error('Image is too large even after compression. Please pick a smaller image.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * A logo for the header or footer: empty margins (transparent or plain background) are trimmed off so the picture
 * fills its height, and PNG is kept so a see-through background stays see-through.
 */
async function prepareLogoDataUrl(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Please upload a PNG, JPEG, or WebP image.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image.'));
      el.src = objectUrl;
    });
    const maxDim = 640;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const src = document.createElement('canvas');
    src.width = w;
    src.height = h;
    const sctx = src.getContext('2d', { willReadFrequently: true });
    if (!sctx) throw new Error('Browser canvas is unavailable.');
    sctx.drawImage(img, 0, 0, w, h);
    const px = sctx.getImageData(0, 0, w, h).data;
    const bg = [px[0]!, px[1]!, px[2]!, px[3]!];
    const isBlank = (i: number) => {
      const a = px[i + 3]!;
      if (a < 16) return true;
      if (bg[3]! < 16) return false;
      return Math.abs(px[i]! - bg[0]!) < 14 && Math.abs(px[i + 1]! - bg[1]!) < 14 && Math.abs(px[i + 2]! - bg[2]!) < 14;
    };
    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!isBlank((y * w + x) * 4)) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) {
      minX = 0;
      minY = 0;
      maxX = w - 1;
      maxY = h - 1;
    }
    const cw = maxX - minX + 1;
    const ch = maxY - minY + 1;
    for (const k of [1, 0.75, 0.55, 0.4]) {
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round(cw * k));
      out.height = Math.max(1, Math.round(ch * k));
      const octx = out.getContext('2d');
      if (!octx) throw new Error('Browser canvas is unavailable.');
      octx.drawImage(src, minX, minY, cw, ch, 0, 0, out.width, out.height);
      const png = out.toDataURL('image/png');
      if (png.length <= 155_000) return png;
      const webp = out.toDataURL('image/webp', 0.85);
      if (/^data:image\/webp/.test(webp) && webp.length <= 155_000) return webp;
    }
    throw new Error('Logo is too large even after resizing. Please pick a smaller image.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** The header, its site name and the footer belong to the whole site, not to one page. */
function isSharedChromeTarget(t: BuilderEditTarget | null): boolean {
  return t?.kind === 'headerSection' || t?.kind === 'footerSection' || t?.kind === 'siteTitle';
}

/** Sets or clears a block's header-menu name and keeps a saved menu in step. */
function applyMenuLabel(draft: StarterPageContent, index: number, navLabel: string | undefined): StarterPageContent {
  const sections = draft.sections.map((s, i) => {
    if (i !== index) return s;
    const { navLabel: _drop, ...rest } = s;
    return navLabel === undefined ? rest : { ...rest, navLabel };
  });
  return syncStarterMenuLink({ ...draft, sections }, `#${starterSectionAnchor(index)}`, navLabel === undefined ? null : navLabel, 'section');
}

/** After a block's settings changed: if its menu option changed, keep a saved menu in step. */
function withMenuSync(next: StarterPageContent, path: number[], patch: Partial<StarterPageSection>): StarterPageContent {
  if (!('navLabel' in patch) || path.length !== 1) return next;
  return syncStarterMenuLink(next, `#${starterSectionAnchor(path[0]!)}`, patch.navLabel === undefined ? null : patch.navLabel, 'section');
}

/** Names and visibility of the Home, About and Contact menu items, with a saved menu kept in step. */
function applyFixedMenu(
  draft: StarterPageContent,
  names: { home?: string; about?: string; contact?: string },
  hidden: Array<'home' | 'about' | 'contact'>,
): StarterPageContent {
  let next: StarterPageContent = {
    ...draft,
    menuNames: Object.keys(names).length ? names : undefined,
    menuHidden: hidden.length ? hidden : undefined,
  };
  const parts = [
    ['home', 'Home'],
    ['about', 'About'],
    ['contact', 'Contact'],
  ] as const;
  for (const [p, def] of parts) {
    next = syncStarterMenuLink(next, `#${STARTER_ANCHORS[p]}`, hidden.includes(p) ? null : names[p] || def, p);
  }
  return next;
}

function normalizeHexColorInput(raw: string): string | null {
  const v = raw.replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(v)) return '#' + v.toLowerCase();
  if (/^[0-9a-fA-F]{3}$/.test(v)) return '#' + v.split('').map((c) => c + c).join('').toLowerCase();
  return null;
}

export function WebsiteBuilderWorkspace({ initialDomainId }: { initialDomainId?: string }) {
  const { notify, user: portalUser } = usePortal();

  const [domains, setDomains] = useState<ManagedDomainDto[]>([]);
  const [selectedDomainId, setSelectedDomainId] = useState<string>(initialDomainId ?? '');
  const [loadingDomains, setLoadingDomains] = useState(true);
  const [loadingPage, setLoadingPage] = useState(false);

  const [page, setPage] = useState<StarterPageDto | null>(null);
  const [draft, setDraftRaw] = useState<StarterPageContent | null>(null);
  const [undoStack, setUndoStack] = useState<StarterPageContent[]>([]);
  const [redoStack, setRedoStack] = useState<StarterPageContent[]>([]);
  const draftRef = useRef<StarterPageContent | null>(null);
  draftRef.current = draft;
  const undoRef = useRef<StarterPageContent[]>([]);
  undoRef.current = undoStack;
  const redoRef = useRef<StarterPageContent[]>([]);
  redoRef.current = redoStack;

  const setDraft = useCallback((next: StarterPageContent | null) => {
    const cur = draftRef.current;
    if (cur && next && next !== cur) {
      setUndoStack((prev) => [...prev.slice(-49), cur]);
      setRedoStack([]);
    }
    setDraftRaw(next);
  }, []);

  const handleUndo = useCallback(() => {
    const prev = undoRef.current;
    if (prev.length === 0) return;
    const target = prev[prev.length - 1]!;
    const cur = draftRef.current;
    setUndoStack(prev.slice(0, -1));
    if (cur) setRedoStack((r) => [...r.slice(-49), cur]);
    setDraftRaw(target);
  }, []);

  const handleRedo = useCallback(() => {
    const nextStack = redoRef.current;
    if (nextStack.length === 0) return;
    const target = nextStack[nextStack.length - 1]!;
    const cur = draftRef.current;
    setRedoStack(nextStack.slice(0, -1));
    if (cur) setUndoStack((u) => [...u.slice(-49), cur]);
    setDraftRaw(target);
  }, []);

  useEffect(() => {
    setUndoStack([]);
    setRedoStack([]);
  }, [selectedDomainId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (e.key.toLowerCase() === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
        } else if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) {
          e.preventDefault();
          handleRedo();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [publishedHtml, setPublishedHtml] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<'draft' | 'published'>('draft');
  const [connection, setConnection] = useState<SiteConnectionDto | null>(null);
  const [expiryNotice, setExpiryNotice] = useState<string>('');
  const [categories, setCategories] = useState<StarterPageCategoryInfo[]>([]);

  // Onboarding steps when no page exists yet (or when user clicks Guided Setup): 'category' -> 'questions' -> 'prompt'
  const [onboardingStep, setOnboardingStep] = useState<'category' | 'questions' | 'brand' | 'content' | 'finish' | 'review' | 'prompt'>('category');
  // Answers to the guided questions. `intake` is what is sent with the first build.
  const [intakeForm, setIntakeForm] = useState<IntakeFormState>(() => emptyIntakeForm());
  const [intake, setIntake] = useState<StarterIntake | undefined>(undefined);
  const [forceOnboarding, setForceOnboarding] = useState(false);
  // The "Other" kind of site: the customer describes it in their own words.
  const [otherOpen, setOtherOpen] = useState(false);
  const [otherText, setOtherText] = useState('');
  const [showColorMenu, setShowColorMenu] = useState(false);
  const colorMenuRef = useRef<HTMLDivElement | null>(null);
  // Width of the chat/edit panel as a share of the editor (drag the divider to change it).
  const [splitFrac, setSplitFrac] = useState(() => {
    if (typeof window === 'undefined') return 0.3;
    const v = Number(window.localStorage.getItem('zoiko.builder.split.v1'));
    return v >= 0.25 && v <= 0.7 ? v : 0.3;
  });
  const splitGridRef = useRef<HTMLDivElement | null>(null);
  const startSplitDrag = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const grid = splitGridRef.current;
    if (!grid) return;
    e.preventDefault();
    const rect = grid.getBoundingClientRect();
    let latest = 0;
    const move = (ev: PointerEvent) => {
      latest = Math.min(0.7, Math.max(0.25, (ev.clientX - rect.left) / rect.width));
      setSplitFrac(latest);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
      if (latest) window.localStorage.setItem('zoiko.builder.split.v1', String(latest));
    };
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'col-resize';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }, []);
  const onboardingFileRef = useRef<HTMLInputElement | null>(null);
  const editorFileRef = useRef<HTMLInputElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const [leftTab, setLeftTab] = useState<'chat' | 'edit' | 'pages'>('chat');
  // The extra page being shown in the preview while the Pages tab is open (null: the home page).
  const [previewPagePath, setPreviewPagePath] = useState<string | null>(null);
  // Edit Fields always edits the Home page, so a page opened earlier in the Pages tab must not carry over into the chat.
  useEffect(() => {
    if (leftTab === 'edit') setPreviewPagePath(null);
  }, [leftTab]);
  const [editOverviewTab, setEditOverviewTab] = useState<'widgets' | 'navigator'>('widgets');
  const [widgetSearch, setWidgetSearch] = useState('');
  const [inspectorTab, setInspectorTab] = useState<'content' | 'style' | 'advanced'>('content');
  const [cardStyleSubTarget, setCardStyleSubTarget] = useState<'block' | 'icon' | 'title' | 'body' | 'button'>('block');
  const [navDragIdx, setNavDragIdx] = useState<number | null>(null);
  const [navDropIdx, setNavDropIdx] = useState<number | null>(null);
  const [selectedTarget, setSelectedTarget] = useState<BuilderEditTarget | null>(null);
  const [measuredSize, setMeasuredSize] = useState<{ width: number; height: number } | null>(null);
  const [fontSizeInput, setFontSizeInput] = useState('');
  const [imgWidthInput, setImgWidthInput] = useState('');
  const [imgHeightInput, setImgHeightInput] = useState('');
  const [boxWidthInput, setBoxWidthInput] = useState('');
  const [boxHeightInput, setBoxHeightInput] = useState('');
  const [radiusInput, setRadiusInput] = useState('');
  const [cropModalOpen, setCropModalOpen] = useState(false);
  const [cropBox, setCropBox] = useState({ xPct: 10, yPct: 10, wPct: 80, hPct: 80 });
  const [colorInput, setColorInput] = useState('');
  const [bgColorInput, setBgColorInput] = useState('');
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  // The tablet view uses the desktop layout in a narrower frame.
  const [tablet, setTablet] = useState(false);
  // The edit bar above a selected element only shows while Edit is switched on (bottom bar).
  const [editBarOn, setEditBarOn] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(true);
  // Leaving the editor with changes that are not saved asks first: save as a draft, or not.
  const router = useRouter();
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const [leaveBusy, setLeaveBusy] = useState(false);
  const dirtyRef = useRef(false);
  useEffect(() => {
    // Closing the tab or window: the browser shows its own "leave site?" message (it cannot be customised).
    const warn = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  // Voice input: the browser turns speech into text, which is added to the message box.
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  function toggleVoice() {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    type Rec = {
      lang: string;
      interimResults: boolean;
      continuous: boolean;
      onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
      onend: (() => void) | null;
      onerror: (() => void) | null;
      start: () => void;
      stop: () => void;
    };
    const w = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      notify({ type: 'info', message: 'Voice input is not available in this browser. Try Chrome or Edge.' });
      return;
    }
    const rec = new Ctor();
    rec.lang = navigator.language || 'en-US';
    rec.interimResults = false;
    rec.continuous = false;
    rec.onresult = (e) => {
      const said = Array.from(e.results)
        .map((r) => r[0]?.transcript ?? '')
        .join(' ')
        .trim();
      if (said) setInstruction((prev) => (prev ? prev.trimEnd() + ' ' : '') + said);
    };
    rec.onend = () => {
      setListening(false);
      recognitionRef.current = null;
    };
    rec.onerror = () => {
      notify({ type: 'error', message: 'Could not hear you. Check that the microphone is allowed for this site.' });
    };
    recognitionRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  }
  // The share panel: a public link to the saved draft, with a QR code.
  const [shareOpen, setShareOpen] = useState(false);
  const [share, setShare] = useState<StarterShareDto | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [shareCopied, setShareCopied] = useState(false);
  const shareRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!shareOpen) return;
    const close = (e: MouseEvent) => {
      if (shareRef.current && !shareRef.current.contains(e.target as Node)) setShareOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [shareOpen]);

  // Guided onboarding inputs
  const [category, setCategory] = useState<StarterPageCategory>('business');
  const [siteTitle, setSiteTitle] = useState('');
  const [description, setDescription] = useState('');
  const [colorPreference, setColorPreference] = useState('#0a7c78');
  const [pendingMediaDataUrl, setPendingMediaDataUrl] = useState<string | null>(null);
  // Files attached to the next chat message (kept until it is sent).
  const [chatImage, setChatImage] = useState<{ name: string; dataUrl: string } | null>(null);
  const [chatDoc, setChatDoc] = useState<{ name: string; text: string } | null>(null);
  const chatFileRef = useRef<HTMLInputElement | null>(null);
  const [attachedDocName, setAttachedDocName] = useState<string | null>(null);
  const [attachedDocText, setAttachedDocText] = useState<string | null>(null);
  const [dragSectionIdx, setDragSectionIdx] = useState<number | null>(null);
  const [dragOverSectionIdx, setDragOverSectionIdx] = useState<number | null>(null);
  const [dragBlockPreset, setDragBlockPreset] = useState<{
    kind: StarterWidgetKind;
    title: string;
    body: string;
    icon: string;
    sample?: boolean;
  } | null>(null);
  const [promptDropActive, setPromptDropActive] = useState(false);

  // Conversational refinement state
  const [instruction, setInstruction] = useState('');
  const [chatHistory, setChatHistory] = useState<ChatTurn[]>([]);
  // Which domain the chat on screen belongs to, so one domain's chat is never saved under another's name.
  const chatOwnerRef = useRef('');
  useEffect(() => {
    removeLegacyChats();
  }, []);
  const loadSeqRef = useRef(0);

  // Busy & confirmation states
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fillingImages, setFillingImages] = useState(false);
  /** Whether the server can draw pictures (needs an image key). The "Draw with AI" controls only show when it can. */
  const [imagesEnabled, setImagesEnabled] = useState(false);
  useEffect(() => {
    if (!selectedDomainId) return;
    let cancelled = false;
    getStarterImageStatus(selectedDomainId)
      .then((st) => { if (!cancelled) setImagesEnabled(Boolean(st.enabled)); })
      .catch(() => { if (!cancelled) setImagesEnabled(false); });
    return () => { cancelled = true; };
  }, [selectedDomainId]);
  const [publishing, setPublishing] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  // Publishing a draft that has no domain yet: the domain picked, and which domains already carry a website.
  const [publishDomainId, setPublishDomainId] = useState('');
  const [usedDomainIds, setUsedDomainIds] = useState<Set<string>>(new Set());
  const [rulesTicked, setRulesTicked] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [changedElsewhere, setChangedElsewhere] = useState(false);
  const [replaceConflictPrompt, setReplaceConflictPrompt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Zalfie plan and credits. All of this stays quiet unless credits or plans are switched on for the account.
  const [creditQuote, setCreditQuote] = useState<ZalfieCreditQuote | null>(null);
  const [creditConfirm, setCreditConfirm] = useState<ZalfieCreditQuote | null>(null);
  const creditResolver = useRef<((ok: boolean) => void) | null>(null);
  const [planSignal, setPlanSignal] = useState(0); // opens the plan chooser
  const [planRefresh, setPlanRefresh] = useState(0); // re-reads the plan after something changed

  // `selectedDomainId` is the project's id. For a site made before projects existed it is its domain's id.
  const keyDomain = useMemo(() => domains.find((d) => d.domainId === selectedDomainId) ?? null, [domains, selectedDomainId]);
  // The domain the website is on (null while it is only a draft). Plans, credits and the connection belong to it.
  const attachedDomainId = page ? page.domainId : keyDomain?.domainId ?? null;
  const selectedDomain = useMemo(
    () => domains.find((d) => d.domainId === attachedDomainId) ?? null,
    [domains, attachedDomainId],
  );

  const activeCategoryInfo = useMemo(
    () => categories.find((c) => c.id === category) ?? categories[0] ?? null,
    [categories, category],
  );

  // Opened from the Zalfie logo (?start=1): begin at the first step, where the project is discussed.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('start') !== '1') return;
    setForceOnboarding(true);
    setOnboardingStep('category');
    url.searchParams.delete('start');
    window.history.replaceState(null, '', url.pathname + url.search);
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingDomains(true);
    listManagedDomains()
      .then((rows) => {
        if (!active) return;
        setDomains(rows);
        if (initialDomainId) {
          // The id may belong to a project that has no domain yet, so it is used as given.
          setSelectedDomainId(initialDomainId);
        } else if (rows[0]) {
          const activeRow = rows.find((r) => r.lifecycleState === 'ACTIVE') ?? rows[0];
          setSelectedDomainId(activeRow.domainId);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load your domains');
      })
      .finally(() => {
        if (active) setLoadingDomains(false);
      });
    return () => {
      active = false;
    };
  }, [initialDomainId]);

  const loadDomainPage = useCallback(async (domainId: string, domainName?: string) => {
    if (!domainId) return;
    const seq = ++loadSeqRef.current;
    chatOwnerRef.current = '';
    setChatHistory([]);
    setChatImage(null);
    setChatDoc(null);
    setLoadingPage(true);
    setError(null);
    setConfirmPublish(false);
    setReplaceConflictPrompt(null);
    try {
      const data = await getStarterPage(domainId);
      if (seq !== loadSeqRef.current) return; // the customer already switched to another domain
      setPage(data.page);
      setDraft(data.page?.draft ?? null);
      setPreviewHtml(data.previewHtml);
      setPublishedHtml(data.publishedHtml ?? null);
      setPreviewMode('draft');
      setConnection(data.connection);
      setExpiryNotice(data.expiryNotice);
      setCategories(data.categories);
      chatOwnerRef.current = domainId;
      setChatHistory(data.page ? loadStoredChat(domainId) : []);
      if (data.page) {
        setCategory(data.page.draft.category);
        setSiteTitle(data.page.draft.siteTitle);
        setDescription(data.page.draft.description);
        setColorPreference(data.page.draft.accentColor);
        setPendingMediaDataUrl(data.page.draft.mediaDataUrl ?? null);
      } else {
        const cleanName = (domainName ?? '').split('.')[0] ?? '';
        const pretty = cleanName ? cleanName.charAt(0).toUpperCase() + cleanName.slice(1) : '';
        setSiteTitle(pretty);
        setDescription('');
        setColorPreference('#0a7c78');
        setPendingMediaDataUrl(null);
        setCategory(data.categories[0]?.id ?? 'business');
        setOnboardingStep('category');
      }
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setError(err instanceof Error ? err.message : 'Unable to load website builder');
    } finally {
      if (seq === loadSeqRef.current) setLoadingPage(false);
    }
  }, []);

  useEffect(() => {
    if (!showColorMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (colorMenuRef.current && !colorMenuRef.current.contains(e.target as Node)) {
        setShowColorMenu(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [showColorMenu]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chatHistory]);

  useEffect(() => {
    const owner = chatOwnerRef.current;
    if (!owner || typeof window === 'undefined') return;
    try {
      if (chatHistory.length > 0) {
        try {
          window.localStorage.setItem(chatStorageKey(owner), JSON.stringify(chatHistory.slice(-15)));
        } catch {
          const compact = chatHistory.slice(-40).map((t) => ({ role: t.role, text: t.text }));
          window.localStorage.setItem(chatStorageKey(owner), JSON.stringify(compact));
        }
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [chatHistory]);

  useEffect(() => {
    if (selectedDomainId) {
      loadDomainPage(selectedDomainId, keyDomain?.nameULabel);
    }
  }, [selectedDomainId, keyDomain?.nameULabel, loadDomainPage]);

  /** An image sent on its own in the chat: it becomes the page's main picture, with no rewrite of the text. */
  async function applyChatImageOnly(image: { name: string; dataUrl: string }, asBackground = false, userText = '') {
    if (!selectedDomainId || !draft) return;
    setGenerating(true);
    setError(null);
    const snap = JSON.parse(JSON.stringify(draft)) as StarterPageContent;
    setChatHistory((prev) => [...prev, { role: 'user', text: [userText, `📎 ${image.name}`].filter(Boolean).join('\n'), snapshot: snap }]);
    setChatImage(null);
    if (asBackground) setInstruction('');
    try {
      const saved = await saveStarterPageDraft(
        selectedDomainId,
        asBackground ? { ...draft, backgroundImageDataUrl: image.dataUrl } : { ...draft, mediaDataUrl: image.dataUrl },
      );
      setPage(saved.page);
      setDraft(saved.page.draft);
      setPreviewHtml(saved.previewHtml);
      setPreviewMode('draft');
      setPendingMediaDataUrl(saved.page.draft.mediaDataUrl ?? null);
      setChatHistory((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: asBackground
            ? 'Added your image as the page background. Use Page effects in Edit Fields to make it lighter or darker, or remove it.'
            : 'Added your image as the main picture on the page. Use Edit Fields to add more photos or move it.',
        },
      ]);
      notify({ type: 'success', message: 'Image added to your draft' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not add the image';
      setChatImage(image);
      setError(msg);
      setChatHistory((prev) => [...prev, { role: 'assistant', text: msg }]);
      notify({ type: 'error', message: msg });
    } finally {
      setGenerating(false);
    }
  }

  async function handleChatFile(file: File) {
    setError(null);
    try {
      if (['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
        setChatImage({ name: file.name, dataUrl: await compressImageToDataUrl(file) });
      } else {
        const text = (await extractDocumentText(file)).slice(0, 600);
        setChatDoc({ name: file.name, text });
      }
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Unable to read that file' });
    }
  }

  /**
   * Before an AI action: find out what it costs. Returns the proof of agreement to send with the request, null when
   * nothing is charged, or 'stop' when the customer cannot or does not want to go ahead.
   */
  async function agreeCredits(text: string): Promise<{ idempotencyKey: string; confirmedMaxUnits: number } | null | 'stop'> {
    if (!selectedDomainId) return 'stop';
    if (!attachedDomainId) return null; // a draft with no domain yet is not metered
    let q: ZalfieCreditQuote;
    try {
      q = await zalfieApi.creditQuote(attachedDomainId, text);
    } catch {
      return null; // the server decides; if a quote was needed it will say so
    }
    setCreditQuote(q);
    if (!q.metered) return null;
    if (!q.canGenerate) {
      const msg = q.trialsPaused
        ? 'Free previews are paused for a short while. Please try again later, or choose a plan to start now.'
        : 'You cannot make changes right now. Choose a plan to keep going.';
      setError(msg);
      notify({ type: 'error', message: msg });
      setPlanSignal((n) => n + 1);
      return 'stop';
    }
    if (needsConfirmation(q)) {
      setCreditConfirm(q);
      const ok = await new Promise<boolean>((resolve) => {
        creditResolver.current = resolve;
      });
      setCreditConfirm(null);
      if (!ok) return 'stop';
    }
    return { idempotencyKey: newRequestKey(), confirmedMaxUnits: q.maxUnits };
  }

  // The cost shown beside the chat: what the next change would use, and what is left.
  const hasDraftForQuote = Boolean(draft);
  const typingForQuote = instruction.trim() !== '';
  useEffect(() => {
    if (!attachedDomainId) {
      setCreditQuote(null);
      return;
    }
    let live = true;
    zalfieApi
      .creditQuote(attachedDomainId, typingForQuote && hasDraftForQuote ? 'x' : '')
      .then((q) => live && setCreditQuote(q))
      .catch(() => live && setCreditQuote(null));
    return () => {
      live = false;
    };
  }, [attachedDomainId, hasDraftForQuote, typingForQuote, planRefresh]);

  async function handleGenerate(customInstruction?: string) {
    if (!selectedDomainId) return;
    const startedAt = Date.now();
    const trimmedTitle = (siteTitle || selectedDomain?.nameULabel || 'My Website').trim();
    const imageForChat = customInstruction === undefined ? chatImage : null;
    const docForChat = customInstruction === undefined ? chatDoc : null;
    let nextInstruction = (customInstruction ?? instruction).trim();
    if (!nextInstruction && docForChat) nextInstruction = 'Use the attached document to update my page content.';
    if (!nextInstruction && imageForChat) {
      await applyChatImageOnly(imageForChat);
      return;
    }
    if (imageForChat && /\b(background|backdrop|wallpaper)\b/i.test(nextInstruction)) {
      await applyChatImageOnly(imageForChat, true, nextInstruction);
      return;
    }

    // "Change the main button:" with nothing after it: ask what to change instead of sending a half message.
    if (/^change [^:]{2,60}:\s*$/i.test(nextInstruction)) {
      setInstruction(`${nextInstruction.replace(/\s+$/, '')} `);
      notify({ type: 'info', message: 'Tell me what to change, for example: center, bigger, bold, or a new colour.' });
      return;
    }

    const meter = await agreeCredits(nextInstruction);
    if (meter === 'stop') return;

    setGenerating(true);
    setError(null);

    if (!draft && !nextInstruction) {
      const asked = description.trim() || `Build my ${activeCategoryInfo?.label.toLowerCase() ?? 'starter'} website, ${trimmedTitle}.`;
      setChatHistory((prev) => [...prev, { role: 'user', text: asked.slice(0, 300) }]);
      setLeftTab('chat');
    }

    if (nextInstruction) {
      const snap = draft ? (JSON.parse(JSON.stringify(draft)) as StarterPageContent) : undefined;
      const shown = [nextInstruction, imageForChat ? `📎 ${imageForChat.name}` : '', docForChat ? `📎 ${docForChat.name}` : ''].filter(Boolean).join('\n');
      setChatHistory((prev) => [...prev, { role: 'user', text: shown, ...(snap ? { snapshot: snap } : {}) }]);
      if (!customInstruction) setInstruction('');
      if (imageForChat) setChatImage(null);
      if (docForChat) setChatDoc(null);
    }

    const baseDescription = docForChat
      ? `${description.trim() ? `${description.trim()} — ` : ''}${docForChat.text}`.slice(0, 600)
      : description.trim();
    const combinedDescription = attachedDocText
      ? `${baseDescription ? `${baseDescription} — ` : ''}${attachedDocText}`.slice(0, 600)
      : baseDescription;

    // A request that names one of the separate pages ("add more detail in the about us page") is made on that page.
    const lowerAsk = nextInstruction.toLowerCase();
    const namedPage = nextInstruction
      ? (draft?.pages ?? []).find((p) => new RegExp(`\\b${p.path.slice(1).replace(/-/g, '[ -]')}(?:\\s+(?:us|policy|of use))?\\s+page\\b`).test(lowerAsk) && !/\b(?:add|create|make|need|new)\b[^.]*\b(?:separate|seperate|own|new)\s+page\b/.test(lowerAsk))?.path
      : undefined;

    try {
      const res = await generateStarterPage(selectedDomainId, {
        category,
        siteTitle: trimmedTitle,
        description: combinedDescription,
        colorPreference: colorPreference.trim(),
        instruction: nextInstruction,
        ...(namedPage || (leftTab === 'chat' && previewedPage) ? { targetPage: namedPage ?? previewedPage!.path } : {}),
        ...(desktopStyleKey && !namedPage && !previewedPage ? { selected: desktopStyleKey } : {}),
        // Only a build from the wizard carries the answers (the first build, or a rebuild started from the wizard);
        // the server keeps them with the draft for later edits.
        ...((!draft || forceOnboarding) && !nextInstruction && intake ? { intake: withTypedName(intake, siteTitle) } : {}),
        ...(meter ?? {}),
        ...(chatHistory.length > 0
          ? { recentChat: chatHistory.slice(-4).map((t) => ({ role: t.role, text: t.text.slice(0, 300) })) }
          : {}),
      });
      let activePage = res.page;
      let activeHtml = res.previewHtml;
      if (imageForChat) {
        const savedWithImage = await saveStarterPageDraft(selectedDomainId, { ...activePage.draft, mediaDataUrl: imageForChat.dataUrl });
        activePage = savedWithImage.page;
        activeHtml = savedWithImage.previewHtml;
      }
      if (pendingMediaDataUrl && !activePage.draft.mediaDataUrl) {
        const savedWithMedia = await saveStarterPageDraft(selectedDomainId, {
          ...activePage.draft,
          mediaDataUrl: pendingMediaDataUrl,
        });
        activePage = savedWithMedia.page;
        activeHtml = savedWithMedia.previewHtml;
      }
      setPage(activePage);
      setDraft(activePage.draft);
      // A page the chat just added opens in the Pages tab, ready to edit.
      const knownPaths = new Set((draft?.pages ?? []).map((p) => p.path));
      const newPage = (activePage.draft.pages ?? []).find((p) => !knownPaths.has(p.path));
      if (newPage) {
        setPreviewPagePath(newPage.path);
        setLeftTab('pages');
      }
      setPreviewHtml(activeHtml);
      setPublishedHtml(res.publishedHtml ?? null);
      setPreviewMode('draft');
      setForceOnboarding(false);
      setPlanRefresh((n) => n + 1); // credits were used and a free preview may have just started
      setSiteTitle(activePage.draft.siteTitle);
      setDescription(activePage.draft.description);
      setColorPreference(activePage.draft.accentColor);
      setPendingMediaDataUrl(activePage.draft.mediaDataUrl ?? null);

      const replyText =
        (res.message ??
          (nextInstruction
            ? 'Updated your draft preview on the right. Let me know if you want any other tweaks, or click Publish Live when ready.'
            : 'Your starter homepage draft is ready! Ask me for any changes on the left or switch to Edit Fields to fine-tune.')) +
        (imageForChat ? ' Your image is now the main picture.' : '');
      setChatHistory((prev) => [...prev, { role: 'assistant', text: replyText, seconds: Math.max(1, Math.round((Date.now() - startedAt) / 1000)) }]);
      if (res.source === 'unchanged') {
        notify({ type: 'info', message: replyText });
      } else {
        notify({ type: 'success', message: nextInstruction ? 'Draft updated' : 'Starter homepage generated' });
      }
      if (namedPage) setPreviewPagePath(namedPage); // show the page that was changed
      if (res.focus?.startsWith('page:')) {
        // The page the reply is about is opened in the Pages tab.
        setLeftTab('pages');
        setPreviewPagePath(res.focus.slice(5));
      }
      if (res.focus === 'logo') {
        // A logo is uploaded by hand: open the header settings where the Logo picker is.
        setLeftTab('edit');
        setInspectorTab('content');
        setSelectedTarget({ kind: 'headerSection' });
      }
      if (res.focus === 'footer-social') {
        // Take the customer to the footer's social icons, where the real links are entered.
        setLeftTab('edit');
        setInspectorTab('content');
        setSelectedTarget({ kind: 'footerSection', part: 'follow' });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not generate starter page';
      if (isPlanError(errorCode(err))) setPlanSignal((n) => n + 1);
      setPlanRefresh((n) => n + 1);
      setError(msg);
      if (nextInstruction) {
        setChatHistory((prev) => [...prev, { role: 'assistant', text: msg }]);
      }
      if (imageForChat) setChatImage(imageForChat);
      if (docForChat) setChatDoc(docForChat);
      notify({ type: 'error', message: msg });
    } finally {
      setGenerating(false);
    }
  }

  /** Saves the draft without a message, so a picture is drawn to suit what is on the page now. */
  async function saveBeforeDrawing(): Promise<boolean> {
    if (!selectedDomainId || !draft) return false;
    try {
      const res = await saveStarterPageDraft(selectedDomainId, draft);
      setPage(res.page);
      setPreviewHtml(res.previewHtml);
      setPublishedHtml(res.publishedHtml ?? null);
      setChangedElsewhere(false);
      return true;
    } catch (err) {
      if (isDraftChangedError(err)) {
        setChangedElsewhere(true);
        return false;
      }
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Unable to save the draft first' });
      return false;
    }
  }

  /** Draws a picture for every empty picture spot on the home page and the other pages, and saves the draft. */
  async function handleFillSiteImages() {
    if (!selectedDomainId || !draft || fillingImages) return;
    setFillingImages(true);
    try {
      if (!(await saveBeforeDrawing())) return;
      const r = await fillStarterImages(selectedDomainId, { scope: ['hero', 'gallery', 'card'] });
      setPage(r.page);
      setDraft(r.page.draft);
      setPreviewHtml(r.previewHtml);
      setPublishedHtml(r.publishedHtml ?? null);
      setPendingMediaDataUrl(r.page.draft.mediaDataUrl ?? null);
      notify({ type: r.made > 0 ? 'success' : 'error', message: r.message });
    } catch (err) {
      notify({ type: 'error', message: err instanceof Error ? err.message : 'Could not draw the pictures' });
    } finally {
      setFillingImages(false);
    }
  }

  async function handleSaveDraft() {
    if (!selectedDomainId || !draft) return;
    setSaving(true);
    setError(null);
    try {
      const res = await saveStarterPageDraft(selectedDomainId, draft);
      setPage(res.page);
      setDraft(res.page.draft);
      setPreviewHtml(res.previewHtml);
      setPublishedHtml(res.publishedHtml ?? null);
      setChangedElsewhere(false);
      notify({ type: 'success', message: 'Draft saved' });
    } catch (err) {
      if (isDraftChangedError(err)) {
        setChangedElsewhere(true);
        return;
      }
      const msg = err instanceof Error ? err.message : 'Unable to save draft';
      setError(msg);
      notify({ type: 'error', message: msg });
    } finally {
      setSaving(false);
    }
  }

  /** Opens a block that still holds sample text, so the customer can replace it. */
  function selectSampleBlock(path: number[]) {
    setSelectedTarget({ kind: 'card', index: path[0]!, childPath: path.slice(1) });
    setLeftTab('edit');
  }

  /** Publishing needs every sample block replaced or confirmed. Say so here, before the server has to refuse. */
  async function tryPublish() {
    const samples = draft ? starterSampleBlocks(draft.sections) : [];
    if (samples.length > 0) {
      notify({
        type: 'error',
        message: `${samples.length} block${samples.length === 1 ? ' holds' : 's hold'} sample text (${samples.slice(0, 2).map((b) => b.title).join(', ')}${samples.length > 2 ? ', ...' : ''}). Replace it, confirm it or remove it first.`,
      });
      selectSampleBlock(samples[0]!.path);
      return;
    }
    if (page && !page.domainId) {
      // A draft with no domain yet: find out which domains already carry a website, so only free ones can be chosen.
      try {
        const projects = await listStarterProjects();
        const used = new Set(projects.filter((p) => p.domainId).map((p) => p.domainId as string));
        setUsedDomainIds(used);
        const ready = domains.filter((d) => d.lifecycleState === 'ACTIVE' && !used.has(d.domainId));
        setPublishDomainId(ready.length === 1 ? ready[0]!.domainId : '');
      } catch {
        setUsedDomainIds(new Set());
        setPublishDomainId('');
      }
    }
    setConfirmPublish(true);
  }

  async function handlePublish(replaceExisting = false) {
    if (!selectedDomainId) return;
    setPublishing(true);
    setError(null);
    try {
      if (draft) {
        await saveStarterPageDraft(selectedDomainId, draft);
      }
      if (!page?.domainId && !publishDomainId) {
        setError('Choose the domain this website will go on.');
        return;
      }
      const res = await publishStarterPage(selectedDomainId, replaceExisting, rulesTicked || Boolean(page?.rulesAccepted), page?.domainId ? undefined : publishDomainId);
      setPage(res.page);
      setDraft(res.page.draft);
      setPreviewHtml(res.previewHtml);
      setPublishedHtml(res.publishedHtml ?? null);
      setConnection(res.connection);
      setConfirmPublish(false);
      setReplaceConflictPrompt(null);
      notify({ type: 'success', message: 'Website published live!' });
    } catch (err) {
      if (isDraftChangedError(err)) {
        setChangedElsewhere(true);
        setConfirmPublish(false);
        return;
      }
      const msg = err instanceof Error ? err.message : 'Unable to publish website';
      if (isPlanError(errorCode(err))) setPlanSignal((n) => n + 1); // a free preview cannot publish: offer the plans
      if (msg.toLowerCase().includes('already') || msg.toLowerCase().includes('replace') || msg.toLowerCase().includes('record')) {
        setReplaceConflictPrompt(msg);
      } else {
        setError(msg);
        notify({ type: 'error', message: msg });
      }
    } finally {
      setPublishing(false);
    }
  }

  async function handleRestorePrevious() {
    if (!selectedDomainId) return;
    setPublishing(true);
    setError(null);
    try {
      const res = await restorePreviousStarterPage(selectedDomainId);
      setPage(res.page);
      setPreviewHtml(res.previewHtml);
      setPublishedHtml(res.publishedHtml ?? null);
      setConnection(res.connection);
      setConfirmRestore(false);
      notify({ type: 'success', message: 'Previous version is live again. Your draft was not changed.' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to restore the previous version';
      setError(msg);
      notify({ type: 'error', message: msg });
    } finally {
      setPublishing(false);
    }
  }

  async function handleUnpublish() {
    if (!selectedDomainId) return;
    setPublishing(true);
    setError(null);
    try {
      const res = await unpublishStarterPage(selectedDomainId);
      setPage(res.page);
      if (res.page) setDraft(res.page.draft);
      setPreviewHtml(res.previewHtml);
      setPublishedHtml(res.publishedHtml ?? null);
      setPreviewMode('draft');
      notify({ type: 'info', message: 'Website taken offline (draft kept)' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to unpublish website';
      setError(msg);
      notify({ type: 'error', message: msg });
    } finally {
      setPublishing(false);
    }
  }

  async function handleDiscard() {
    if (!selectedDomainId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await discardStarterPageChanges(selectedDomainId);
      setPage(res.page);
      setDraft(res.page.draft);
      setPreviewHtml(res.previewHtml);
      setPublishedHtml(res.publishedHtml ?? null);
      setPreviewMode('draft');
      notify({ type: 'info', message: 'Reverted to live version' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to discard changes';
      setError(msg);
      notify({ type: 'error', message: msg });
    } finally {
      setSaving(false);
    }
  }

  async function handleFileSelected(file: File, target: 'onboarding' | 'editor') {
    setError(null);
    const isImage = ['image/png', 'image/jpeg', 'image/webp'].includes(file.type);
    try {
      if (!isImage && target === 'onboarding') {
        const extracted = await extractDocumentText(file);
        const snippet = extracted.slice(0, 600);
        setAttachedDocText(snippet);
        setAttachedDocName(file.name);
        if (!description.trim()) setDescription(snippet);
        notify({ type: 'success', message: `Loaded text from ${file.name}` });
        return;
      }
      const dataUrl = await compressImageToDataUrl(file);
      if (target === 'onboarding') {
        setPendingMediaDataUrl(dataUrl);
        notify({ type: 'success', message: 'Image attached to your starter build' });
      } else if (draft) {
        const nextDraft = { ...draft, mediaDataUrl: dataUrl };
        setDraft(nextDraft);
        setPendingMediaDataUrl(dataUrl);
        if (selectedDomainId) {
          const saved = await saveStarterPageDraft(selectedDomainId, nextDraft);
          setPage(saved.page);
          setDraft(saved.page.draft);
          setPreviewHtml(saved.previewHtml);
        }
        notify({ type: 'success', message: 'Image added to your draft' });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to process file';
      setError(msg);
      notify({ type: 'error', message: msg });
    }
  }

  async function handleMediaUpload(e: React.ChangeEvent<HTMLInputElement>, target: 'onboarding' | 'editor') {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await handleFileSelected(file, target);
  }

  async function handleDelete() {
    if (!selectedDomainId) return;
    setSaving(true);
    setError(null);
    try {
      await deleteStarterPage(selectedDomainId);
      setPage(null);
      setDraft(null);
      setPreviewHtml(null);
      setPublishedHtml(null);
      setPreviewMode('draft');
      setChatHistory([]);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.removeItem(chatStorageKey(selectedDomainId));
        } catch {
          // Ignore storage errors
        }
      }
      setOnboardingStep('category');
      notify({ type: 'info', message: 'Starter website deleted' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to delete website';
      setError(msg);
      notify({ type: 'error', message: msg });
    } finally {
      setSaving(false);
    }
  }

  const activeCardPath =
    selectedTarget?.kind === 'card' ? [selectedTarget.index, ...(selectedTarget.childPath ?? [])] : null;
  const activeCardSection =
    activeCardPath && draft ? getSectionAtPath(draft.sections, activeCardPath) : undefined;
  const baseSelectedStyleKey = activeCardPath
    ? `card-${activeCardPath.join('-')}`
    : selectedTarget?.kind === 'contact' && selectedTarget.subTarget
      ? `contact-${selectedTarget.subTarget}`
      : selectedTarget?.kind === 'gridSection' && selectedTarget.part
      ? `gridSection-${selectedTarget.part}`
      : selectedTarget?.kind === 'footerSection' && selectedTarget.part
        ? `footer-${selectedTarget.part}`
        : selectedTarget?.kind ?? null;
  const hasTitleBodyStyleSplit =
    selectedTarget?.kind === 'card' &&
    !['divider', 'spacer', 'button'].includes(activeCardSection?.kind ?? 'card');
  const hasIconStyleSplit =
    selectedTarget?.kind === 'card' &&
    ['card', 'bullets', 'points', 'image_card'].includes(activeCardSection?.kind ?? 'card');
  const hasButtonStyleSplit =
    selectedTarget?.kind === 'card' &&
    ['booking_band', 'pricing_card'].includes(activeCardSection?.kind ?? 'card');
  const desktopStyleKey =
    baseSelectedStyleKey && hasTitleBodyStyleSplit && cardStyleSubTarget !== 'block'
      ? `${baseSelectedStyleKey}-${cardStyleSubTarget}`
      : baseSelectedStyleKey;
  const selectedStyleKey = desktopStyleKey
    ? device === 'mobile'
      ? `mobile:${desktopStyleKey}`
      : desktopStyleKey
    : null;
  const activeElementStyle: StarterBlockStyle =
    device === 'mobile' && desktopStyleKey
      ? { ...(draft?.styles?.[desktopStyleKey] ?? {}), ...(draft?.styles?.[`mobile:${desktopStyleKey}`] ?? {}) }
      : (selectedStyleKey && draft?.styles?.[selectedStyleKey]) || {};

  const defaultFontSizePx = (() => {
    const k = selectedTarget?.kind;
    if (k === 'siteTitle') return 18;
    if (k === 'headline') return 48;
    if (k === 'tagline') return 20;
    if (k === 'description') return 18;
    if (k === 'contact') return selectedTarget?.kind === 'contact' && selectedTarget.subTarget === 'title' ? 24 : 15;
    if (k === 'cta') return 15;
    if (k === 'card') {
      const sk = activeCardSection?.kind ?? 'card';
      if (cardStyleSubTarget === 'title') {
        if (sk === 'heading') return 26;
        if (sk === 'quote') return 13;
        if (sk === 'accordion') return 16;
        if (sk === 'image') return 14;
        return 18;
      }
      if (sk === 'quote') return 17;
      if (sk === 'accordion' || sk === 'image') return 14;
      return 15;
    }
    return 16;
  })();

  useEffect(() => {
    setCardStyleSubTarget(
      selectedTarget?.kind === 'card' && selectedTarget.subTarget ? selectedTarget.subTarget : 'block',
    );
  }, [baseSelectedStyleKey, selectedTarget]);

  useEffect(() => {
    setFontSizeInput(String(activeElementStyle.fontSizePx ?? defaultFontSizePx));
    setImgWidthInput(
      activeElementStyle.imageWidthPx
        ? String(activeElementStyle.imageWidthPx)
        : selectedTarget?.kind === 'media' && measuredSize
          ? String(measuredSize.width)
          : '',
    );
    setImgHeightInput(
      activeElementStyle.imageHeightPx
        ? String(activeElementStyle.imageHeightPx)
        : selectedTarget?.kind === 'media' && measuredSize
          ? String(measuredSize.height)
          : '',
    );
    const hasMeasuredBox = Boolean(measuredSize) && selectedTarget?.kind !== 'media';
    setBoxWidthInput(
      activeElementStyle.boxWidthPx
        ? String(activeElementStyle.boxWidthPx)
        : hasMeasuredBox && measuredSize
          ? String(measuredSize.width)
          : '',
    );
    setBoxHeightInput(
      activeElementStyle.boxHeightPx
        ? String(activeElementStyle.boxHeightPx)
        : hasMeasuredBox && measuredSize
          ? String(measuredSize.height)
          : '',
    );
    setRadiusInput(typeof activeElementStyle.borderRadiusPx === 'number' ? String(activeElementStyle.borderRadiusPx) : '');
    setColorInput(activeElementStyle.color ?? '');
    setBgColorInput(activeElementStyle.bgColor ?? '');
  }, [
    selectedStyleKey,
    selectedTarget?.kind,
    measuredSize,
    activeElementStyle.fontSizePx,
    defaultFontSizePx,
    activeElementStyle.imageWidthPx,
    activeElementStyle.imageHeightPx,
    activeElementStyle.boxWidthPx,
    activeElementStyle.boxHeightPx,
    activeElementStyle.borderRadiusPx,
    activeElementStyle.color,
    activeElementStyle.bgColor,
  ]);

  function updateElementStyle(patch: Partial<StarterBlockStyle>) {
    if (!draft || !selectedStyleKey) return;
    const prev = draft.styles?.[selectedStyleKey] ?? {};
    const nextStyle: StarterBlockStyle = { ...prev, ...patch };
    setDraft({
      ...draft,
      styles: {
        ...(draft.styles ?? {}),
        [selectedStyleKey]: nextStyle,
      },
    });
  }

  function resetElementStyle() {
    if (!draft || !selectedStyleKey || !draft.styles) return;
    const next = { ...draft.styles };
    delete next[selectedStyleKey];
    setDraft({ ...draft, styles: next });
  }

  function applyStyleToAllMatchingBlocks() {
    if (!draft || selectedTarget?.kind !== 'card' || !activeCardSection || !baseSelectedStyleKey) return;
    const targetKind = activeCardSection.kind ?? 'card';
    const prefix = device === 'mobile' ? 'mobile:' : '';
    const suffixes = ['', '-icon', '-title', '-body', '-button'] as const;
    const srcStyles: Record<string, StarterBlockStyle | undefined> = {};
    let hasAnyStyle = false;
    for (const suf of suffixes) {
      const st = draft.styles?.[`${prefix}${baseSelectedStyleKey}${suf}`];
      if (st) {
        srcStyles[suf] = st;
        hasAnyStyle = true;
      }
    }
    const nextStyles = { ...(draft.styles ?? {}) };
    let updatedCount = 0;
    const walk = (list: typeof draft.sections, parentPath: number[]) => {
      list.forEach((sec, idx) => {
        const path = [...parentPath, idx];
        if ((sec.kind ?? 'card') === targetKind) {
          const targetBase = `card-${path.join('-')}`;
          if (targetBase !== baseSelectedStyleKey) {
            updatedCount += 1;
            for (const suf of suffixes) {
              const destKey = `${prefix}${targetBase}${suf}`;
              const st = srcStyles[suf];
              if (st) nextStyles[destKey] = { ...st };
              else delete nextStyles[destKey];
            }
          }
        }
        if (sec.children?.length) walk(sec.children, path);
      });
    };
    walk(draft.sections, []);
    if (updatedCount === 0) {
      notify({ type: 'info', message: `No other ${targetKind.replace(/_/g, ' ')} blocks on this page to update.` });
      return;
    }
    if (!hasAnyStyle) {
      setDraft({ ...draft, styles: nextStyles });
      notify({ type: 'success', message: `Reset style on ${updatedCount} matching block${updatedCount === 1 ? '' : 's'}.` });
      return;
    }
    setDraft({ ...draft, styles: nextStyles });
    notify({ type: 'success', message: `Applied style to ${updatedCount} matching block${updatedCount === 1 ? '' : 's'}.` });
  }

  if (loadingDomains) {
    return <PreparingProjectScreen />;
  }

  if (domains.length === 0) {
    if (error) {
      return (
        <div className="mx-auto max-w-2xl rounded-xl border border-red-200 bg-white p-8 text-center dark:border-red-900/60 dark:bg-[#141414]">
          <p className="text-sm font-medium text-red-700 dark:text-red-300">{error}</p>
          <div className="mt-4 flex justify-center">
            <Button type="button" onClick={() => window.location.reload()}>
              Retry
            </Button>
          </div>
        </div>
      );
    }
    return (
      <div className="mx-auto max-w-2xl rounded-xl border border-neutral-200 bg-white p-8 text-center dark:border-neutral-800 dark:bg-[#141414]">
        <Globe className="mx-auto mb-3 h-10 w-10 text-[#0a7c78]" />
        <h1 className="text-xl font-semibold text-neutral-900 dark:text-neutral-100">No domains in your account yet</h1>
        <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
          Register a domain first and you can build and publish a starter homepage for it right here.
        </p>
        <div className="mt-5 flex justify-center">
          <Link href="/domains/search">
            <Button>Find a Domain</Button>
          </Link>
        </div>
      </div>
    );
  }

  const showOnboardingHero = !loadingPage && (!draft || forceOnboarding);
  const previewedPage = (leftTab === 'pages' || leftTab === 'chat') && previewPagePath && draft ? draft.pages?.find((p) => p.path === previewPagePath) ?? null : null;
  const patchPreviewedPage = (fn: (p: NonNullable<typeof previewedPage>) => NonNullable<typeof previewedPage>) => {
    if (!draft || !previewedPage) return;
    setDraft({ ...draft, pages: (draft.pages ?? []).map((p) => (p.path === previewedPage.path ? fn(p) : p)) });
  };
  const pagePreviewBase = previewedPage && draft ? starterSubPageContent(draft, previewedPage) : null;
  // An empty introduction is not shown on the published page, so hide its placeholder here too.
  const pagePreview = pagePreviewBase && !pagePreviewBase.description?.trim()
    ? { ...pagePreviewBase, styles: { ...(pagePreviewBase.styles ?? {}), descriptionSection: { ...(pagePreviewBase.styles?.descriptionSection ?? {}), hidden: true } } }
    : pagePreviewBase;

  // The top bar. With a project open it moves into the chat panel (like Airo) and the window top stays clear.
  const editorMode = !loadingPage && !showOnboardingHero;
  const unsavedChanges = Boolean(draft && page && JSON.stringify(draft) !== JSON.stringify(page.draft));
  dirtyRef.current = unsavedChanges;
  /** A link out of the editor: with unsaved changes, ask first. */
  const leaveGuard = (href: string) => (e: React.MouseEvent) => {
    if (!unsavedChanges) return;
    e.preventDefault();
    setLeaveTo(href);
  };
  const topBar = (
      <div className="flex flex-wrap items-center justify-between gap-3 px-1 py-0.5">
        <div className="flex items-center gap-3">
          <Link href="/zalfie" onClick={leaveGuard('/zalfie')} aria-label="Zoiko Domains Zalfie, back to your projects" className="flex shrink-0 items-center">
            <span className="text-xl font-extrabold tracking-tight text-neutral-900 dark:text-white">Zalfie<sup className="ml-0.5 text-[9px] font-semibold">TM</sup></span>
          </Link>
          <span aria-hidden="true" className="h-5 w-px bg-neutral-200 dark:bg-neutral-700" />
          <Link
            href="/zalfie"
            onClick={leaveGuard('/zalfie')}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-neutral-100 py-1.5 pl-2 pr-3 text-xs font-semibold text-neutral-700 transition hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700"
          >
            <ChevronLeft className="h-5 w-5" /> Projects
          </Link>
          <PageBackButton
            show={Boolean((draft && !forceOnboarding) || (showOnboardingHero && onboardingStep !== 'category'))}
            onBack={() => {
              if (draft && !forceOnboarding) {
                setOnboardingStep('prompt');
                setForceOnboarding(true);
              } else if (showOnboardingHero && onboardingStep === 'prompt') {
                setOnboardingStep(intake ? 'review' : 'category');
              } else if (showOnboardingHero && onboardingStep === 'review') {
                setOnboardingStep('finish');
              } else if (showOnboardingHero && onboardingStep === 'finish') {
                setOnboardingStep('content');
              } else if (showOnboardingHero && onboardingStep === 'content') {
                setOnboardingStep('brand');
              } else if (showOnboardingHero && onboardingStep === 'brand') {
                setOnboardingStep('questions');
              } else if (showOnboardingHero && onboardingStep === 'questions') {
                setOnboardingStep('category');
              }
            }}
          />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="sr-only">Website Builder</h1>
              {page?.suspended ? (
                <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-medium text-red-700 dark:bg-red-950/60 dark:text-red-300">
                  Suspended
                </span>
              ) : page?.status === 'PUBLISHED' ? (
                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                  Published Live
                </span>
              ) : page ? (
                <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                  Draft
                </span>
              ) : loadingDomains || loadingPage ? null : (
                <span className="rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs font-medium text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                  Not Started
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {forceOnboarding && draft && (
            <Button
              type="button"
              variant="secondary"
              className="!rounded-full"
              onClick={() => setForceOnboarding(false)}
            >
              Back to Editor
            </Button>
          )}
          {page?.status === 'PUBLISHED' && selectedDomain && (
            <a
              href={`https://${selectedDomain.nameULabel}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 px-3.5 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
            >
              Visit Live Site <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      </div>
  );

  return (
    <div className={`flex flex-col gap-2 p-2 lg:min-h-0 lg:flex-1 lg:p-2 ${showOnboardingHero ? 'lg:overflow-y-auto' : 'lg:overflow-hidden'}`}>
      {!editorMode && !loadingPage && topBar}

      {selectedDomain && (
        <ZalfieStatusBanner
          domainId={selectedDomain.domainId}
          domainName={selectedDomain.nameULabel}
          refreshKey={planRefresh}
          openCheckoutSignal={planSignal}
          onChanged={() => setPlanRefresh((n) => n + 1)}
        />
      )}

      {creditQuote && describeCredits(creditQuote) && (
        <p className="text-xs text-neutral-600 dark:text-neutral-300">{describeCredits(creditQuote)}</p>
      )}

      {creditConfirm && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 px-4" role="dialog" aria-modal="true" aria-label="Confirm credits">
          <div className="w-full max-w-[420px] rounded-xl bg-white p-5 shadow-xl dark:bg-neutral-900">
            <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
              {creditConfirm.action === 'full_generation' ? 'Build your website?' : 'Make this change?'}
            </h3>
            <p className="mt-2 text-sm text-neutral-700 dark:text-neutral-300">{describeCredits(creditConfirm)}</p>
            <p className="mt-1 text-xs text-neutral-500">If the AI cannot finish, you are not charged.</p>
            <div className="mt-4 flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => creditResolver.current?.(false)}>Cancel</Button>
              <Button type="button" onClick={() => creditResolver.current?.(true)}>Continue</Button>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {changedElsewhere && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <span className="min-w-0 flex-1">
            This website was changed in another tab or on another device. Your last change was not saved, so nothing was
            overwritten. Reload to see the latest version, then make your change again.
          </span>
          <Button
            type="button"
            onClick={async () => {
              if (!selectedDomainId) return;
              await loadDomainPage(selectedDomainId, selectedDomain?.nameULabel);
              setChangedElsewhere(false);
            }}
          >
            Reload latest version
          </Button>
        </div>
      )}

      {page?.suspended && (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          This starter website has been suspended. Please contact Zoiko Domains support for assistance.
        </div>
      )}

      {connection && page?.status === 'PUBLISHED' && (
        <div className="rounded-2xl bg-white px-4 py-3 text-xs shadow-sm dark:bg-[#141414]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium text-neutral-800 dark:text-neutral-200">
              <CheckCircle2 className={`h-4 w-4 ${connection.state === 'CONNECTED' ? 'text-emerald-600' : 'text-amber-500'}`} />
              <span>{connection.message}</span>
            </div>
            {connection.state === 'WAITING_FOR_DNS' && !connection.managedDns && connection.recordsToAdd.length > 0 && (
              <span className="text-neutral-500 dark:text-neutral-400">
                Add A records at your DNS provider: {connection.recordsToAdd.map((r) => `${r.name} -> ${r.value}`).join(', ')}
              </span>
            )}
          </div>
        </div>
      )}

      {loadingPage ? (
        <PreparingProjectScreen />
      ) : showOnboardingHero && generating && draft ? (
        <PreparingProjectScreen title="Designing your website…" subtitle="writing your pages and choosing the look, usually under a minute" />
      ) : showOnboardingHero && generating ? (
        <FirstBuildScreen request={description.trim() || `Build my ${activeCategoryInfo?.label.toLowerCase() ?? 'starter'} website, ${(siteTitle || selectedDomain?.nameULabel || 'My Website').trim()}.`} />
      ) : showOnboardingHero ? (
        /* Centered Lovable-style Onboarding Hero */
        <div
          className="relative flex flex-col overflow-visible rounded-3xl bg-white px-6 py-10 lg:min-h-0 lg:flex-1 lg:overflow-y-auto [&>*]:w-full [&>*:first-child]:mt-auto [&>*:last-child]:mb-auto shadow-[0_1px_2px_rgba(20,26,16,0.04),0_8px_30px_rgba(20,26,16,0.06)] dark:bg-[#141414] sm:px-12 sm:py-14"
          style={{
            backgroundImage:
              'radial-gradient(120% 90% at 50% 100%, rgba(10,124,120,0.22) 0%, rgba(216,236,54,0.14) 38%, rgba(255,255,255,0) 72%)',
          }}
        >
          {onboardingStep === 'category' ? (
            /* Step 1: Ask Category First */
            <div className="mx-auto max-w-2xl text-center">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3.5 py-1.5 text-xs font-semibold text-neutral-700 shadow-sm backdrop-blur dark:bg-neutral-900/80 dark:text-neutral-200">
                Step 1 of {INTAKE_STEP_TOTAL}
              </span>
              <h2 className="mt-4 text-3xl font-bold tracking-tight text-neutral-900 dark:text-white sm:text-4xl">
                What kind of site are you building?
              </h2>
              <p className="mt-2.5 text-sm text-neutral-600 dark:text-neutral-400 sm:text-base">
                Choose a category first so we can tailor your starter homepage layout.
              </p>

              <div className="mt-9 grid grid-cols-1 gap-4 text-left sm:grid-cols-2">
                {categories.filter((cat) => cat.id !== 'coming_soon').map((cat) => {
                  const active = category === cat.id && !otherOpen;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        // A different website type asks different questions, so earlier answers are cleared.
                        if (cat.id !== category) {
                          setIntakeForm(emptyIntakeForm());
                          setIntake(undefined);
                        }
                        setOtherOpen(false);
                        setCategory(cat.id);
                        setOnboardingStep('questions');
                      }}
                      className={`group flex h-full items-start gap-4 rounded-3xl bg-white p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D8EC36] dark:bg-[#161616] ${active ? 'ring-2 ring-[#D8EC36]' : 'ring-1 ring-neutral-200/70 dark:ring-neutral-800'
                        }`}
                    >
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#D8EC36]/30 text-[#2f3a00] transition group-hover:bg-[#D8EC36] dark:text-[#D8EC36] dark:group-hover:text-[#171717]">
                        <CategoryIcon id={cat.id} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-semibold text-neutral-900 dark:text-neutral-100">{cat.label}</span>
                        <span className="mt-1 block text-[13px] leading-5 text-neutral-500 dark:text-neutral-400">{cat.description}</span>
                      </span>
                      <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-neutral-300 transition group-hover:translate-x-0.5 group-hover:text-neutral-900 dark:group-hover:text-white" />
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setOtherOpen((v) => !v)}
                  aria-expanded={otherOpen}
                  className={`group flex h-full items-start gap-4 rounded-3xl bg-white p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D8EC36] dark:bg-neutral-900 ${otherOpen ? 'ring-2 ring-[#D8EC36]' : 'ring-1 ring-neutral-200 dark:ring-neutral-700'}`}
                >
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#D8EC36]/30 text-[20px] font-semibold text-[#2f3a00] transition group-hover:bg-[#D8EC36] dark:text-[#D8EC36] dark:group-hover:text-[#171717]">+</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold text-neutral-900 dark:text-neutral-100">Other</span>
                    <span className="mt-1 block text-[13px] leading-5 text-neutral-500 dark:text-neutral-400">Something else. Tell us what it is.</span>
                  </span>
                </button>
              </div>
              {otherOpen && (
                <div className="mt-4 rounded-3xl bg-white p-5 text-left shadow-sm ring-1 ring-neutral-200 dark:bg-neutral-900 dark:ring-neutral-700">
                  <label htmlFor="other-kind" className="block text-[14px] font-semibold text-neutral-900 dark:text-neutral-100">
                    What is your website for?
                  </label>
                  <p className="mt-0.5 text-[12.5px] text-neutral-500">For example: a wedding planner, a yoga studio, a local football club.</p>
                  <textarea
                    id="other-kind"
                    value={otherText}
                    onChange={(e) => setOtherText(e.target.value.slice(0, 300))}
                    rows={3}
                    className="mt-3 w-full resize-none rounded-xl border border-neutral-300 bg-white px-3 py-2 text-[14px] text-neutral-900 outline-none focus:border-neutral-500 dark:border-neutral-600 dark:bg-neutral-800 dark:text-neutral-100"
                    placeholder="Describe your website in a sentence or two"
                  />
                  <div className="mt-3 flex justify-end">
                    <Button
                      type="button"
                      disabled={otherText.trim().length < 5}
                      onClick={() => {
                        // Built on the general business layout, with the customer's own words as the starting description.
                        setIntakeForm(emptyIntakeForm());
                        setIntake(undefined);
                        setCategory('business');
                        setDescription(otherText.trim());
                        setOnboardingStep('questions');
                      }}
                    >
                      Continue
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : onboardingStep === 'questions' ? (
            /* Step 2: a few short questions, each skippable with "Decide for me" */
            <IntakeQuestions
              category={category}
              categoryLabel={activeCategoryInfo?.label ?? 'Category'}
              domainLabel={selectedDomain?.nameULabel ?? 'your website'}
              form={intakeForm}
              onChange={setIntakeForm}
              onContinue={() => {
                setIntake(buildIntake(category, intakeForm));
                setSiteTitle(nameFromForm(intakeForm));
                setOnboardingStep('brand');
              }}
              onDecideAll={() => {
                // Only the questions are left to the builder here; the look is chosen on the next step.
                const all = decideQuestions(category, intakeForm);
                setIntakeForm(all);
                setIntake(buildIntake(category, all));
                setSiteTitle('');
                setOnboardingStep('brand');
              }}
            />
          ) : onboardingStep === 'brand' ? (
            /* Step 3: the look and brand, all optional */
            <IntakeBrand
              categoryLabel={activeCategoryInfo?.label ?? 'Category'}
              domainLabel={selectedDomain?.nameULabel ?? 'your website'}
              form={intakeForm}
              onChange={setIntakeForm}
              pickLogo={prepareLogoDataUrl}
              onError={(message) => notify({ type: 'error', message })}
              onContinue={() => {
                setIntake(buildIntake(category, intakeForm));
                setOnboardingStep('content');
              }}
              onDecideAll={() => {
                const all = decideBranding(intakeForm);
                setIntakeForm(all);
                setIntake(buildIntake(category, all));
                setOnboardingStep('content');
              }}
            />
          ) : onboardingStep === 'content' ? (
            /* Step 4: content and links, all optional */
            <IntakeContent
              categoryLabel={activeCategoryInfo?.label ?? 'Category'}
              isStore={category === 'store'}
              form={intakeForm}
              onChange={setIntakeForm}
              pickImage={compressImageToDataUrl}
              onError={(message) => notify({ type: 'error', message })}
              onContinue={() => {
                setIntake(buildIntake(category, intakeForm));
                setOnboardingStep('finish');
              }}
              onDecideAll={() => {
                const all = decideContent(intakeForm);
                setIntakeForm(all);
                setIntake(buildIntake(category, all));
                setOnboardingStep('finish');
              }}
            />
          ) : onboardingStep === 'finish' ? (
            /* Step 5: pages and finish, all optional */
            <div className="mx-auto max-w-2xl text-center">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3.5 py-1.5 text-xs font-semibold text-neutral-700 shadow-sm backdrop-blur dark:bg-neutral-900/80 dark:text-neutral-200">
                Step {INTAKE_STEP_TOTAL} of {INTAKE_STEP_TOTAL} · {activeCategoryInfo?.label ?? 'Category'}
              </span>
              <h2 className="mt-3 text-2xl font-bold tracking-tight text-neutral-900 dark:text-white sm:text-4xl">Pages and finish</h2>
              <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
                Choose any extra pages, whether to show a contact form, and the tone of the writing. Skip anything you like, and we will decide.
              </p>
              <IntakeFinish
                form={intakeForm}
                onChange={(next) => {
                  setIntakeForm(next);
                  setIntake(buildIntake(category, next));
                }}
              />
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => {
                    const all = decideFinish(intakeForm);
                    setIntakeForm(all);
                    setIntake(buildIntake(category, all));
                    setOnboardingStep('review');
                  }}
                  className="rounded-full bg-neutral-100 px-4 py-2 text-sm font-medium text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700"
                >
                  Decide everything for me
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIntake(buildIntake(category, intakeForm));
                    setOnboardingStep('review');
                  }}
                  className="rounded-full bg-[#D8EC36] px-6 py-2 text-sm font-semibold text-[#171717] shadow-sm hover:brightness-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D8EC36]/60"
                >
                  Continue
                </button>
              </div>
            </div>
          ) : onboardingStep === 'review' ? (
            /* After the last step: build now, or add anything else first */
            (() => {
              const made = buildIntake(category, intakeForm);
              const said = made.answers.filter((a) => a.source === 'customer').length;
              const typedName = nameFromForm(intakeForm);
              const lines = [
                `Website type: ${activeCategoryInfo?.label ?? category}`,
                `Name: ${typedName || 'we will suggest one'}`,
                `About you: ${said ? `${said} answer${said === 1 ? '' : 's'} given` : 'we will decide'}`,
                `Look and brand: ${made.branding ? 'your choices' : 'we will choose'}`,
                `Content and links: ${made.content || made.links ? 'your content added' : 'we will write it'}`,
                `Extra pages: ${made.finish?.pages.length ? made.finish.pages.join(', ') : 'none'}`,
              ];
              return (
                <div className="mx-auto max-w-xl text-center">
                  <h2 className="text-2xl font-bold tracking-tight text-neutral-900 dark:text-white sm:text-4xl">Ready to build?</h2>
                  <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
                    That is everything we asked. Build now, or add anything else you want us to know first.
                  </p>
                  <ul className="mt-5 space-y-1.5 rounded-3xl bg-white p-5 text-left text-sm text-neutral-700 shadow-xl shadow-black/5 ring-1 ring-neutral-200/70 dark:bg-[#161616] dark:text-neutral-200 dark:ring-neutral-800" data-testid="build-summary">
                    {lines.map((l) => (
                      <li key={l}>{l}</li>
                    ))}
                  </ul>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => setOnboardingStep('prompt')}
                      className="rounded-full bg-neutral-100 px-5 py-2.5 text-sm font-medium text-neutral-700 hover:bg-neutral-200 dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-neutral-700"
                    >
                      Add more details
                    </button>
                    <button
                      type="button"
                      disabled={generating}
                      onClick={() => {
                        setIntake(made);
                        void handleGenerate();
                      }}
                      className="rounded-full bg-[#171717] px-6 py-2.5 text-sm font-semibold text-[#D8EC36] shadow-sm hover:bg-black disabled:opacity-60 dark:bg-[#D8EC36] dark:text-[#171717]"
                    >
                      Build my website
                    </button>
                  </div>
                </div>
              );
            })()
          ) : (
            /* Optional extra details, then build */
            <div className="mx-auto max-w-2xl text-center">
              <h2 className="text-2xl font-bold tracking-tight text-neutral-900 dark:text-white sm:text-4xl">
                Anything else to add?
              </h2>
              <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
                Tell us anything more about your {activeCategoryInfo?.label.toLowerCase() ?? 'starter'} website, then build.
              </p>

              {/* Centered Lovable-style Prompt Box */}
              <div
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes('Files')) {
                    e.preventDefault();
                    setPromptDropActive(true);
                  }
                }}
                onDragLeave={() => setPromptDropActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setPromptDropActive(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) void handleFileSelected(file, 'onboarding');
                }}
                className={`mt-5 rounded-3xl bg-white p-4 text-left shadow-xl shadow-black/5 transition dark:bg-[#161616] ${promptDropActive
                  ? 'ring-2 ring-[#D8EC36]/70'
                  : 'ring-1 ring-neutral-200/70 dark:ring-neutral-800'
                  }`}
              >
                <div className="mb-2 flex flex-wrap items-center gap-2 border-b border-neutral-100 pb-2 dark:border-neutral-800">
                  <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">Site name:</span>
                  <input
                    value={siteTitle}
                    onChange={(e) => setSiteTitle(e.target.value)}
                    placeholder="e.g. Fresh Bakes Studio"
                    maxLength={80}
                    className="flex-1 bg-transparent text-sm font-medium text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-white"
                  />
                </div>

                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={2}
                  maxLength={600}
                  placeholder={`Ask Zoiko Builder to create a ${activeCategoryInfo?.label.toLowerCase() ?? 'starter'} homepage for...`}
                  className="w-full resize-none bg-transparent text-sm text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100 sm:text-base"
                />

                {/* Bottom Controls Inside Prompt Box */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div ref={colorMenuRef} className="relative flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowColorMenu((v) => !v)}
                      title="Choose accent color"
                      className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span
                        className="h-3 w-3 rounded-full"
                        style={{ backgroundColor: /^#[0-9a-fA-F]{6}$/.test(colorPreference) ? colorPreference : '#0a7c78' }}
                      />
                      <span>Colors</span>
                    </button>

                    <input
                      ref={onboardingFileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,.txt,.md,.csv,.json,.docx,.pdf"
                      className="hidden"
                      onChange={(e) => handleMediaUpload(e, 'onboarding')}
                    />
                    <button
                      type="button"
                      onClick={() => onboardingFileRef.current?.click()}
                      title="Upload image or document (.docx, .pdf, .txt, .md)"
                      className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
                    >
                      <ImagePlus className="h-3.5 w-3.5" />
                      <span>{pendingMediaDataUrl ? 'Change Media' : 'Media / Docs'}</span>
                    </button>
                    {attachedDocName && (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-[11px] text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200">
                        <FileText className="h-3.5 w-3.5 text-[#0a7c78]" />
                        <span className="max-w-[140px] truncate">{attachedDocName}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setAttachedDocName(null);
                            setAttachedDocText(null);
                          }}
                          aria-label="Remove document tag"
                          className="text-neutral-400 hover:text-red-500"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    )}
                    {pendingMediaDataUrl && (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-50 px-2 py-1 text-[11px] text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={pendingMediaDataUrl} alt="Attached media" className="h-4 w-4 rounded object-cover" />
                        <span>Attached</span>
                        <button
                          type="button"
                          onClick={() => setPendingMediaDataUrl(null)}
                          aria-label="Remove attached media"
                          className="text-neutral-400 hover:text-red-500"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    )}

                    {showColorMenu && (
                      <div className="absolute left-0 top-10 z-20 flex w-max max-w-[340px] flex-wrap items-center gap-1.5 rounded-2xl border border-neutral-200 bg-white p-2.5 shadow-lg dark:border-neutral-700 dark:bg-[#1a1a1a]">
                        {COLOR_PRESETS.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              setColorPreference(preset.hex);
                              setShowColorMenu(false);
                            }}
                            title={preset.label}
                            className={`flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] ${colorPreference.toLowerCase() === preset.hex
                              ? 'border-neutral-900 font-semibold dark:border-white'
                              : 'border-neutral-200 dark:border-neutral-700'
                              }`}
                          >
                            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: preset.hex }} />
                            <span>{preset.label}</span>
                          </button>
                        ))}
                        <input
                          type="color"
                          value={/^#[0-9a-fA-F]{6}$/.test(colorPreference) ? colorPreference : '#0a7c78'}
                          onChange={(e) => setColorPreference(e.target.value)}
                          aria-label="Custom accent color"
                          className="h-6 w-7 cursor-pointer rounded border border-neutral-200 bg-transparent p-0.5 dark:border-neutral-700"
                        />
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleGenerate()}
                    disabled={generating}
                    className="inline-flex items-center gap-2 rounded-full bg-neutral-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-neutral-800 disabled:opacity-50 dark:bg-[#D8EC36] dark:text-[#171717] dark:hover:bg-[#cbe028]"
                  >
                    <span>{generating ? 'Building...' : 'Build'}</span>
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              {/* Example Prompt Chips */}
              <div className="mt-6 flex flex-col items-center gap-2.5">
                <p className="m-0 flex items-center gap-1.5 text-[13px] font-semibold text-neutral-800 dark:text-neutral-200">
                  <Sparkles className="h-3.5 w-3.5 text-neutral-500" /> Ideas to get you started
                </p>
                <div className="flex max-w-[880px] flex-wrap items-center justify-center gap-2">
                  {(CATEGORY_PROMPT_EXAMPLES[category] ?? CATEGORY_PROMPT_EXAMPLES.business ?? []).map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => setDescription(example)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-neutral-300/80 bg-white/80 px-3.5 py-1.5 text-[13px] text-neutral-700 backdrop-blur transition hover:border-neutral-400 hover:bg-white dark:border-neutral-700 dark:bg-neutral-900/70 dark:text-neutral-300 dark:hover:bg-neutral-800"
                    >
                      {example}
                      <ArrowRight className="h-3 w-3 shrink-0 text-neutral-400" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Step 3: Split-Screen Editor & Live Preview */
        <div
          ref={splitGridRef}
          style={{ '--zb-cols': `minmax(0,${splitFrac}fr) 14px minmax(0,${1 - splitFrac}fr)` } as React.CSSProperties}
          className="grid grid-cols-1 gap-2 lg:-m-1 lg:min-h-0 lg:flex-1 lg:gap-0 lg:[grid-template-columns:var(--zb-cols)] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden lg:p-1"
        >
          {/* Left Pane: Guided Chat & Manual Editor */}
          <div
            className={`flex min-h-0 flex-col rounded-2xl bg-white p-4 shadow-[0_1px_2px_rgba(20,26,16,0.04),0_8px_30px_rgba(20,26,16,0.06)] dark:bg-[#141414] lg:h-full ${leftTab === 'chat' ? 'lg:overflow-hidden' : 'lg:overflow-y-auto'
              }`}
          >
            {editorMode && <div className="mb-3 shrink-0">{topBar}</div>}
            <div className="mb-3 flex shrink-0 items-center gap-1 rounded-full bg-neutral-100 p-1 dark:bg-neutral-900">
              <button
                type="button"
                onClick={() => {
                  // The Guided Builder edits the page that is open: the home page, or the separate page chosen under Pages.
                  setLeftTab('chat');
                }}
                className={`flex-1 rounded-full px-3 py-1.5 text-xs font-semibold transition ${leftTab === 'chat'
                  ? 'bg-white text-neutral-900 shadow-sm dark:bg-neutral-800 dark:text-white'
                  : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white'
                  }`}
              >
                Guided Builder
              </button>
              <button
                type="button"
                onClick={() => setLeftTab('edit')}
                disabled={!draft}
                className={`flex-1 rounded-full px-3 py-1.5 text-xs font-semibold transition disabled:opacity-40 ${leftTab === 'edit'
                  ? 'bg-white text-neutral-900 shadow-sm dark:bg-neutral-800 dark:text-white'
                  : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white'
                  }`}
              >
                Edit Fields
              </button>
              <button
                type="button"
                onClick={() => setLeftTab('pages')}
                disabled={!draft}
                className={`flex-1 rounded-full px-3 py-1.5 text-xs font-semibold transition disabled:opacity-40 ${leftTab === 'pages'
                  ? 'bg-white text-neutral-900 shadow-sm dark:bg-neutral-800 dark:text-white'
                  : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white'
                  }`}
              >
                Pages
              </button>
            </div>

            {leftTab === 'chat' ? (
              <div className="flex flex-1 min-h-0 flex-col gap-2.5">
                {previewedPage && (
                  <div className="flex shrink-0 items-center justify-between gap-2 rounded-xl bg-neutral-100 px-3 py-1.5 text-xs text-neutral-700 dark:bg-neutral-900 dark:text-neutral-300" data-testid="chat-page-scope">
                    <span>Editing the {previewedPage.title || previewedPage.path} page</span>
                    <button type="button" onClick={() => setPreviewPagePath(null)} className="font-semibold text-neutral-900 underline dark:text-white">
                      Back to Home
                    </button>
                  </div>
                )}
                <div className="flex-1 min-h-0 space-y-4 overflow-y-auto px-1 py-1">
                  {chatHistory.length === 0 ? (
                    <p className="text-[13px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                      Tell me what you would like to change, for example the headline, the tone, a button, or your contact details.
                    </p>
                  ) : (
                    chatHistory.map((turn, idx) => (
                      <div
                        key={idx}
                        className={`group flex flex-col ${turn.role === 'user' ? 'ml-8 items-end' : 'mr-2 items-start'}`}
                      >
                        <div
                          className={`text-[13px] leading-relaxed ${turn.role === 'user'
                            ? 'max-w-full rounded-2xl rounded-br-md bg-[#D8EC36] px-3.5 py-2 font-medium text-[#171717]'
                            : 'w-full px-0.5 text-neutral-800 dark:text-neutral-200'
                            }`}
                        >
                          <div className="whitespace-pre-wrap break-words">{turn.text}</div>
                        </div>
                        {turn.role === 'assistant' && turn.seconds !== undefined && (
                          <div className="mt-1.5 flex w-full items-center justify-between px-0.5 text-[11px] text-neutral-500">
                            <span>Completed in {turn.seconds}s</span>
                            <button
                              type="button"
                              title="Copy reply"
                              aria-label="Copy reply"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(turn.text);
                                  notify({ type: 'success', message: 'Reply copied.' });
                                } catch {
                                  notify({ type: 'error', message: 'Unable to copy reply.' });
                                }
                              }}
                              className="rounded p-1 text-neutral-500 hover:bg-neutral-200/70 hover:text-neutral-800 dark:hover:bg-neutral-700"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                        {turn.role === 'assistant' && idx === chatHistory.length - 1 && isPageScopeQuestion(turn.text) && (
                          <div className="mt-2 inline-flex gap-1 rounded-full bg-neutral-100 p-1 dark:bg-neutral-900" role="group" aria-label="Where should the page go?">
                            {(
                              [
                                ['Home page', 'home page only'],
                                ['Separate page', 'separate page'],
                              ] as const
                            ).map(([name, answer]) => (
                              <button
                                key={name}
                                type="button"
                                disabled={generating || saving}
                                onClick={() => void handleGenerate(answer)}
                                className="rounded-full bg-white px-3.5 py-1.5 text-xs font-semibold text-neutral-900 shadow-sm transition hover:bg-[#D8EC36] disabled:opacity-50 dark:bg-neutral-800 dark:text-white dark:hover:bg-[#D8EC36] dark:hover:text-[#171717]"
                              >
                                {name}
                              </button>
                            ))}
                          </div>
                        )}
                        {turn.role === 'user' && (
                          <div className="mt-1 flex items-center justify-end gap-1 opacity-70 transition group-hover:opacity-100">
                            <button
                              type="button"
                              title="Copy message"
                              aria-label="Copy message"
                              onClick={async () => {
                                try {
                                  await navigator.clipboard.writeText(turn.text);
                                  notify({ type: 'success', message: 'Message copied.' });
                                } catch {
                                  notify({ type: 'error', message: 'Unable to copy message.' });
                                }
                              }}
                              className="rounded p-1 text-neutral-500 hover:bg-neutral-200/70 hover:text-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-700 dark:hover:text-neutral-200"
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Reset website and chat to before this message"
                              aria-label="Reset to before this message"
                              disabled={generating || saving}
                              onClick={async () => {
                                const fallbackSnap =
                                  turn.snapshot ??
                                  chatHistory
                                    .slice(0, idx)
                                    .reverse()
                                    .find((t) => t.snapshot)?.snapshot ??
                                  page?.draft ??
                                  draft;
                                if (!fallbackSnap) return;
                                setDraft(fallbackSnap);
                                setSiteTitle(fallbackSnap.siteTitle);
                                setDescription(fallbackSnap.description);
                                setColorPreference(fallbackSnap.accentColor);
                                setChatHistory((prev) => prev.slice(0, idx));
                                setInstruction(turn.text);
                                setSelectedTarget(null);
                                if (selectedDomainId) {
                                  setSaving(true);
                                  try {
                                    const saved = await saveStarterPageDraft(selectedDomainId, fallbackSnap);
                                    setPage(saved.page);
                                    setPreviewHtml(saved.previewHtml);
                                    setDraft(saved.page.draft);
                                    notify({ type: 'success', message: 'Reset to before this message.' });
                                  } catch {
                                    notify({ type: 'error', message: 'Restored preview, but could not save right now.' });
                                  } finally {
                                    setSaving(false);
                                  }
                                }
                              }}
                              className="rounded p-1 text-neutral-500 hover:bg-neutral-200/70 hover:text-neutral-800 disabled:opacity-40 dark:text-neutral-400 dark:hover:bg-neutral-700 dark:hover:text-neutral-200"
                            >
                              <Undo2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                  {generating && (
                    <div role="status" className="flex items-center gap-2 px-0.5 text-[13px] text-neutral-500 dark:text-neutral-400">
                      <span className="flex gap-1" aria-hidden="true">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-neutral-400" />
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-neutral-400 [animation-delay:150ms]" />
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-neutral-400 [animation-delay:300ms]" />
                      </span>
                      Working on it...
                    </div>
                  )}
                  <div ref={chatEndRef} />
                </div>

                <div className="shrink-0 space-y-2.5">
                  {(() => {
                    const ideas = getQuickRefinements(draft, chatHistory, 6);
                    if (ideas.length === 0) return null;
                    return (
                      <div className="rounded-2xl bg-white p-3 shadow-[0_1px_2px_rgba(20,26,16,0.05),0_6px_24px_rgba(20,26,16,0.08)] ring-1 ring-neutral-200/70 dark:bg-neutral-900 dark:ring-neutral-800">
                        <button
                          type="button"
                          onClick={() => setSuggestOpen((v) => !v)}
                          aria-expanded={suggestOpen}
                          className="flex w-full items-center justify-between text-left"
                        >
                          <span className="text-[13px] font-bold text-neutral-900 dark:text-white">Continue building</span>
                          <span className="flex items-center gap-1 text-[11px] text-neutral-500">
                            {ideas.length}
                            {suggestOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                          </span>
                        </button>
                        {suggestOpen && (
                          <ul className="mt-2 max-h-[132px] overflow-y-auto">
                            {ideas.map((prompt, i) => (
                              <li key={prompt} className="border-t border-neutral-100 first:border-t-0 dark:border-neutral-800">
                                <button
                                  type="button"
                                  disabled={generating || Boolean(page?.suspended)}
                                  onClick={() => handleGenerate(prompt)}
                                  className="flex w-full items-center gap-2.5 py-2 text-left text-[12px] text-neutral-700 transition hover:text-neutral-950 disabled:opacity-50 dark:text-neutral-300"
                                >
                                  <span className="flex size-4 shrink-0 items-center justify-center rounded bg-neutral-100 text-[10px] font-semibold text-neutral-600 dark:bg-neutral-800">{i + 1}</span>
                                  {prompt}
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    );
                  })()}
                  {(chatImage || chatDoc) && (
                    <div className="flex flex-wrap gap-1.5">
                      {chatImage && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-50 py-1 pl-1 pr-2 text-[11px] text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={chatImage.dataUrl} alt="" className="h-6 w-6 rounded-full object-cover" />
                          <span className="max-w-[160px] truncate">{chatImage.name}</span>
                          <button type="button" onClick={() => setChatImage(null)} aria-label="Remove image" className="text-neutral-400 hover:text-red-500">
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      )}
                      {chatDoc && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-[11px] text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200">
                          <FileText className="h-3.5 w-3.5 text-[#0a7c78]" />
                          <span className="max-w-[160px] truncate">{chatDoc.name}</span>
                          <button type="button" onClick={() => setChatDoc(null)} aria-label="Remove document" className="text-neutral-400 hover:text-red-500">
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      )}
                    </div>
                  )}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!generating && (instruction.trim() || chatImage || chatDoc)) handleGenerate();
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      const f = e.dataTransfer.files?.[0];
                      if (f) {
                        e.preventDefault();
                        void handleChatFile(f);
                      }
                    }}
                    className="rounded-2xl bg-white p-3 shadow-[0_1px_2px_rgba(20,26,16,0.05),0_6px_24px_rgba(20,26,16,0.08)] ring-1 ring-neutral-200/70 dark:ring-neutral-800 dark:bg-neutral-900"
                  >
                    <input
                      ref={chatFileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,.txt,.md,.csv,.json,.docx,.pdf"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) void handleChatFile(f);
                      }}
                    />
                    <input
                      value={instruction}
                      onChange={(e) => setInstruction(e.target.value)}
                      onPaste={(e) => {
                        const f = Array.from(e.clipboardData.files ?? []).find((x) => x.type.startsWith('image/'));
                        if (f) {
                          e.preventDefault();
                          void handleChatFile(f);
                        }
                      }}
                      placeholder={chatImage || chatDoc ? 'Add a message about it (optional)...' : 'Ask Zalfie...'}
                      disabled={generating || Boolean(page?.suspended)}
                      maxLength={300}
                      className="w-full min-w-0 bg-transparent px-0.5 py-1.5 text-[13.5px] text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100"
                    />
                    <div className="mt-1.5 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => chatFileRef.current?.click()}
                      disabled={generating || Boolean(page?.suspended)}
                      title="Attach an image or document (.docx, .pdf, .txt, .md)"
                      aria-label="Attach an image or document"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-neutral-500 transition hover:bg-neutral-100 hover:text-neutral-800 disabled:opacity-50 dark:text-neutral-400 dark:hover:bg-neutral-800"
                    >
                      <Plus className="h-5 w-5" />
                    </button>
                    <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={toggleVoice}
                      disabled={generating || Boolean(page?.suspended)}
                      aria-label={listening ? 'Stop voice input' : 'Speak your message'}
                      aria-pressed={listening}
                      title={listening ? 'Listening... click to stop' : 'Speak your message'}
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition disabled:opacity-50 ${listening ? 'animate-pulse bg-red-100 text-red-600' : 'text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-800'}`}
                    >
                      <Mic className="h-4 w-4" />
                    </button>
                    <button
                      type="submit"
                      aria-label="Send"
                      disabled={generating || (!instruction.trim() && !chatImage && !chatDoc) || Boolean(page?.suspended)}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#171717] text-[#D8EC36] transition hover:bg-black disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-400 dark:bg-[#D8EC36] dark:text-[#171717] dark:disabled:bg-neutral-800 dark:disabled:text-neutral-500"
                    >
                      <ArrowUp className="h-4 w-4" strokeWidth={2.5} />
                    </button>
                    </div>
                    </div>
                  </form>
                </div>
              </div>
            ) : leftTab === 'pages' ? (
              draft && <PagesPanel draft={draft} onChange={setDraft} activePath={previewPagePath} onActivePath={setPreviewPagePath} />
            ) : (
              draft && (
                <div className="zb-edit space-y-3">
                  {selectedTarget ? (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedTarget(null)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-neutral-800 hover:text-[#171717] hover:underline dark:text-[#D8EC36]"
                        >
                          ← All Blocks &amp; Settings
                        </button>
                        <div className="flex items-center gap-1.5">
                          {(selectedTarget.kind === 'siteTitle' ||
                            selectedTarget.kind === 'headline' ||
                            selectedTarget.kind === 'tagline' ||
                            selectedTarget.kind === 'cta' ||
                            selectedTarget.kind === 'media' ||
                            selectedTarget.kind === 'description' ||
                            selectedTarget.kind === 'contact') && (
                            <button
                              type="button"
                              onClick={() => {
                                const outer =
                                  selectedTarget.kind === 'siteTitle'
                                    ? { kind: 'headerSection' as const }
                                    : selectedTarget.kind === 'description'
                                      ? { kind: 'descriptionSection' as const }
                                      : selectedTarget.kind === 'contact'
                                        ? { kind: 'contactSection' as const }
                                        : { kind: 'heroSection' as const };
                                setSelectedTarget(outer);
                              }}
                              className="inline-flex items-center gap-1 rounded border border-neutral-200 px-2 py-1 text-[11px] font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
                              title="Select the outer section wrapper to set alignment, padding, and background"
                            >
                              Outer Section
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              const saved = page?.draft;
                              const nextStyles = { ...(draft.styles ?? {}) };
                              if (baseSelectedStyleKey) {
                                const prefix = device === 'mobile' ? 'mobile:' : '';
                                for (const k of [
                                  `${prefix}${baseSelectedStyleKey}`,
                                  `${prefix}${baseSelectedStyleKey}-icon`,
                                  `${prefix}${baseSelectedStyleKey}-title`,
                                  `${prefix}${baseSelectedStyleKey}-body`,
                                ]) {
                                  const savedSt = saved?.styles?.[k];
                                  if (savedSt) nextStyles[k] = { ...savedSt };
                                  else delete nextStyles[k];
                                }
                              }
                              if (selectedTarget.kind === 'siteTitle') {
                                setDraft({ ...draft, siteTitle: saved?.siteTitle ?? '', styles: nextStyles });
                              } else if (selectedTarget.kind === 'headline') {
                                setDraft({ ...draft, headline: saved?.headline ?? '', styles: nextStyles });
                              } else if (selectedTarget.kind === 'tagline') {
                                setDraft({ ...draft, tagline: saved?.tagline ?? '', styles: nextStyles });
                              } else if (selectedTarget.kind === 'description') {
                                setDraft({ ...draft, description: saved?.description ?? '', styles: nextStyles });
                              } else if (selectedTarget.kind === 'cta') {
                                setDraft({ ...draft, ctaLabel: saved?.ctaLabel ?? 'Get in touch', ctaUrl: saved?.ctaUrl ?? '#contact', styles: nextStyles });
                              } else if (selectedTarget.kind === 'media') {
                                setDraft({ ...draft, mediaDataUrl: saved?.mediaDataUrl ?? null, styles: nextStyles });
                              } else if (selectedTarget.kind === 'contact') {
                                setDraft({ ...draft, contactEmail: saved?.contactEmail ?? null, styles: nextStyles });
                              } else if (selectedTarget.kind === 'card' && activeCardPath) {
                                const savedSec = saved ? getSectionAtPath(saved.sections, activeCardPath) : undefined;
                                const curSec = getSectionAtPath(draft.sections, activeCardPath);
                                const preset = ELEMENTOR_WIDGETS.find((w) => w.kind === (curSec?.kind ?? 'card'));
                                setDraft({
                                  ...draft,
                                  sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) =>
                                    savedSec
                                      ? cloneSectionDeep(savedSec)
                                      : {
                                        ...cur,
                                        title: preset?.title ?? 'New Block',
                                        body: preset?.body ?? '',
                                        icon: preset?.icon ?? 'star',
                                        linkUrl: null,
                                        imageDataUrl: null,
                                      },
                                  ),
                                  styles: nextStyles,
                                });
                              } else {
                                // Outer sections & footer subparts: clear their style overrides so Reset Field always resets them cleanly.
                                if (baseSelectedStyleKey) {
                                  const prefix = device === 'mobile' ? 'mobile:' : '';
                                  delete nextStyles[`${prefix}${baseSelectedStyleKey}`];
                                }
                                setDraft({ ...draft, styles: nextStyles });
                              }
                              notify({ type: 'success', message: 'Field reset.' });
                            }}
                            className="inline-flex items-center gap-1 rounded border border-neutral-200 px-2 py-1 text-[11px] font-medium text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                            title="Reset this field's content and styles"
                          >
                            <RotateCcw className="h-3 w-3" /> Reset Field
                          </button>
                          {selectedTarget.kind !== 'card' && draft.sections.length < 12 && (
                            <button
                              type="button"
                              onClick={() => {
                                const built = elementToExactBlock(draft, selectedTarget.kind as PageSingletonKind);
                                if (!built) return;
                                const res = insertSectionWithStyles(
                                  draft.sections,
                                  draft.styles,
                                  built.defaultIdx,
                                  built.block,
                                  built.style,
                                );
                                setDraft({
                                  ...draft,
                                  sections: res.sections,
                                  ...(res.styles ? { styles: res.styles } : {}),
                                });
                                setSelectedTarget({ kind: 'card', index: built.defaultIdx });
                              }}
                              className="inline-flex items-center gap-1 rounded border border-neutral-200 px-2 py-1 text-[11px] font-medium text-neutral-800 hover:border-[#D8EC36] hover:bg-[#D8EC36]/25 dark:border-neutral-700 dark:text-[#D8EC36]"
                              title="Duplicate this element as a new block"
                            >
                              <Copy className="h-3 w-3" /> Duplicate
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-3 rounded-full bg-neutral-100 p-1 text-[11px] font-semibold dark:bg-neutral-900">
                        {(['content', 'style', 'advanced'] as const).map((tab) => (
                          <button
                            key={tab}
                            type="button"
                            onClick={() => setInspectorTab(tab)}
                            className={`rounded-full py-1.5 capitalize transition ${inspectorTab === tab
                              ? 'bg-[#D8EC36] text-[#171717] shadow-sm dark:bg-[#D8EC36] dark:text-[#171717]'
                              : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-200'
                              }`}
                          >
                            {tab}
                          </button>
                        ))}
                      </div>

                      {inspectorTab === 'content' && (
                        <>
                          {selectedTarget.kind === 'siteTitle' && (
                            <Input
                              label="Site Title"
                              value={draft.siteTitle}
                              onChange={(e) => setDraft({ ...draft, siteTitle: e.target.value })}
                              maxLength={80}
                            />
                          )}

                          {selectedTarget.kind === 'headline' && (
                            <Input
                              label="Headline"
                              value={draft.headline}
                              onChange={(e) => setDraft({ ...draft, headline: e.target.value })}
                              maxLength={120}
                            />
                          )}

                          {selectedTarget.kind === 'tagline' && (
                            <Input
                              label="Tagline"
                              value={draft.tagline}
                              onChange={(e) => setDraft({ ...draft, tagline: e.target.value })}
                              maxLength={200}
                            />
                          )}

                          {selectedTarget.kind === 'description' && (
                            <div>
                              <label className="mb-1 block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                                Description
                              </label>
                              <textarea
                                value={draft.description}
                                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                                rows={5}
                                maxLength={1000}
                                className="w-full rounded-lg border border-neutral-200 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                              />
                            </div>
                          )}

                          {selectedTarget.kind === 'cta' && (
                            <div className="space-y-2.5">
                              <label className="flex items-center gap-2 text-sm text-neutral-700 dark:text-neutral-300">
                                <input
                                  type="checkbox"
                                  checked={!draft.styles?.cta?.hidden}
                                  onChange={(e) => updateElementStyle({ hidden: e.target.checked ? undefined : true })}
                                />
                                Show this button on the page
                              </label>
              <Input
                                label="Button Text"
                                value={draft.ctaLabel}
                                onChange={(e) => setDraft({ ...draft, ctaLabel: e.target.value })}
                                maxLength={40}
                              />
                              <Input
                                label="Button Link"
                                value={draft.ctaUrl ?? ''}
                                onChange={(e) => setDraft({ ...draft, ctaUrl: e.target.value || null })}
                                placeholder="#contact or https://..."
                              />
                            </div>
                          )}

                      {(selectedTarget.kind === 'headerSection' ||
                        selectedTarget.kind === 'heroSection' ||
                        selectedTarget.kind === 'descriptionSection' ||
                        selectedTarget.kind === 'gridSection' ||
                        selectedTarget.kind === 'contactSection' ||
                        selectedTarget.kind === 'footerSection') && (
                        <div className="space-y-3">
                          {!(selectedTarget.kind === 'footerSection' && selectedTarget.part) && (
                          <div className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50/70 p-3 dark:border-neutral-800 dark:bg-neutral-900/50">
                            <p className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                              {selectedTarget.kind === 'headerSection'
                                ? 'Outer Header Section'
                                : selectedTarget.kind === 'heroSection'
                                  ? 'Outer Hero Section'
                                  : selectedTarget.kind === 'descriptionSection'
                                    ? 'Outer Description Section'
                                    : selectedTarget.kind === 'gridSection'
                                      ? 'Outer Content Grid Section'
                                      : selectedTarget.kind === 'footerSection'
                                        ? 'Outer Footer Section'
                                        : 'Outer Contact Section'}{' '}
                              selected. Use the Style tab to set Background Color, Background Picture, and Section Padding.
                            </p>
{selectedTarget.kind === 'contactSection' && starterHasContactPage(draft) && (
  <ContactLinkFields
    heading={draft.contactHeading}
    summary={draft.contactSummary}
    button={draft.contactButton}
    onChange={(v) => setDraft({ ...draft, contactHeading: v.contactHeading, contactSummary: v.contactSummary, contactButton: v.contactButton })}
  />
)}
{(selectedTarget.kind === 'heroSection' || selectedTarget.kind === 'descriptionSection' || selectedTarget.kind === 'contactSection') && (
                              <FixedMenuOption
                                part={selectedTarget.kind === 'heroSection' ? 'home' : selectedTarget.kind === 'descriptionSection' ? 'about' : 'contact'}
                                names={draft.menuNames}
                                hidden={draft.menuHidden}
                                onChange={({ names, hidden }) => setDraft(applyFixedMenu(draft, names, hidden))}
                              />
                            )}
                            {selectedTarget.kind === 'gridSection' && (
                              <OuterMenuOption
                                sections={draft.sections}
                                part={selectedTarget.part}
                                onPatch={(index, navLabel) =>
                                  setDraft(applyMenuLabel(draft, index, navLabel))
                                }
                              />
                            )}
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => setInspectorTab('style')}
                                className="rounded-lg bg-[#D8EC36] px-3 py-1.5 text-xs font-semibold text-[#171717] hover:brightness-95"
                              >
                                Open Style &amp; Padding
                              </button>
                              {selectedTarget.kind === 'headerSection' && (
                                <button
                                  type="button"
                                  onClick={() => setSelectedTarget({ kind: 'siteTitle' })}
                                  className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200"
                                >
                                  Edit Site Title
                                </button>
                              )}
                              {selectedTarget.kind === 'contactSection' && (
                                <button
                                  type="button"
                                  onClick={() => setSelectedTarget({ kind: 'contact' })}
                                  className="rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200"
                                >
                                  Edit Get in touch
                                </button>
                              )}
                            </div>
                          </div>
                          )}
                          {selectedTarget.kind === 'headerSection' && (
                            <ChromeControls draft={draft} onChange={setDraft} focus="header" pickImage={prepareLogoDataUrl} onError={(m) => notify({ type: 'error', message: m })} />
                          )}
                          {selectedTarget.kind === 'footerSection' && (
                            <ChromeControls
                              draft={draft}
                              onChange={setDraft}
                              focus="footer"
                              pickImage={prepareLogoDataUrl}
                              onError={(m) => notify({ type: 'error', message: m })}
                              footerPart={selectedTarget.part}
                              onBackToFooter={selectedTarget.part ? () => setSelectedTarget({ kind: 'footerSection' }) : undefined}
                            />
                          )}
                          {!(selectedTarget.kind === 'footerSection' && selectedTarget.part) && (
                          <div className="space-y-2.5 rounded-lg border border-neutral-200 bg-neutral-50/70 p-3 dark:border-neutral-800 dark:bg-neutral-900/50">
                            <div className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
                              Section Alignment &amp; Spacing
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                Alignment
                              </label>
                              <div className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white p-0.5 dark:border-neutral-700 dark:bg-neutral-950">
                                {(
                                  [
                                    { id: 'left', icon: AlignLeft, label: 'Align left' },
                                    { id: 'center', icon: AlignCenter, label: 'Align center' },
                                    { id: 'right', icon: AlignRight, label: 'Align right' },
                                  ] as const
                                ).map(({ id, icon: Icon, label }) => (
                                  <button
                                    key={id}
                                    type="button"
                                    title={label}
                                    aria-label={label}
                                    onClick={() => updateElementStyle({ align: id })}
                                    className={`rounded-md p-1.5 ${
                                      (activeElementStyle.align ?? 'left') === id
                                        ? 'bg-[#D8EC36] text-[#171717]'
                                        : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
                                    }`}
                                  >
                                    <Icon className="h-3.5 w-3.5" />
                                  </button>
                                ))}
                              </div>
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                Section Padding (px)
                              </label>
                              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                                {(
                                  [
                                    { key: 'paddingTopPx', label: 'Top' },
                                    { key: 'paddingBottomPx', label: 'Bottom' },
                                    { key: 'paddingLeftPx', label: 'Left' },
                                    { key: 'paddingRightPx', label: 'Right' },
                                  ] as const
                                ).map(({ key, label }) => (
                                  <div key={key}>
                                    <span className="mb-0.5 block text-center text-[10px] text-neutral-500 dark:text-neutral-400">
                                      {label}
                                    </span>
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      value={activeElementStyle[key] ?? ''}
                                      placeholder="Auto"
                                      aria-label={`Section ${label.toLowerCase()} padding in pixels`}
                                      onChange={(e) => {
                                        const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                                        if (digits === '') {
                                          updateElementStyle({ [key]: undefined });
                                          return;
                                        }
                                        const n = Number(digits);
                                        if (n >= 0 && n <= 500) updateElementStyle({ [key]: n });
                                      }}
                                      className="w-full rounded-lg border border-neutral-200 bg-white px-2 py-1 text-center text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                                    />
                                  </div>
                                ))}
                              </div>
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                Section Margin (px)
                              </label>
                              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                                {(
                                  [
                                    { key: 'marginTopPx', label: 'Top' },
                                    { key: 'marginBottomPx', label: 'Bottom' },
                                    { key: 'marginLeftPx', label: 'Left' },
                                    { key: 'marginRightPx', label: 'Right' },
                                  ] as const
                                ).map(({ key, label }) => (
                                  <div key={key}>
                                    <span className="mb-0.5 block text-center text-[10px] text-neutral-500 dark:text-neutral-400">
                                      {label}
                                    </span>
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      value={activeElementStyle[key] ?? ''}
                                      placeholder="Auto"
                                      aria-label={`Section ${label.toLowerCase()} margin in pixels`}
                                      onChange={(e) => {
                                        const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                                        if (digits === '') {
                                          updateElementStyle({ [key]: undefined });
                                          return;
                                        }
                                        const n = Number(digits);
                                        if (n >= 0 && n <= 500) updateElementStyle({ [key]: n });
                                      }}
                                      className="w-full rounded-lg border border-neutral-200 bg-white px-2 py-1 text-center text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                                    />
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                          )}
                        </div>
                      )}

                          {selectedTarget.kind === 'contact' && (
                            <ContactLinkFields
                              heading={draft.contactHeading}
                              summary={draft.contactSummary}
                              button={draft.contactButton}
                              withLink={starterHasContactPage(draft)}
                              onChange={(v) => setDraft({ ...draft, contactHeading: v.contactHeading, contactSummary: v.contactSummary, contactButton: v.contactButton })}
                            />
                          )}

                          {selectedTarget.kind === 'contact' && (
                            <Input
                              label="Contact Email"
                              type="email"
                              value={draft.contactEmail ?? ''}
                              onChange={(e) => setDraft({ ...draft, contactEmail: e.target.value || null })}
                              placeholder="hello@yourdomain.com"
                            />
                          )}

                          {selectedTarget.kind === 'contact' && (
                            <ContactFormToggle
                              enabled={Boolean(draft.contactForm)}
                              onChange={(on) => setDraft({ ...draft, contactForm: on })}
                              disabled={Boolean(page?.suspended)}
                            />
                          )}

                          {selectedTarget.kind === 'media' && (
                            <div className="space-y-2">
                              <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                                Hero Image
                              </label>
                              <input
                                ref={editorFileRef}
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                className="hidden"
                                onChange={(e) => handleMediaUpload(e, 'editor')}
                              />
                              <div className="flex flex-wrap items-center gap-2">
                                <Button type="button" variant="secondary" onClick={() => editorFileRef.current?.click()}>
                                  <ImagePlus className="mr-1.5 h-3.5 w-3.5" />
                                  {draft.mediaDataUrl ? 'Replace Image' : 'Upload Image'}
                                </Button>
                                {draft.mediaDataUrl && (
                                  <>
                                    <Button
                                      type="button"
                                      variant="secondary"
                                      onClick={() => {
                                        setCropBox({ xPct: 10, yPct: 10, wPct: 80, hPct: 80 });
                                        setCropModalOpen(true);
                                      }}
                                    >
                                      <Crop className="mr-1.5 h-3.5 w-3.5" /> Crop
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="secondary"
                                      onClick={() => {
                                        setDraft({ ...draft, mediaDataUrl: null });
                                        setPendingMediaDataUrl(null);
                                        setSelectedTarget(null);
                                      }}
                                    >
                                      Remove
                                    </Button>
                                  </>
                                )}
                              </div>
                              {selectedDomainId && imagesEnabled && (
                                <AiImagePanel
                                  domainId={selectedDomainId}
                                  slot="hero"
                                  testId="ai-image-hero-selected"
                                  saveFirst={saveBeforeDrawing}
                                  onError={(m) => notify({ type: 'error', message: m })}
                                  onUse={([img]) => {
                                    if (!img) return;
                                    setDraft({ ...draft, mediaDataUrl: img.dataUrl, mediaAlt: img.alt });
                                    setPendingMediaDataUrl(img.dataUrl);
                                  }}
                                />
                              )}
                            </div>
                          )}

                          {selectedTarget.kind === 'card' && activeCardPath && activeCardSection && (() => {
                            const sec = activeCardSection;
                            const pathLabel = activeCardPath.map((n) => n + 1).join('.');
                            return (
                              <div className="space-y-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
                                <div className="flex items-center justify-between text-xs font-medium text-neutral-700 dark:text-neutral-300">
                                  <div className="flex items-center gap-2">
                                    {activeCardPath.length > 1 && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const parent = activeCardPath.slice(0, -1);
                                          setSelectedTarget({
                                            kind: 'card',
                                            index: parent[0]!,
                                            ...(parent.length > 1 ? { childPath: parent.slice(1) } : {}),
                                          });
                                        }}
                                        className="rounded border border-neutral-200 px-1.5 py-0.5 text-[11px] text-neutral-800 hover:border-[#D8EC36] hover:bg-[#D8EC36]/25 dark:border-neutral-700"
                                      >
                                        ← Parent
                                      </button>
                                    )}
                                    <span>Edit Block #{pathLabel}</span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    {activeCardPath.length === 1 && (
                                      <div className="inline-flex items-center gap-1">
                                        <button
                                          type="button"
                                          disabled={activeCardPath[0]! === 0}
                                          onClick={() => {
                                            const from = activeCardPath[0]!;
                                            if (from <= 0) return;
                                            const next = [...draft.sections];
                                            const [moved] = next.splice(from, 1);
                                            if (!moved) return;
                                            next.splice(from - 1, 0, moved);
                                            const nextStyles = remapTopLevelCardStyles(draft.styles, from, from - 1, draft.sections.length);
                                            setDraft({ ...draft, sections: next, ...(nextStyles ? { styles: nextStyles } : {}) });
                                            setSelectedTarget({ kind: 'card', index: from - 1 });
                                          }}
                                          title="Move block up"
                                          className="rounded border border-neutral-200 px-1.5 py-0.5 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-100 disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-300"
                                        >
                                          ↑
                                        </button>
                                        <button
                                          type="button"
                                          disabled={activeCardPath[0]! >= draft.sections.length - 1}
                                          onClick={() => {
                                            const from = activeCardPath[0]!;
                                            if (from >= draft.sections.length - 1) return;
                                            const next = [...draft.sections];
                                            const [moved] = next.splice(from, 1);
                                            if (!moved) return;
                                            next.splice(from + 1, 0, moved);
                                            const nextStyles = remapTopLevelCardStyles(draft.styles, from, from + 1, draft.sections.length);
                                            setDraft({ ...draft, sections: next, ...(nextStyles ? { styles: nextStyles } : {}) });
                                            setSelectedTarget({ kind: 'card', index: from + 1 });
                                          }}
                                          title="Move block down"
                                          className="rounded border border-neutral-200 px-1.5 py-0.5 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-100 disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-300"
                                        >
                                          ↓
                                        </button>
                                      </div>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const res = duplicateSectionWithStyles(draft.sections, draft.styles, activeCardPath);
                                        if (!res) {
                                          notify({ type: 'error', message: 'Maximum 12 blocks reached in this section.' });
                                          return;
                                        }
                                        setDraft({ ...draft, sections: res.sections, ...(res.styles ? { styles: res.styles } : {}) });
                                        setSelectedTarget({
                                          kind: 'card',
                                          index: res.newPath[0]!,
                                          ...(res.newPath.length > 1 ? { childPath: res.newPath.slice(1) } : {}),
                                        });
                                      }}
                                      className="inline-flex items-center gap-1 text-neutral-800 hover:text-[#171717] hover:underline dark:text-[#D8EC36]"
                                      title="Duplicate block"
                                    >
                                      <Copy className="h-3.5 w-3.5" /> Duplicate
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setDraft({ ...draft, sections: deleteSectionAtPath(draft.sections, activeCardPath) });
                                        setSelectedTarget(null);
                                      }}
                                      className="inline-flex items-center gap-1 text-red-600 hover:underline"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" /> Delete
                                    </button>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2">
                                  <input
                                    value={sec.title}
                                    onChange={(e) => {
                                      setDraft({
                                        ...draft,
                                        sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => ({
                                          ...cur,
                                          title: e.target.value,
                                        })),
                                      });
                                    }}
                                    placeholder="Card title"
                                    maxLength={60}
                                    className="flex-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                                  />
                                  <SectionIconPicker
                                    value={sec.icon}
                                    onChange={(ic) => {
                                      setDraft({
                                        ...draft,
                                        sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => ({
                                          ...cur,
                                          icon: ic,
                                        })),
                                      });
                                    }}
                                  />
                                </div>
                                <BlockExtras
                                  canMenu={activeCardPath.length === 1}
                                  sec={sec}
                                  hasDesign={Boolean(draft.design)}
                                  onPatch={(patch) =>
                                    setDraft(
                                      withMenuSync(
                                        { ...draft, sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => ({ ...cur, ...patch })) },
                                        activeCardPath,
                                        patch,
                                      ),
                                    )
                                  }
                                />
                                {(sec.kind === 'pricing_card' || sec.kind === 'booking_band') && (
                                  <div className="grid grid-cols-2 gap-2">
                                    {sec.kind === 'pricing_card' && (
<input
                                      value={sec.priceLabel ?? ''}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setDraft({
                                          ...draft,
                                          sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => ({
                                            ...cur,
                                            priceLabel: val,
                                          })),
                                        });
                                      }}
                                      placeholder="Price (e.g. $49/mo)"
                                      maxLength={30}
                                      className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                                    />
)}
                                    <input
                                      value={sec.ctaLabel ?? ''}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setDraft({
                                          ...draft,
                                          sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => ({
                                            ...cur,
                                            ctaLabel: val,
                                          })),
                                        });
                                      }}
                                      placeholder="Button text (e.g. Get Started)"
                                      maxLength={30}
                                      className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                                    />
                                    <input
                                      value={sec.linkUrl ?? ''}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setDraft({
                                          ...draft,
                                          sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => ({
                                            ...cur,
                                            linkUrl: val || null,
                                          })),
                                        });
                                      }}
                                      placeholder="Button Link (#contact or https://...)"
                                      maxLength={500}
                                      className="col-span-2 w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                                    />
                                  </div>
                                )}
                                {sec.kind === 'button' && (
                                  <input
                                    value={sec.linkUrl ?? ''}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setDraft({
                                        ...draft,
                                        sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => ({
                                          ...cur,
                                          linkUrl: val || null,
                                        })),
                                      });
                                    }}
                                    placeholder="Button Link (#contact or https://...)"
                                    maxLength={500}
                                    className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                                  />
                                )}
                                {sec.kind === 'social_links' && (
                                  <div className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2.5 dark:border-neutral-800 dark:bg-neutral-900/40">
                                    <div className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                      Social Profiles (leave blank to hide an icon)
                                    </div>
                                    {(
                                      SOCIAL_ROWS
                                    ).map(([plat, label, ph]) => {
                                      const lines = sec.body.split(/\r?\n/).filter(Boolean);
                                      const curLine = lines.find((l) => l.toLowerCase().startsWith(`${plat}|`));
                                      const curVal = curLine ? curLine.slice(plat.length + 1) : '';
                                      return (
                                        <div key={plat} className="space-y-1">
                                        <div className="flex items-center gap-2">
                                          <span className="w-20 shrink-0 text-[11px] font-medium text-neutral-700 dark:text-neutral-300">
                                            {label}
                                          </span>
                                          <input
                                            value={curVal}
                                            placeholder={ph}
                                            onChange={(e) => {
                                              const val = e.target.value.trim();
                                              const nextLines = lines.filter((l) => !l.toLowerCase().startsWith(`${plat}|`));
                                              if (val) nextLines.push(`${plat}|${val}`);
                                              setDraft({
                                                ...draft,
                                                sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => ({
                                                  ...cur,
                                                  body: nextLines.join('\n').slice(0, 400),
                                                })),
                                              });
                                            }}
                                            className="w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                                          />
                                        </div>
                                        {curVal.trim() && parseSocialLinks(`${plat}|${curVal.trim()}`).length === 0 && (
                                          <p className="ml-[88px] text-[11px] text-red-600">This does not look like a web address, so no icon is shown. Use a full address such as {ph}.</p>
                                        )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                                {sec.kind !== 'button' && sec.kind !== 'divider' && sec.kind !== 'spacer' && sec.kind !== 'social_links' && !isLineBlockKind(sec.kind) && (
                                  <textarea
                                    value={sec.body}
                                    onChange={(e) => {
                                      setDraft({
                                        ...draft,
                                        sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => ({
                                          ...cur,
                                          body: e.target.value,
                                        })),
                                      });
                                    }}
                                    rows={sec.kind === 'bullets' || sec.kind === 'points' ? 4 : 3}
                                    maxLength={400}
                                    placeholder={
                                      sec.kind === 'bullets' || sec.kind === 'points'
                                        ? 'One item per line...'
                                        : 'Block text'
                                    }
                                    className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                                  />
                                )}
                                {sec.kind === 'gallery' && (
                                  <div className="space-y-2.5 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2.5 dark:border-neutral-800 dark:bg-neutral-900/40">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                        Columns on Desktop
                                      </span>
                                      <div className="grid grid-cols-3 gap-1 rounded-md border border-neutral-200 bg-white p-0.5 dark:border-neutral-700 dark:bg-neutral-950">
                                        {([2, 3, 4] as const).map((cols) => {
                                          const active = (sec.galleryColumns ?? 3) === cols;
                                          return (
                                            <button
                                              key={cols}
                                              type="button"
                                              onClick={() => {
                                                setDraft({
                                                  ...draft,
                                                  sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => ({
                                                    ...cur,
                                                    galleryColumns: cols,
                                                  })),
                                                });
                                              }}
                                              className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${active
                                                ? 'bg-[#D8EC36] text-[#171717]'
                                                : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400'
                                                }`}
                                            >
                                              {cols}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                    <div className="space-y-2">
                                      {(sec.galleryImages ?? []).map((imgItem, imgIdx) => (
                                        <div key={imgIdx} className="flex items-center gap-2 rounded-md border border-neutral-200 bg-white p-1.5 dark:border-neutral-700 dark:bg-neutral-950">
                                          {/* eslint-disable-next-line @next/next/no-img-element */}
                                          <img
                                            src={imgItem.imageDataUrl}
                                            alt={imgItem.caption || `Photo ${imgIdx + 1}`}
                                            className="h-10 w-10 shrink-0 rounded object-cover"
                                          />
                                          <input
                                            value={imgItem.caption ?? ''}
                                            placeholder={`Caption ${imgIdx + 1} (optional)`}
                                            maxLength={80}
                                            onChange={(e) => {
                                              const cap = e.target.value;
                                              setDraft({
                                                ...draft,
                                                sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => {
                                                  const nextImgs = [...(cur.galleryImages ?? [])];
                                                  if (nextImgs[imgIdx]) nextImgs[imgIdx] = { ...nextImgs[imgIdx]!, caption: cap };
                                                  return { ...cur, galleryImages: nextImgs };
                                                }),
                                              });
                                            }}
                                            className="min-w-0 flex-1 rounded border border-neutral-200 bg-transparent px-2 py-1 text-xs focus:border-[#D8EC36] focus:outline-none dark:border-neutral-700"
                                          />
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setDraft({
                                                ...draft,
                                                sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => ({
                                                  ...cur,
                                                  galleryImages: (cur.galleryImages ?? []).filter((_, i) => i !== imgIdx),
                                                })),
                                              });
                                            }}
                                            className="rounded px-1.5 py-0.5 text-xs text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                                            aria-label={`Remove photo ${imgIdx + 1}`}
                                          >
                                            ✕
                                          </button>
                                        </div>
                                      ))}
                                      {selectedDomainId && imagesEnabled && (sec.galleryImages?.length ?? 0) < 4 && (
                                        <AiImagePanel
                                          domainId={selectedDomainId}
                                          slot="gallery"
                                          maxCount={4 - (sec.galleryImages?.length ?? 0)}
                                          subject={sec.title}
                                          saveFirst={saveBeforeDrawing}
                                          onError={(m) => notify({ type: 'error', message: m })}
                                          onUse={(imgs) => {
                                            setDraft({
                                              ...draft,
                                              sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => ({
                                                ...cur,
                                                galleryImages: [
                                                  ...(cur.galleryImages ?? []),
                                                  ...imgs.map((i) => ({ imageDataUrl: i.dataUrl, alt: i.alt })),
                                                ].slice(0, 4),
                                              })),
                                            });
                                          }}
                                        />
                                      )}
                                      {(sec.galleryImages?.length ?? 0) < 4 && (
                                        <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-neutral-300 bg-white px-2.5 py-1.5 text-xs font-medium text-neutral-700 hover:border-[#D8EC36] hover:bg-[#D8EC36]/10 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200">
                                          <ImagePlus className="h-3.5 w-3.5" /> Add Photo ({sec.galleryImages?.length ?? 0}/4)
                                          <input
                                            type="file"
                                            accept="image/png,image/jpeg,image/webp"
                                            className="hidden"
                                            onChange={async (e) => {
                                              const f = e.target.files?.[0];
                                              e.target.value = '';
                                              if (!f) return;
                                              try {
                                                const url = await compressImageToDataUrl(f);
                                                setDraft({
                                                  ...draft,
                                                  sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => ({
                                                    ...cur,
                                                    galleryImages: [...(cur.galleryImages ?? []), { imageDataUrl: url }].slice(0, 4),
                                                  })),
                                                });
                                              } catch (err) {
                                                notify({ type: 'error', message: err instanceof Error ? err.message : 'Unable to process image' });
                                              }
                                            }}
                                          />
                                        </label>
                                      )}
                                    </div>
                                  </div>
                                )}
                                {sec.kind !== 'gallery' && (
                                  <div>
                                    <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                      Layout
                                    </label>
                                    <div className="grid grid-cols-2 gap-1.5">
                                      {([
                                        ['row', '→ Left to Right'],
                                        ['column', '↓ Top to Bottom'],
                                      ] as const).map(([dirVal, dirLabel]) => {
                                        const defaultDir = ['card', 'image_card', 'bullets', 'points'].includes(sec.kind ?? 'card') ? 'row' : 'column';
                                        const active = (sec.direction ?? defaultDir) === dirVal;
                                        return (
                                          <button
                                            key={dirVal}
                                            type="button"
                                            onClick={() => {
                                              setDraft({
                                                ...draft,
                                                sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => ({
                                                  ...cur,
                                                  direction: dirVal,
                                                })),
                                              });
                                            }}
                                            className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium transition ${active
                                              ? 'border-[#D8EC36] bg-[#D8EC36]/35 text-neutral-900 dark:text-neutral-100'
                                              : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-300'
                                              }`}
                                          >
                                            {dirLabel}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                                {(!sec.kind || sec.kind === 'card' || sec.kind === 'image' || sec.kind === 'image_card' || sec.kind === 'bullets' || sec.kind === 'points') && (
                                  <div className="flex flex-wrap items-center gap-2 pt-1">
                                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200">
                                      <ImagePlus className="h-3.5 w-3.5" />
                                      <span>
                                        {sec.kind === 'image' || sec.kind === 'image_card'
                                          ? sec.imageDataUrl ? 'Replace Image' : 'Upload Image'
                                          : sec.imageDataUrl ? 'Replace Icon / Image' : 'Upload Icon / Image'}
                                      </span>
                                      <input
                                        type="file"
                                        accept="image/png,image/jpeg,image/webp"
                                        className="hidden"
                                        onChange={async (e) => {
                                          const f = e.target.files?.[0];
                                          e.target.value = '';
                                          if (!f) return;
                                          try {
                                            const url = await compressImageToDataUrl(f);
                                            setDraft({
                                              ...draft,
                                              sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => ({
                                                ...cur,
                                                imageDataUrl: url,
                                              })),
                                            });
                                          } catch (err) {
                                            notify({ type: 'error', message: err instanceof Error ? err.message : 'Unable to process image' });
                                          }
                                        }}
                                      />
                                    </label>
                                    {sec.imageDataUrl && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setDraft({
                                            ...draft,
                                            sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => ({
                                              ...cur,
                                              imageDataUrl: null,
                                            })),
                                          });
                                        }}
                                        className="text-xs text-red-600 hover:underline"
                                      >
                                        Remove image
                                      </button>
                                    )}
                                    {selectedDomainId && imagesEnabled && (sec.kind === 'image' || sec.kind === 'image_card') && (
                                      <div className="w-full">
                                        <AiImagePanel
                                          domainId={selectedDomainId}
                                          slot="card"
                                          subject={`${sec.title}. ${sec.body}`.slice(0, 160)}
                                          saveFirst={saveBeforeDrawing}
                                          onError={(m) => notify({ type: 'error', message: m })}
                                          onUse={([img]) => {
                                            if (!img) return;
                                            setDraft({
                                              ...draft,
                                              sections: updateSectionAtPath(draft.sections, activeCardPath, (cur) => ({
                                                ...cur,
                                                imageDataUrl: img.dataUrl,
                                                imageAlt: img.alt,
                                              })),
                                            });
                                          }}
                                        />
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                          {selectedTarget.kind !== 'headerSection' &&
                            selectedTarget.kind !== 'heroSection' &&
                            selectedTarget.kind !== 'descriptionSection' &&
                            selectedTarget.kind !== 'gridSection' &&
                            selectedTarget.kind !== 'contactSection' &&
                            !(selectedTarget.kind === 'footerSection' && !selectedTarget.part) &&
                            selectedTarget.kind !== 'media' && (
                              <div className="space-y-2.5 rounded-lg border border-neutral-200 bg-neutral-50/70 p-3 dark:border-neutral-800 dark:bg-neutral-900/50">
                                <div className="flex items-center justify-between">
                                  <span className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
                                    Alignment, Size &amp; Padding
                                  </span>
                                  <div className="flex items-center gap-2">
                                    {selectedTarget.kind === 'card' && (
                                      <button
                                        type="button"
                                        onClick={applyStyleToAllMatchingBlocks}
                                        title="Copy this card's style to all other blocks of the same type"
                                        className="rounded border border-neutral-300 bg-white px-2 py-0.5 text-[11px] font-medium text-neutral-700 hover:bg-[#D8EC36]/30 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200"
                                      >
                                        Apply to all
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => setInspectorTab('style')}
                                      className="text-[11px] font-medium text-neutral-600 hover:text-neutral-900 hover:underline dark:text-neutral-400 dark:hover:text-neutral-200"
                                    >
                                      More Style →
                                    </button>
                                  </div>
                                </div>
                                {hasTitleBodyStyleSplit && (
                                  <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-md border border-neutral-200 bg-white p-1 dark:border-neutral-700 dark:bg-neutral-950">
                                    {(
                                      [
                                        { id: 'block', label: 'Box' },
                                        ...(hasIconStyleSplit ? ([{ id: 'icon', label: 'Icon' }] as const) : []),
                                        { id: 'title', label: 'Title' },
                                        { id: 'body', label: 'Description' },
                                        ...(hasButtonStyleSplit ? ([{ id: 'button', label: 'Button' }] as const) : []),
                                      ] as const
                                    ).map((t) => (
                                      <button
                                        key={t.id}
                                        type="button"
                                        onClick={() => setCardStyleSubTarget(t.id)}
                                        className={`flex-1 rounded px-2 py-1 text-[11px] font-medium transition ${
                                          cardStyleSubTarget === t.id
                                            ? 'bg-[#D8EC36] text-[#171717]'
                                            : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100'
                                        }`}
                                      >
                                        {t.label}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {(selectedTarget.kind === 'card' ||
                                  selectedTarget.kind === 'contact' ||
                                  selectedTarget.kind === 'siteTitle' ||
                                  selectedTarget.kind === 'headline' ||
                                  selectedTarget.kind === 'tagline' ||
                                  selectedTarget.kind === 'description' ||
                                  selectedTarget.kind === 'cta' ||
                                  (selectedTarget.kind === 'footerSection' && Boolean(selectedTarget.part))) && (
                                  <div className="grid grid-cols-2 gap-2">
                                    <div>
                                      <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                        Width (px)
                                      </label>
                                      <div className="flex items-center overflow-hidden rounded-lg border border-neutral-200 bg-white focus-within:border-[#D8EC36] dark:border-neutral-700 dark:bg-neutral-950">
                                        <input
                                          type="text"
                                          inputMode="numeric"
                                          value={boxWidthInput}
                                          placeholder="Auto"
                                          aria-label="Inner container width in pixels"
                                          onChange={(e) => {
                                            const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                                            setBoxWidthInput(digits);
                                            if (digits === '') {
                                              updateElementStyle({ boxWidthPx: undefined });
                                              return;
                                            }
                                            const n = Number(digits);
                                            if (n >= 120 && n <= 960) updateElementStyle({ boxWidthPx: n });
                                          }}
                                          onBlur={() => {
                                            if (!boxWidthInput) return;
                                            const clamped = Math.min(960, Math.max(120, Number(boxWidthInput) || 120));
                                            setBoxWidthInput(String(clamped));
                                            updateElementStyle({ boxWidthPx: clamped });
                                          }}
                                          className="w-full min-w-0 bg-transparent px-2.5 py-1.5 text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100"
                                        />
                                        <div className="flex flex-col border-l border-neutral-200 dark:border-neutral-700">
                                          <button
                                            type="button"
                                            aria-label="Increase width"
                                            onClick={() => {
                                              const next = Math.min(960, Math.max(120, (activeElementStyle.boxWidthPx ?? measuredSize?.width ?? 320) + 20));
                                              setBoxWidthInput(String(next));
                                              updateElementStyle({ boxWidthPx: next });
                                            }}
                                            className="px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                          >
                                            <ChevronUp className="h-3 w-3" />
                                          </button>
                                          <button
                                            type="button"
                                            aria-label="Decrease width"
                                            onClick={() => {
                                              const next = Math.max(120, Math.min(960, (activeElementStyle.boxWidthPx ?? measuredSize?.width ?? 320) - 20));
                                              setBoxWidthInput(String(next));
                                              updateElementStyle({ boxWidthPx: next });
                                            }}
                                            className="border-t border-neutral-200 px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                          >
                                            <ChevronDown className="h-3 w-3" />
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                    <div>
                                      <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                        Height (px)
                                      </label>
                                      <div className="flex items-center overflow-hidden rounded-lg border border-neutral-200 bg-white focus-within:border-[#D8EC36] dark:border-neutral-700 dark:bg-neutral-950">
                                        <input
                                          type="text"
                                          inputMode="numeric"
                                          value={boxHeightInput}
                                          placeholder="Auto"
                                          aria-label="Inner container height in pixels"
                                          onChange={(e) => {
                                            const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 4);
                                            setBoxHeightInput(digits);
                                            if (digits === '') {
                                              updateElementStyle({ boxHeightPx: undefined });
                                              return;
                                            }
                                            const n = Number(digits);
                                            if (n >= 24 && n <= 1200) updateElementStyle({ boxHeightPx: n });
                                          }}
                                          onBlur={() => {
                                            if (!boxHeightInput) return;
                                            const clamped = Math.min(1200, Math.max(24, Number(boxHeightInput) || 24));
                                            setBoxHeightInput(String(clamped));
                                            updateElementStyle({ boxHeightPx: clamped });
                                          }}
                                          className="w-full min-w-0 bg-transparent px-2.5 py-1.5 text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100"
                                        />
                                        <div className="flex flex-col border-l border-neutral-200 dark:border-neutral-700">
                                          <button
                                            type="button"
                                            aria-label="Increase height"
                                            onClick={() => {
                                              const next = Math.min(1200, Math.max(24, (activeElementStyle.boxHeightPx ?? measuredSize?.height ?? 180) + 20));
                                              setBoxHeightInput(String(next));
                                              updateElementStyle({ boxHeightPx: next });
                                            }}
                                            className="px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                          >
                                            <ChevronUp className="h-3 w-3" />
                                          </button>
                                          <button
                                            type="button"
                                            aria-label="Decrease height"
                                            onClick={() => {
                                              const next = Math.max(24, Math.min(1200, (activeElementStyle.boxHeightPx ?? measuredSize?.height ?? 180) - 20));
                                              setBoxHeightInput(String(next));
                                              updateElementStyle({ boxHeightPx: next });
                                            }}
                                            className="border-t border-neutral-200 px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                          >
                                            <ChevronDown className="h-3 w-3" />
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                )}
                                <div>
                                  <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                    Alignment
                                  </label>
                                  <div className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white p-0.5 dark:border-neutral-700 dark:bg-neutral-950">
                                    {(
                                      [
                                        { id: 'left', icon: AlignLeft, label: 'Align left' },
                                        { id: 'center', icon: AlignCenter, label: 'Align center' },
                                        { id: 'right', icon: AlignRight, label: 'Align right' },
                                      ] as const
                                    ).map(({ id, icon: Icon, label }) => (
                                      <button
                                        key={id}
                                        type="button"
                                        title={label}
                                        aria-label={label}
                                        onClick={() => updateElementStyle({ align: id })}
                                        className={`rounded-md p-1.5 ${
                                          (activeElementStyle.align ?? 'left') === id
                                            ? 'bg-[#D8EC36] text-[#171717]'
                                            : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
                                        }`}
                                      >
                                        <Icon className="h-3.5 w-3.5" />
                                      </button>
                                    ))}
                                  </div>
                                </div>
                                <div>
                                  <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                    Padding (px)
                                  </label>
                                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                                    {(
                                      [
                                        { key: 'paddingTopPx', label: 'Top' },
                                        { key: 'paddingBottomPx', label: 'Bottom' },
                                        { key: 'paddingLeftPx', label: 'Left' },
                                        { key: 'paddingRightPx', label: 'Right' },
                                      ] as const
                                    ).map(({ key, label }) => (
                                      <div key={key}>
                                        <span className="mb-0.5 block text-center text-[10px] text-neutral-500 dark:text-neutral-400">
                                          {label}
                                        </span>
                                        <input
                                          type="text"
                                          inputMode="numeric"
                                          value={activeElementStyle[key] ?? ''}
                                          placeholder="Auto"
                                          aria-label={`Padding ${label.toLowerCase()} in pixels`}
                                          onChange={(e) => {
                                            const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                                            if (digits === '') {
                                              updateElementStyle({ [key]: undefined });
                                              return;
                                            }
                                            const n = Number(digits);
                                            if (n >= 0 && n <= 500) updateElementStyle({ [key]: n });
                                          }}
                                          className="w-full rounded-lg border border-neutral-200 bg-white px-2 py-1 text-center text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                                        />
                                      </div>
                                    ))}
                                  </div>
                                </div>
                                <div>
                                  <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                    Margin (px)
                                  </label>
                                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                                    {(
                                      [
                                        { key: 'marginTopPx', label: 'Top' },
                                        { key: 'marginBottomPx', label: 'Bottom' },
                                        { key: 'marginLeftPx', label: 'Left' },
                                        { key: 'marginRightPx', label: 'Right' },
                                      ] as const
                                    ).map(({ key, label }) => (
                                      <div key={key}>
                                        <span className="mb-0.5 block text-center text-[10px] text-neutral-500 dark:text-neutral-400">
                                          {label}
                                        </span>
                                        <input
                                          type="text"
                                          inputMode="numeric"
                                          value={activeElementStyle[key] ?? ''}
                                          placeholder="Auto"
                                          aria-label={`Margin ${label.toLowerCase()} in pixels`}
                                          onChange={(e) => {
                                            const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                                            if (digits === '') {
                                              updateElementStyle({ [key]: undefined });
                                              return;
                                            }
                                            const n = Number(digits);
                                            if (n >= 0 && n <= 500) updateElementStyle({ [key]: n });
                                          }}
                                          className="w-full rounded-lg border border-neutral-200 bg-white px-2 py-1 text-center text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                                        />
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            )}
                        </>
                      )}

                      {inspectorTab === 'style' && (
                        <>
                          {device === 'mobile' && (
                            <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-1.5 text-[11px] font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                              Mobile View — style changes here apply only to mobile and will not affect desktop.
                            </div>
                          )}
                          {hasTitleBodyStyleSplit && (
                            <div className="flex items-center justify-between gap-2 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2 dark:border-neutral-800 dark:bg-neutral-900/50">
                              <span className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                Style Target
                              </span>
                              <div className="flex flex-wrap items-center gap-1 rounded-md border border-neutral-200 bg-white p-0.5 dark:border-neutral-700 dark:bg-neutral-950">
                                {(
                                  [
                                    { id: 'block', label: 'Box' },
                                    ...(hasIconStyleSplit ? ([{ id: 'icon', label: 'Icon' }] as const) : []),
                                    { id: 'title', label: 'Title' },
                                    { id: 'body', label: 'Description' },
                                    ...(hasButtonStyleSplit ? ([{ id: 'button', label: 'Button' }] as const) : []),
                                  ] as const
                                ).map((t) => (
                                  <button
                                    key={t.id}
                                    type="button"
                                    onClick={() => setCardStyleSubTarget(t.id)}
                                    className={`rounded px-2 py-1 text-[11px] font-medium transition ${cardStyleSubTarget === t.id
                                      ? 'bg-[#D8EC36] text-[#171717]'
                                      : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100'
                                      }`}
                                  >
                                    {t.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          {cardStyleSubTarget === 'block' &&
                            (selectedTarget.kind === 'media' ||
                              (selectedTarget.kind === 'card' &&
                                (activeCardSection?.kind === 'image' ||
                                  activeCardSection?.kind === 'image_card' ||
                                  activeCardSection?.kind === 'gallery' ||
                                  Boolean(activeCardSection?.imageDataUrl)))) && (
                              <div className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50/70 p-3 dark:border-neutral-800 dark:bg-neutral-900/50">
                                <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">Animation</span>
                                <BlockEffectsControls
                                  showBackground={false}
                                  style={activeElementStyle}
                                  pageAnimation={draft.animation}
                                  onChange={updateElementStyle}
                                  pickImage={compressImageToDataUrl}
                                  onError={(m) => notify({ type: 'error', message: m })}
                                />
                              </div>
                            )}

                          {cardStyleSubTarget === 'block' &&
                            (selectedTarget.kind === 'media' ||
                              (selectedTarget.kind === 'card' &&
                                (activeCardSection?.kind === 'image' ||
                                  activeCardSection?.kind === 'image_card' ||
                                  activeCardSection?.kind === 'gallery' ||
                                  Boolean(activeCardSection?.imageDataUrl)))) && (
                              <div className="space-y-3 rounded-lg border border-neutral-200 bg-neutral-50/70 p-3 dark:border-neutral-800 dark:bg-neutral-900/50">
                                <div className="flex items-center justify-between">
                                  <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">
                                    Image Style &amp; Layout
                                  </span>
                                  <div className="flex items-center gap-2">
                                    {selectedTarget.kind === 'card' && (
                                      <button
                                        type="button"
                                        onClick={applyStyleToAllMatchingBlocks}
                                        title="Copy this card's style to all other blocks of the same type"
                                        className="rounded border border-neutral-300 bg-white px-2 py-0.5 text-[11px] font-medium text-neutral-700 hover:bg-[#D8EC36]/30 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200"
                                      >
                                        Apply to all
                                      </button>
                                    )}
                                    {selectedStyleKey && draft.styles?.[selectedStyleKey] && (
                                      <button
                                        type="button"
                                        onClick={resetElementStyle}
                                        className="text-[11px] font-medium text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                                      >
                                        Reset
                                      </button>
                                    )}
                                  </div>
                                </div>

                                <div className="grid grid-cols-2 gap-2">
                                  <div>
                                    <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                      Width (px)
                                    </label>
                                    <div className="flex items-center overflow-hidden rounded-lg border border-neutral-200 bg-white focus-within:border-[#D8EC36] dark:border-neutral-700 dark:bg-neutral-950">
                                      <input
                                        type="text"
                                        inputMode="numeric"
                                        value={imgWidthInput}
                                        placeholder="Auto"
                                        aria-label="Image width in pixels"
                                        onChange={(e) => {
                                          const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                                          setImgWidthInput(digits);
                                          if (digits === '') {
                                            updateElementStyle({ imageWidthPx: undefined });
                                            return;
                                          }
                                          const n = Number(digits);
                                          if (n >= 40 && n <= 960) updateElementStyle({ imageWidthPx: n });
                                        }}
                                        onBlur={() => {
                                          if (!imgWidthInput) return;
                                          const clamped = Math.min(960, Math.max(40, Number(imgWidthInput) || 40));
                                          setImgWidthInput(String(clamped));
                                          updateElementStyle({ imageWidthPx: clamped });
                                        }}
                                        className="w-full min-w-0 bg-transparent px-2.5 py-1.5 text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100"
                                      />
                                      <div className="flex flex-col border-l border-neutral-200 dark:border-neutral-700">
                                        <button
                                          type="button"
                                          aria-label="Increase image width"
                                          onClick={() => {
                                            const next = Math.min(960, (activeElementStyle.imageWidthPx ?? 400) + 20);
                                            setImgWidthInput(String(next));
                                            updateElementStyle({ imageWidthPx: next });
                                          }}
                                          className="px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                        >
                                          <ChevronUp className="h-3 w-3" />
                                        </button>
                                        <button
                                          type="button"
                                          aria-label="Decrease image width"
                                          onClick={() => {
                                            const next = Math.max(40, (activeElementStyle.imageWidthPx ?? 400) - 20);
                                            setImgWidthInput(String(next));
                                            updateElementStyle({ imageWidthPx: next });
                                          }}
                                          className="border-t border-neutral-200 px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                        >
                                          <ChevronDown className="h-3 w-3" />
                                        </button>
                                      </div>
                                    </div>
                                  </div>

                                  <div>
                                    <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                      Height (px)
                                    </label>
                                    <div className="flex items-center overflow-hidden rounded-lg border border-neutral-200 bg-white focus-within:border-[#D8EC36] dark:border-neutral-700 dark:bg-neutral-950">
                                      <input
                                        type="text"
                                        inputMode="numeric"
                                        value={imgHeightInput}
                                        placeholder="360"
                                        aria-label="Image height in pixels"
                                        onChange={(e) => {
                                          const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                                          setImgHeightInput(digits);
                                          if (digits === '') {
                                            updateElementStyle({ imageHeightPx: undefined });
                                            return;
                                          }
                                          const n = Number(digits);
                                          if (n >= 40 && n <= 800) updateElementStyle({ imageHeightPx: n });
                                        }}
                                        onBlur={() => {
                                          if (!imgHeightInput) return;
                                          const clamped = Math.min(800, Math.max(40, Number(imgHeightInput) || 40));
                                          setImgHeightInput(String(clamped));
                                          updateElementStyle({ imageHeightPx: clamped });
                                        }}
                                        className="w-full min-w-0 bg-transparent px-2.5 py-1.5 text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100"
                                      />
                                      <div className="flex flex-col border-l border-neutral-200 dark:border-neutral-700">
                                        <button
                                          type="button"
                                          aria-label="Increase image height"
                                          onClick={() => {
                                            const next = Math.min(800, (activeElementStyle.imageHeightPx ?? 360) + 20);
                                            setImgHeightInput(String(next));
                                            updateElementStyle({ imageHeightPx: next });
                                          }}
                                          className="px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                        >
                                          <ChevronUp className="h-3 w-3" />
                                        </button>
                                        <button
                                          type="button"
                                          aria-label="Decrease image height"
                                          onClick={() => {
                                            const next = Math.max(40, (activeElementStyle.imageHeightPx ?? 360) - 20);
                                            setImgHeightInput(String(next));
                                            updateElementStyle({ imageHeightPx: next });
                                          }}
                                          className="border-t border-neutral-200 px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                        >
                                          <ChevronDown className="h-3 w-3" />
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                </div>

                                <div className="grid grid-cols-2 gap-2">
                                  <div>
                                    <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                      Image Fit
                                    </label>
                                    <Select
                                      value={activeElementStyle.imageFit ?? 'cover'}
                                      onChange={(e) => updateElementStyle({ imageFit: e.target.value as 'cover' | 'contain' })}
                                    >
                                      <option value="cover">Cover (Crop to fill)</option>
                                      <option value="contain">Contain (Full image)</option>
                                    </Select>
                                  </div>
                                  <div>
                                    <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                      Border Radius (px)
                                    </label>
                                    <div className="flex items-center overflow-hidden rounded-lg border border-neutral-200 bg-white focus-within:border-[#D8EC36] dark:border-neutral-700 dark:bg-neutral-950">
                                      <input
                                        type="text"
                                        inputMode="numeric"
                                        value={radiusInput}
                                        placeholder="14"
                                        aria-label="Image border radius in pixels"
                                        onChange={(e) => {
                                          const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                                          setRadiusInput(digits);
                                          if (digits === '') {
                                            updateElementStyle({ borderRadiusPx: undefined });
                                            return;
                                          }
                                          const n = Math.min(500, Math.max(0, Number(digits)));
                                          updateElementStyle({ borderRadiusPx: n });
                                        }}
                                        className="w-full min-w-0 bg-transparent px-2.5 py-1.5 text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100"
                                      />
                                      <div className="flex flex-col border-l border-neutral-200 dark:border-neutral-700">
                                        <button
                                          type="button"
                                          aria-label="Increase border radius"
                                          onClick={() => {
                                            const next = Math.min(500, (activeElementStyle.borderRadiusPx ?? 14) + 4);
                                            setRadiusInput(String(next));
                                            updateElementStyle({ borderRadiusPx: next });
                                          }}
                                          className="px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                        >
                                          <ChevronUp className="h-3 w-3" />
                                        </button>
                                        <button
                                          type="button"
                                          aria-label="Decrease border radius"
                                          onClick={() => {
                                            const next = Math.max(0, (activeElementStyle.borderRadiusPx ?? 14) - 4);
                                            setRadiusInput(String(next));
                                            updateElementStyle({ borderRadiusPx: next });
                                          }}
                                          className="border-t border-neutral-200 px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                        >
                                          <ChevronDown className="h-3 w-3" />
                                        </button>
                                      </div>
                                    </div>
                                    <div className="mt-1.5 flex flex-wrap gap-1">
                                      {[
                                        { label: 'Square', v: 0 },
                                        { label: 'Rounded', v: 20 },
                                        { label: 'Pill', v: 48 },
                                        { label: 'Circle', v: 500 },
                                      ].map((r) => (
                                        <button
                                          key={r.label}
                                          type="button"
                                          onClick={() => {
                                            setRadiusInput(String(r.v));
                                            updateElementStyle({ borderRadiusPx: r.v });
                                          }}
                                          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${activeElementStyle.borderRadiusPx === r.v
                                            ? 'border-[#D8EC36] bg-[#D8EC36]/30 text-[#171717] dark:border-[#D8EC36] dark:bg-[#D8EC36]/20 dark:text-[#D8EC36]'
                                            : 'border-neutral-200 text-neutral-600 dark:border-neutral-700 dark:text-neutral-300'
                                            }`}
                                        >
                                          {r.label}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-1 rounded-lg border border-neutral-200 bg-white p-0.5 dark:border-neutral-700 dark:bg-neutral-950">
                                    {(
                                      [
                                        { id: 'left', icon: AlignLeft, label: 'Align left' },
                                        { id: 'center', icon: AlignCenter, label: 'Align center' },
                                        { id: 'right', icon: AlignRight, label: 'Align right' },
                                      ] as const
                                    ).map(({ id, icon: Icon, label }) => (
                                      <button
                                        key={id}
                                        type="button"
                                        title={label}
                                        onClick={() => updateElementStyle({ align: id })}
                                        className={`rounded-md p-1.5 ${activeElementStyle.align === id
                                          ? 'bg-[#D8EC36] text-[#171717]'
                                          : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
                                          }`}
                                      >
                                        <Icon className="h-3.5 w-3.5" />
                                      </button>
                                    ))}
                                  </div>

                                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                                    <input
                                      type="checkbox"
                                      checked={Boolean(activeElementStyle.shadow)}
                                      onChange={(e) => updateElementStyle({ shadow: e.target.checked })}
                                      className="accent-[#D8EC36]"
                                    />
                                    Drop Shadow
                                  </label>
                                </div>
                              </div>
                            )}

                          {selectedTarget.kind !== 'media' && (() => {
                            const isOuterSection =
                              selectedTarget.kind === 'headerSection' ||
                              selectedTarget.kind === 'heroSection' ||
                              selectedTarget.kind === 'descriptionSection' ||
                              selectedTarget.kind === 'gridSection' ||
                              selectedTarget.kind === 'contactSection' ||
                              (selectedTarget.kind === 'footerSection' && !selectedTarget.part);
                            const isCardBox =
                              (selectedTarget.kind === 'card' &&
                                cardStyleSubTarget === 'block' &&
                                !['heading', 'text'].includes(activeCardSection?.kind ?? 'card')) ||
                              (selectedTarget.kind === 'footerSection' && Boolean(selectedTarget.part));
                            const isGradientBg = Boolean(activeElementStyle.bgColor?.trim().toLowerCase().startsWith('linear-gradient('));
                            const gradMatch = activeElementStyle.bgColor?.match(
                              /^linear-gradient\(\s*([^,]+?)\s*,\s*(#[0-9a-fA-F]{6})[^,]*,\s*(#[0-9a-fA-F]{6})[^)]*\)$/i,
                            );
                            const gradDir = gradMatch?.[1] ?? '135deg';
                            const gradFrom = gradMatch?.[2] ?? '#f8fafc';
                            const gradTo = gradMatch?.[3] ?? '#e2e8f0';
                            return (
                              <div className="space-y-3 rounded-lg border border-neutral-200 bg-neutral-50/70 p-3 dark:border-neutral-800 dark:bg-neutral-900/50">
{(selectedTarget.kind === 'heroSection' || selectedTarget.kind === 'descriptionSection' || selectedTarget.kind === 'contactSection') && (
                                  <FixedMenuOption
                                    part={selectedTarget.kind === 'heroSection' ? 'home' : selectedTarget.kind === 'descriptionSection' ? 'about' : 'contact'}
                                    names={draft.menuNames}
                                    hidden={draft.menuHidden}
                                    onChange={({ names, hidden }) => setDraft(applyFixedMenu(draft, names, hidden))}
                                  />
                                )}
                                {selectedTarget.kind === 'gridSection' && (
                                  <OuterMenuOption
                                    sections={draft.sections}
                                    part={selectedTarget.part}
                                    onPatch={(index, navLabel) =>
                                      setDraft(applyMenuLabel(draft, index, navLabel))
                                    }
                                  />
                                )}
                                <div className="flex items-center justify-between">
                                  <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">
                                    {isOuterSection
                                      ? 'Outer Section Style'
                                      : isCardBox
                                        ? 'Box Size & Style'
                                        : cardStyleSubTarget === 'icon'
                                          ? 'Icon Alignment & Color'
                                          : cardStyleSubTarget === 'title'
                                            ? 'Title Typography & Color'
                                            : cardStyleSubTarget === 'body'
                                              ? 'Description Typography & Color'
                                              : cardStyleSubTarget === 'button'
                                                ? 'Button Style & Alignment'
                                                : 'Typography & Spacing'}
                                  </span>
                                  <div className="flex items-center gap-2">
                                    {selectedTarget.kind === 'card' && (
                                      <button
                                        type="button"
                                        onClick={applyStyleToAllMatchingBlocks}
                                        title="Copy this card's style to all other blocks of the same type"
                                        className="rounded border border-neutral-300 bg-white px-2 py-0.5 text-[11px] font-medium text-neutral-700 hover:bg-[#D8EC36]/30 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200"
                                      >
                                        Apply to all
                                      </button>
                                    )}
                                    {selectedStyleKey && draft.styles?.[selectedStyleKey] && (
                                      <button
                                        type="button"
                                        onClick={resetElementStyle}
                                        className="text-[11px] font-medium text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                                      >
                                        Reset
                                      </button>
                                    )}
                                  </div>
                                </div>

                                {isCardBox ? (
                                  <>
                                    <div className="grid grid-cols-2 gap-2">
                                      <div>
                                        <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                          Box Width (px)
                                        </label>
                                        <div className="flex items-center overflow-hidden rounded-lg border border-neutral-200 bg-white focus-within:border-[#D8EC36] dark:border-neutral-700 dark:bg-neutral-950">
                                          <input
                                            type="text"
                                            inputMode="numeric"
                                            value={boxWidthInput}
                                            placeholder="Auto"
                                            aria-label="Box width in pixels"
                                            onChange={(e) => {
                                              const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                                              setBoxWidthInput(digits);
                                              if (digits === '') {
                                                updateElementStyle({ boxWidthPx: undefined });
                                                return;
                                              }
                                              const n = Number(digits);
                                              if (n >= 120 && n <= 960) updateElementStyle({ boxWidthPx: n });
                                            }}
                                            onBlur={() => {
                                              if (!boxWidthInput) return;
                                              const clamped = Math.min(960, Math.max(120, Number(boxWidthInput) || 120));
                                              setBoxWidthInput(String(clamped));
                                              updateElementStyle({ boxWidthPx: clamped });
                                            }}
                                            className="w-full min-w-0 bg-transparent px-2.5 py-1.5 text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100"
                                          />
                                          <div className="flex flex-col border-l border-neutral-200 dark:border-neutral-700">
                                            <button
                                              type="button"
                                              aria-label="Increase box width"
                                              onClick={() => {
                                                const next = Math.min(960, Math.max(120, (activeElementStyle.boxWidthPx ?? measuredSize?.width ?? 320) + 20));
                                                setBoxWidthInput(String(next));
                                                updateElementStyle({ boxWidthPx: next });
                                              }}
                                              className="px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                            >
                                              <ChevronUp className="h-3 w-3" />
                                            </button>
                                            <button
                                              type="button"
                                              aria-label="Decrease box width"
                                              onClick={() => {
                                                const next = Math.max(120, Math.min(960, (activeElementStyle.boxWidthPx ?? measuredSize?.width ?? 320) - 20));
                                                setBoxWidthInput(String(next));
                                                updateElementStyle({ boxWidthPx: next });
                                              }}
                                              className="border-t border-neutral-200 px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                            >
                                              <ChevronDown className="h-3 w-3" />
                                            </button>
                                          </div>
                                        </div>
                                      </div>

                                      <div>
                                        <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                          Box Height (px)
                                        </label>
                                        <div className="flex items-center overflow-hidden rounded-lg border border-neutral-200 bg-white focus-within:border-[#D8EC36] dark:border-neutral-700 dark:bg-neutral-950">
                                          <input
                                            type="text"
                                            inputMode="numeric"
                                            value={boxHeightInput}
                                            placeholder="Auto"
                                            aria-label="Box height in pixels"
                                            onChange={(e) => {
                                              const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 4);
                                              setBoxHeightInput(digits);
                                              if (digits === '') {
                                                updateElementStyle({ boxHeightPx: undefined });
                                                return;
                                              }
                                              const n = Number(digits);
                                              if (n >= 24 && n <= 1200) updateElementStyle({ boxHeightPx: n });
                                            }}
                                            onBlur={() => {
                                              if (!boxHeightInput) return;
                                              const clamped = Math.min(1200, Math.max(24, Number(boxHeightInput) || 24));
                                              setBoxHeightInput(String(clamped));
                                              updateElementStyle({ boxHeightPx: clamped });
                                            }}
                                            className="w-full min-w-0 bg-transparent px-2.5 py-1.5 text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100"
                                          />
                                          <div className="flex flex-col border-l border-neutral-200 dark:border-neutral-700">
                                            <button
                                              type="button"
                                              aria-label="Increase box height"
                                              onClick={() => {
                                                const next = Math.min(1200, Math.max(24, (activeElementStyle.boxHeightPx ?? measuredSize?.height ?? 180) + 20));
                                                setBoxHeightInput(String(next));
                                                updateElementStyle({ boxHeightPx: next });
                                              }}
                                              className="px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                            >
                                              <ChevronUp className="h-3 w-3" />
                                            </button>
                                            <button
                                              type="button"
                                              aria-label="Decrease box height"
                                              onClick={() => {
                                                const next = Math.max(24, Math.min(1200, (activeElementStyle.boxHeightPx ?? measuredSize?.height ?? 180) - 20));
                                                setBoxHeightInput(String(next));
                                                updateElementStyle({ boxHeightPx: next });
                                              }}
                                              className="border-t border-neutral-200 px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                            >
                                              <ChevronDown className="h-3 w-3" />
                                            </button>
                                          </div>
                                        </div>
                                      </div>
                                    </div>
                                    <div className="mt-2">
                                      <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                        Alignment
                                      </label>
                                      <div className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white p-0.5 dark:border-neutral-700 dark:bg-neutral-950">
                                        {(
                                          [
                                            { id: 'left', icon: AlignLeft, label: 'Align left' },
                                            { id: 'center', icon: AlignCenter, label: 'Align center' },
                                            { id: 'right', icon: AlignRight, label: 'Align right' },
                                          ] as const
                                        ).map(({ id, icon: Icon, label }) => (
                                          <button
                                            key={id}
                                            type="button"
                                            title={label}
                                            aria-label={label}
                                            onClick={() => updateElementStyle({ align: id })}
                                            className={`rounded-md p-1.5 ${(activeElementStyle.align ?? 'left') === id
                                              ? 'bg-[#D8EC36] text-[#171717]'
                                              : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
                                              }`}
                                          >
                                            <Icon className="h-3.5 w-3.5" />
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  </>
                                ) : cardStyleSubTarget === 'icon' ? (
                                  <div>
                                    <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                      Icon Alignment
                                    </label>
                                    <div className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white p-0.5 dark:border-neutral-700 dark:bg-neutral-950">
                                      {(
                                        [
                                          { id: 'left', icon: AlignLeft, label: 'Align icon left' },
                                          { id: 'center', icon: AlignCenter, label: 'Align icon center' },
                                          { id: 'right', icon: AlignRight, label: 'Align icon right' },
                                        ] as const
                                      ).map(({ id, icon: Icon, label }) => (
                                        <button
                                          key={id}
                                          type="button"
                                          title={label}
                                          aria-label={label}
                                          onClick={() => updateElementStyle({ align: id })}
                                          className={`rounded-md p-1.5 ${
                                            (activeElementStyle.align ?? 'left') === id
                                              ? 'bg-[#D8EC36] text-[#171717]'
                                              : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
                                          }`}
                                        >
                                          <Icon className="h-3.5 w-3.5" />
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                ) : !isOuterSection ? (
                                  <>
                                    {/* Font Size + / - & Font Family */}
                                    <div className="grid grid-cols-2 gap-2">
                                      <div>
                                        <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                          Size (px)
                                        </label>
                                        <div className="flex items-center overflow-hidden rounded-lg border border-neutral-200 bg-white focus-within:border-[#D8EC36] dark:border-neutral-700 dark:bg-neutral-950">
                                          <input
                                            type="text"
                                            inputMode="numeric"
                                            value={fontSizeInput}
                                            placeholder={String(defaultFontSizePx)}
                                            aria-label="Font size in pixels"
                                            onChange={(e) => {
                                              const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 2);
                                              setFontSizeInput(digits);
                                              if (digits === '') {
                                                updateElementStyle({ fontSizePx: undefined });
                                                return;
                                              }
                                              const n = Number(digits);
                                              if (n >= 12 && n <= 72) {
                                                updateElementStyle({ fontSizePx: n });
                                              }
                                            }}
                                            onBlur={() => {
                                              if (fontSizeInput === '') {
                                                setFontSizeInput(String(defaultFontSizePx));
                                                return;
                                              }
                                              const clamped = Math.min(72, Math.max(12, Number(fontSizeInput) || defaultFontSizePx));
                                              setFontSizeInput(String(clamped));
                                              updateElementStyle({ fontSizePx: clamped });
                                            }}
                                            className="w-full min-w-0 bg-transparent px-2.5 py-1.5 text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100"
                                          />
                                          <div className="flex flex-col border-l border-neutral-200 dark:border-neutral-700">
                                            <button
                                              type="button"
                                              aria-label="Increase font size"
                                              onClick={() => {
                                                const next = Math.min(72, (activeElementStyle.fontSizePx ?? defaultFontSizePx) + 1);
                                                setFontSizeInput(String(next));
                                                updateElementStyle({ fontSizePx: next });
                                              }}
                                              className="px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                            >
                                              <ChevronUp className="h-3 w-3" />
                                            </button>
                                            <button
                                              type="button"
                                              aria-label="Decrease font size"
                                              onClick={() => {
                                                const next = Math.max(12, (activeElementStyle.fontSizePx ?? defaultFontSizePx) - 1);
                                                setFontSizeInput(String(next));
                                                updateElementStyle({ fontSizePx: next });
                                              }}
                                              className="border-t border-neutral-200 px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                            >
                                              <ChevronDown className="h-3 w-3" />
                                            </button>
                                          </div>
                                        </div>
                                      </div>

                                      <div>
                                        <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                          Font
                                        </label>
                                        <Select
                                          value={activeElementStyle.fontFamily ?? 'sans'}
                                          onChange={(e) => updateElementStyle({ fontFamily: e.target.value as StarterFontFamily })}
                                        >
                                          <option value="sans">Modern Sans</option>
                                          <option value="inter">Clean UI (Inter)</option>
                                          <option value="poppins">Poppins</option>
                                          <option value="montserrat">Montserrat</option>
                                          <option value="lato">Lato</option>
                                          <option value="opensans">Open Sans</option>
                                          <option value="raleway">Raleway</option>
                                          <option value="geometric">Geometric</option>
                                          <option value="humanist">Humanist</option>
                                          <option value="grotesk">Grotesk</option>
                                          <option value="rounded">Rounded</option>
                                          <option value="serif">Classic Serif</option>
                                          <option value="playfair">Playfair Display</option>
                                          <option value="merriweather">Merriweather</option>
                                          <option value="lora">Lora</option>
                                          <option value="editorial">Editorial</option>
                                          <option value="times">Traditional Serif</option>
                                          <option value="baskerville">Literary Serif</option>
                                          <option value="slab">Slab Serif</option>
                                          <option value="mono">Monospace</option>
                                          <option value="firacode">Fira Code</option>
                                          <option value="typewriter">Typewriter</option>
                                          <option value="display">Display Bold</option>
                                          <option value="casual">Casual Script</option>
                                          <option value="calibri">Calibri</option>
                                          <option value="arial">Arial</option>
                                          <option value="verdana">Verdana</option>
                                          <option value="tahoma">Tahoma</option>
                                          <option value="lucida">Lucida Sans</option>
                                        </Select>
                                      </div>
                                    </div>

                                    {/* Style (B / I / U) + Alignment (L / C / R) */}
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <div className="flex items-center gap-1 rounded-lg border border-neutral-200 bg-white p-0.5 dark:border-neutral-700 dark:bg-neutral-950">
                                        <button
                                          type="button"
                                          title="Bold"
                                          onClick={() => updateElementStyle({ bold: !activeElementStyle.bold })}
                                          className={`rounded-md p-1.5 ${activeElementStyle.bold
                                            ? 'bg-[#D8EC36] text-[#171717]'
                                            : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
                                            }`}
                                        >
                                          <Bold className="h-3.5 w-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          title="Italic"
                                          onClick={() => updateElementStyle({ italic: !activeElementStyle.italic })}
                                          className={`rounded-md p-1.5 ${activeElementStyle.italic
                                            ? 'bg-[#D8EC36] text-[#171717]'
                                            : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
                                            }`}
                                        >
                                          <Italic className="h-3.5 w-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          title="Underline"
                                          onClick={() => updateElementStyle({ underline: !activeElementStyle.underline })}
                                          className={`rounded-md p-1.5 ${activeElementStyle.underline
                                            ? 'bg-[#D8EC36] text-[#171717]'
                                            : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
                                            }`}
                                        >
                                          <Underline className="h-3.5 w-3.5" />
                                        </button>
                                      </div>

                                      <div className="flex items-center gap-1 rounded-lg border border-neutral-200 bg-white p-0.5 dark:border-neutral-700 dark:bg-neutral-950">
                                        {(
                                          [
                                            { id: 'left', icon: AlignLeft, label: 'Align left' },
                                            { id: 'center', icon: AlignCenter, label: 'Align center' },
                                            { id: 'right', icon: AlignRight, label: 'Align right' },
                                          ] as const
                                        ).map(({ id, icon: Icon, label }) => (
                                          <button
                                            key={id}
                                            type="button"
                                            title={label}
                                            onClick={() => updateElementStyle({ align: id })}
                                            className={`rounded-md p-1.5 ${activeElementStyle.align === id
                                              ? 'bg-[#D8EC36] text-[#171717]'
                                              : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
                                              }`}
                                          >
                                            <Icon className="h-3.5 w-3.5" />
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  </>
                                ) : null}

                                {/* Text Color & Background / Button Color */}
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                  <div>
                                    <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                      Text Color
                                    </label>
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="color"
                                        value={activeElementStyle.color ?? (selectedTarget.kind === 'cta' ? '#ffffff' : '#171717')}
                                        onChange={(e) => {
                                          setColorInput(e.target.value);
                                          updateElementStyle({ color: e.target.value });
                                        }}
                                        aria-label="Text color"
                                        className="h-8 w-9 cursor-pointer rounded border border-neutral-200 bg-transparent p-0.5 dark:border-neutral-700"
                                      />
                                      <input
                                        value={colorInput}
                                        onChange={(e) => {
                                          const v = e.target.value;
                                          setColorInput(v);
                                          const trimmed = v.trim();
                                          if (trimmed === '') {
                                            updateElementStyle({ color: undefined });
                                          } else {
                                            const hex = normalizeHexColorInput(trimmed);
                                            if (hex) updateElementStyle({ color: hex });
                                          }
                                        }}
                                        onBlur={() => {
                                          const hex = normalizeHexColorInput(colorInput.trim());
                                          if (hex) {
                                            setColorInput(hex);
                                            updateElementStyle({ color: hex });
                                          }
                                        }}
                                        onKeyDown={(e) => {
                                          if (e.key !== 'Enter') return;
                                          const hex = normalizeHexColorInput(colorInput.trim());
                                          if (hex) {
                                            setColorInput(hex);
                                            updateElementStyle({ color: hex });
                                          }
                                        }}
                                        placeholder={selectedTarget.kind === 'cta' ? '#ffffff' : '#171717'}
                                        maxLength={7}
                                        className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                                      />
                                    </div>
                                  </div>

                                  <div>
                                    <div className="mb-1 flex items-center justify-between gap-1">
                                      <label className="block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                        {selectedTarget.kind === 'cta' ? 'Button Color' : 'Background Color'}
                                      </label>
                                      {selectedTarget.kind !== 'cta' && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (isGradientBg) {
                                              setBgColorInput(gradFrom);
                                              updateElementStyle({ bgColor: gradFrom });
                                            } else {
                                              const nextGrad = `linear-gradient(135deg, ${
                                                /^#[0-9a-fA-F]{6}$/.test(activeElementStyle.bgColor ?? '')
                                                  ? activeElementStyle.bgColor
                                                  : '#f8fafc'
                                              }, #e2e8f0)`;
                                              setBgColorInput(nextGrad);
                                              updateElementStyle({ bgColor: nextGrad });
                                            }
                                          }}
                                          className="text-[10px] font-semibold text-[#0a7c78] hover:underline dark:text-[#D8EC36]"
                                        >
                                          {isGradientBg ? 'Use Solid' : 'Use Gradient'}
                                        </button>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="color"
                                        value={
                                          /^#[0-9a-fA-F]{6}$/.test(activeElementStyle.bgColor ?? '')
                                            ? activeElementStyle.bgColor!
                                            : selectedTarget.kind === 'cta'
                                              ? draft.accentColor
                                              : '#ffffff'
                                        }
                                        onChange={(e) => {
                                          setBgColorInput(e.target.value);
                                          updateElementStyle({ bgColor: e.target.value });
                                        }}
                                        aria-label={selectedTarget.kind === 'cta' ? 'Button color' : 'Background color'}
                                        className="h-8 w-9 cursor-pointer rounded border border-neutral-200 bg-transparent p-0.5 dark:border-neutral-700"
                                      />
                                      <input
                                        value={bgColorInput}
                                        onChange={(e) => {
                                          const v = e.target.value;
                                          setBgColorInput(v);
                                          const trimmed = v.trim();
                                          if (trimmed === '') {
                                            updateElementStyle({ bgColor: undefined });
                                          } else if (isSafeStarterBgColor(trimmed)) {
                                            updateElementStyle({ bgColor: trimmed });
                                          } else {
                                            const hex = normalizeHexColorInput(trimmed);
                                            if (hex) updateElementStyle({ bgColor: hex });
                                          }
                                        }}
                                        placeholder={selectedTarget.kind === 'cta' ? draft.accentColor : 'Transparent or linear-gradient(...)'}
                                        maxLength={240}
                                        className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                                      />
                                    </div>
                                    {isGradientBg && selectedTarget.kind !== 'cta' && (
                                      <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                                        <label className="flex items-center gap-1 rounded border border-neutral-200 bg-white px-1.5 py-1 text-[10px] dark:border-neutral-700 dark:bg-neutral-950">
                                          <span className="text-neutral-500">From</span>
                                          <input
                                            type="color"
                                            value={gradFrom}
                                            onChange={(e) => {
                                              const next = `linear-gradient(${gradDir}, ${e.target.value}, ${gradTo})`;
                                              setBgColorInput(next);
                                              updateElementStyle({ bgColor: next });
                                            }}
                                            className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0"
                                          />
                                        </label>
                                        <label className="flex items-center gap-1 rounded border border-neutral-200 bg-white px-1.5 py-1 text-[10px] dark:border-neutral-700 dark:bg-neutral-950">
                                          <span className="text-neutral-500">To</span>
                                          <input
                                            type="color"
                                            value={gradTo}
                                            onChange={(e) => {
                                              const next = `linear-gradient(${gradDir}, ${gradFrom}, ${e.target.value})`;
                                              setBgColorInput(next);
                                              updateElementStyle({ bgColor: next });
                                            }}
                                            className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0"
                                          />
                                        </label>
                                        <select
                                          value={gradDir}
                                          onChange={(e) => {
                                            const next = `linear-gradient(${e.target.value}, ${gradFrom}, ${gradTo})`;
                                            setBgColorInput(next);
                                            updateElementStyle({ bgColor: next });
                                          }}
                                          aria-label="Gradient direction"
                                          className="rounded border border-neutral-200 bg-white px-1 py-1 text-[10px] text-neutral-800 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                                        >
                                          <option value="135deg">135°</option>
                                          <option value="90deg">90° →</option>
                                          <option value="180deg">180° ↓</option>
                                          <option value="45deg">45° ↗</option>
                                        </select>
                                      </div>
                                    )}
                                  </div>
                                </div>

                                <BlockEffectsControls
                                  showAnimation={!(selectedTarget.kind === 'headerSection' || selectedTarget.kind === 'footerSection' || selectedTarget.kind === 'siteTitle')}
                                  style={activeElementStyle}
                                  pageAnimation={draft.animation}
                                  onChange={updateElementStyle}
                                  pickImage={compressImageToDataUrl}
                                  onError={(m) => notify({ type: 'error', message: m })}
                                />

                                {(selectedTarget.kind === 'contact' || selectedTarget.kind === 'card' || isOuterSection) && (
                                  <div className="space-y-2.5">
                                    <div>
                                      <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                        Alignment
                                      </label>
                                      <div className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white p-0.5 dark:border-neutral-700 dark:bg-neutral-950">
                                        {(
                                          [
                                            { id: 'left', icon: AlignLeft, label: 'Align left' },
                                            { id: 'center', icon: AlignCenter, label: 'Align center' },
                                            { id: 'right', icon: AlignRight, label: 'Align right' },
                                          ] as const
                                        ).map(({ id, icon: Icon, label }) => (
                                          <button
                                            key={id}
                                            type="button"
                                            title={label}
                                            aria-label={label}
                                            onClick={() => updateElementStyle({ align: id })}
                                            className={`rounded-md p-1.5 ${
                                              (activeElementStyle.align ?? 'left') === id
                                                ? 'bg-[#D8EC36] text-[#171717]'
                                                : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
                                            }`}
                                          >
                                            <Icon className="h-3.5 w-3.5" />
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                    <div>
                                      <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                        Section Padding (px)
                                      </label>
                                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                                        {(
                                          [
                                            { key: 'paddingTopPx', label: 'Top' },
                                            { key: 'paddingBottomPx', label: 'Bottom' },
                                            { key: 'paddingLeftPx', label: 'Left' },
                                            { key: 'paddingRightPx', label: 'Right' },
                                          ] as const
                                        ).map(({ key, label }) => (
                                          <div key={key}>
                                            <span className="mb-0.5 block text-center text-[10px] text-neutral-500 dark:text-neutral-400">
                                              {label}
                                            </span>
                                            <input
                                              type="text"
                                              inputMode="numeric"
                                              value={activeElementStyle[key] ?? ''}
                                              placeholder="Auto"
                                              aria-label={`Section ${label.toLowerCase()} padding in pixels`}
                                              onChange={(e) => {
                                                const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                                                if (digits === '') {
                                                  updateElementStyle({ [key]: undefined });
                                                  return;
                                                }
                                                const n = Number(digits);
                                                if (n >= 0 && n <= 500) updateElementStyle({ [key]: n });
                                              }}
                                              className="w-full rounded-lg border border-neutral-200 bg-white px-2 py-1 text-center text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                                            />
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                    <div>
                                      <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                        Section Margin (px)
                                      </label>
                                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                                        {(
                                          [
                                            { key: 'marginTopPx', label: 'Top' },
                                            { key: 'marginBottomPx', label: 'Bottom' },
                                            { key: 'marginLeftPx', label: 'Left' },
                                            { key: 'marginRightPx', label: 'Right' },
                                          ] as const
                                        ).map(({ key, label }) => (
                                          <div key={key}>
                                            <span className="mb-0.5 block text-center text-[10px] text-neutral-500 dark:text-neutral-400">
                                              {label}
                                            </span>
                                            <input
                                              type="text"
                                              inputMode="numeric"
                                              value={activeElementStyle[key] ?? ''}
                                              placeholder="Auto"
                                              aria-label={`Section ${label.toLowerCase()} margin in pixels`}
                                              onChange={(e) => {
                                                const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                                                if (digits === '') {
                                                  updateElementStyle({ [key]: undefined });
                                                  return;
                                                }
                                                const n = Number(digits);
                                                if (n >= 0 && n <= 500) updateElementStyle({ [key]: n });
                                              }}
                                              className="w-full rounded-lg border border-neutral-200 bg-white px-2 py-1 text-center text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                                            />
                                          </div>
                                        ))}
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {selectedTarget.kind === 'cta' && (
                                  <div>
                                    <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                      Border Radius (px)
                                    </label>
                                    <div className="flex items-center overflow-hidden rounded-lg border border-neutral-200 bg-white focus-within:border-[#D8EC36] dark:border-neutral-700 dark:bg-neutral-950">
                                      <input
                                        type="text"
                                        inputMode="numeric"
                                        value={radiusInput}
                                        placeholder="8"
                                        aria-label="Button border radius in pixels"
                                        onChange={(e) => {
                                          const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                                          setRadiusInput(digits);
                                          if (digits === '') {
                                            updateElementStyle({ borderRadiusPx: undefined });
                                            return;
                                          }
                                          updateElementStyle({ borderRadiusPx: Math.min(500, Math.max(0, Number(digits))) });
                                        }}
                                        className="w-full min-w-0 bg-transparent px-2.5 py-1.5 text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100"
                                      />
                                      <div className="flex flex-col border-l border-neutral-200 dark:border-neutral-700">
                                        <button
                                          type="button"
                                          aria-label="Increase button border radius"
                                          onClick={() => {
                                            const next = Math.min(500, (activeElementStyle.borderRadiusPx ?? 8) + 2);
                                            setRadiusInput(String(next));
                                            updateElementStyle({ borderRadiusPx: next });
                                          }}
                                          className="px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                        >
                                          <ChevronUp className="h-3 w-3" />
                                        </button>
                                        <button
                                          type="button"
                                          aria-label="Decrease button border radius"
                                          onClick={() => {
                                            const next = Math.max(0, (activeElementStyle.borderRadiusPx ?? 8) - 2);
                                            setRadiusInput(String(next));
                                            updateElementStyle({ borderRadiusPx: next });
                                          }}
                                          className="border-t border-neutral-200 px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                        >
                                          <ChevronDown className="h-3 w-3" />
                                        </button>
                                      </div>
                                    </div>
                                    <div className="mt-1.5 flex flex-wrap gap-1">
                                      {[
                                        { label: 'Square', v: 0 },
                                        { label: 'Rounded', v: 12 },
                                        { label: 'Pill', v: 99 },
                                      ].map((r) => (
                                        <button
                                          key={r.label}
                                          type="button"
                                          onClick={() => {
                                            setRadiusInput(String(r.v));
                                            updateElementStyle({ borderRadiusPx: r.v });
                                          }}
                                          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${activeElementStyle.borderRadiusPx === r.v
                                            ? 'border-[#D8EC36] bg-[#D8EC36]/30 text-[#171717] dark:border-[#D8EC36] dark:bg-[#D8EC36]/20 dark:text-[#D8EC36]'
                                            : 'border-neutral-200 text-neutral-600 dark:border-neutral-700 dark:text-neutral-300'
                                            }`}
                                        >
                                          {r.label}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                          {selectedTarget.kind !== 'headerSection' &&
                            selectedTarget.kind !== 'heroSection' &&
                            selectedTarget.kind !== 'descriptionSection' &&
                            selectedTarget.kind !== 'gridSection' &&
                            selectedTarget.kind !== 'contactSection' &&
                            !(selectedTarget.kind === 'footerSection' && !selectedTarget.part) &&
                            selectedTarget.kind !== 'media' && (
                              <div className="space-y-2.5 rounded-lg border border-neutral-200 bg-neutral-50/70 p-3 dark:border-neutral-800 dark:bg-neutral-900/50">
                                <div className="flex items-center justify-between">
                                  <span className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
                                    Alignment, Size &amp; Padding
                                  </span>
                                  <div className="flex items-center gap-2">
                                    {selectedTarget.kind === 'card' && (
                                      <button
                                        type="button"
                                        onClick={applyStyleToAllMatchingBlocks}
                                        title="Copy this card's style to all other blocks of the same type"
                                        className="rounded border border-neutral-300 bg-white px-2 py-0.5 text-[11px] font-medium text-neutral-700 hover:bg-[#D8EC36]/30 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200"
                                      >
                                        Apply to all
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => setInspectorTab('style')}
                                      className="text-[11px] font-medium text-neutral-600 hover:text-neutral-900 hover:underline dark:text-neutral-400 dark:hover:text-neutral-200"
                                    >
                                      More Style →
                                    </button>
                                  </div>
                                </div>
                                {hasTitleBodyStyleSplit && (
                                  <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-md border border-neutral-200 bg-white p-1 dark:border-neutral-700 dark:bg-neutral-950">
                                    {(
                                      [
                                        { id: 'block', label: 'Box' },
                                        ...(hasIconStyleSplit ? ([{ id: 'icon', label: 'Icon' }] as const) : []),
                                        { id: 'title', label: 'Title' },
                                        { id: 'body', label: 'Description' },
                                        ...(hasButtonStyleSplit ? ([{ id: 'button', label: 'Button' }] as const) : []),
                                      ] as const
                                    ).map((t) => (
                                      <button
                                        key={t.id}
                                        type="button"
                                        onClick={() => setCardStyleSubTarget(t.id)}
                                        className={`flex-1 rounded px-2 py-1 text-[11px] font-medium transition ${
                                          cardStyleSubTarget === t.id
                                            ? 'bg-[#D8EC36] text-[#171717]'
                                            : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100'
                                        }`}
                                      >
                                        {t.label}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                {(selectedTarget.kind === 'card' ||
                                  selectedTarget.kind === 'contact' ||
                                  selectedTarget.kind === 'siteTitle' ||
                                  selectedTarget.kind === 'headline' ||
                                  selectedTarget.kind === 'tagline' ||
                                  selectedTarget.kind === 'description' ||
                                  selectedTarget.kind === 'cta' ||
                                  (selectedTarget.kind === 'footerSection' && Boolean(selectedTarget.part))) && (
                                  <div className="grid grid-cols-2 gap-2">
                                    <div>
                                      <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                        Width (px)
                                      </label>
                                      <div className="flex items-center overflow-hidden rounded-lg border border-neutral-200 bg-white focus-within:border-[#D8EC36] dark:border-neutral-700 dark:bg-neutral-950">
                                        <input
                                          type="text"
                                          inputMode="numeric"
                                          value={boxWidthInput}
                                          placeholder="Auto"
                                          aria-label="Inner container width in pixels"
                                          onChange={(e) => {
                                            const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                                            setBoxWidthInput(digits);
                                            if (digits === '') {
                                              updateElementStyle({ boxWidthPx: undefined });
                                              return;
                                            }
                                            const n = Number(digits);
                                            if (n >= 120 && n <= 960) updateElementStyle({ boxWidthPx: n });
                                          }}
                                          onBlur={() => {
                                            if (!boxWidthInput) return;
                                            const clamped = Math.min(960, Math.max(120, Number(boxWidthInput) || 120));
                                            setBoxWidthInput(String(clamped));
                                            updateElementStyle({ boxWidthPx: clamped });
                                          }}
                                          className="w-full min-w-0 bg-transparent px-2.5 py-1.5 text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100"
                                        />
                                        <div className="flex flex-col border-l border-neutral-200 dark:border-neutral-700">
                                          <button
                                            type="button"
                                            aria-label="Increase width"
                                            onClick={() => {
                                              const next = Math.min(960, Math.max(120, (activeElementStyle.boxWidthPx ?? measuredSize?.width ?? 320) + 20));
                                              setBoxWidthInput(String(next));
                                              updateElementStyle({ boxWidthPx: next });
                                            }}
                                            className="px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                          >
                                            <ChevronUp className="h-3 w-3" />
                                          </button>
                                          <button
                                            type="button"
                                            aria-label="Decrease width"
                                            onClick={() => {
                                              const next = Math.max(120, Math.min(960, (activeElementStyle.boxWidthPx ?? measuredSize?.width ?? 320) - 20));
                                              setBoxWidthInput(String(next));
                                              updateElementStyle({ boxWidthPx: next });
                                            }}
                                            className="border-t border-neutral-200 px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                          >
                                            <ChevronDown className="h-3 w-3" />
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                    <div>
                                      <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                        Height (px)
                                      </label>
                                      <div className="flex items-center overflow-hidden rounded-lg border border-neutral-200 bg-white focus-within:border-[#D8EC36] dark:border-neutral-700 dark:bg-neutral-950">
                                        <input
                                          type="text"
                                          inputMode="numeric"
                                          value={boxHeightInput}
                                          placeholder="Auto"
                                          aria-label="Inner container height in pixels"
                                          onChange={(e) => {
                                            const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 4);
                                            setBoxHeightInput(digits);
                                            if (digits === '') {
                                              updateElementStyle({ boxHeightPx: undefined });
                                              return;
                                            }
                                            const n = Number(digits);
                                            if (n >= 24 && n <= 1200) updateElementStyle({ boxHeightPx: n });
                                          }}
                                          onBlur={() => {
                                            if (!boxHeightInput) return;
                                            const clamped = Math.min(1200, Math.max(24, Number(boxHeightInput) || 24));
                                            setBoxHeightInput(String(clamped));
                                            updateElementStyle({ boxHeightPx: clamped });
                                          }}
                                          className="w-full min-w-0 bg-transparent px-2.5 py-1.5 text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100"
                                        />
                                        <div className="flex flex-col border-l border-neutral-200 dark:border-neutral-700">
                                          <button
                                            type="button"
                                            aria-label="Increase height"
                                            onClick={() => {
                                              const next = Math.min(1200, Math.max(24, (activeElementStyle.boxHeightPx ?? measuredSize?.height ?? 180) + 20));
                                              setBoxHeightInput(String(next));
                                              updateElementStyle({ boxHeightPx: next });
                                            }}
                                            className="px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                          >
                                            <ChevronUp className="h-3 w-3" />
                                          </button>
                                          <button
                                            type="button"
                                            aria-label="Decrease height"
                                            onClick={() => {
                                              const next = Math.max(24, Math.min(1200, (activeElementStyle.boxHeightPx ?? measuredSize?.height ?? 180) - 20));
                                              setBoxHeightInput(String(next));
                                              updateElementStyle({ boxHeightPx: next });
                                            }}
                                            className="border-t border-neutral-200 px-1.5 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                          >
                                            <ChevronDown className="h-3 w-3" />
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                )}
                                <div>
                                  <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                    Alignment
                                  </label>
                                  <div className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-white p-0.5 dark:border-neutral-700 dark:bg-neutral-950">
                                    {(
                                      [
                                        { id: 'left', icon: AlignLeft, label: 'Align left' },
                                        { id: 'center', icon: AlignCenter, label: 'Align center' },
                                        { id: 'right', icon: AlignRight, label: 'Align right' },
                                      ] as const
                                    ).map(({ id, icon: Icon, label }) => (
                                      <button
                                        key={id}
                                        type="button"
                                        title={label}
                                        aria-label={label}
                                        onClick={() => updateElementStyle({ align: id })}
                                        className={`rounded-md p-1.5 ${
                                          (activeElementStyle.align ?? 'left') === id
                                            ? 'bg-[#D8EC36] text-[#171717]'
                                            : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
                                        }`}
                                      >
                                        <Icon className="h-3.5 w-3.5" />
                                      </button>
                                    ))}
                                  </div>
                                </div>
                                <div>
                                  <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                    Padding (px)
                                  </label>
                                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                                    {(
                                      [
                                        { key: 'paddingTopPx', label: 'Top' },
                                        { key: 'paddingBottomPx', label: 'Bottom' },
                                        { key: 'paddingLeftPx', label: 'Left' },
                                        { key: 'paddingRightPx', label: 'Right' },
                                      ] as const
                                    ).map(({ key, label }) => (
                                      <div key={key}>
                                        <span className="mb-0.5 block text-center text-[10px] text-neutral-500 dark:text-neutral-400">
                                          {label}
                                        </span>
                                        <input
                                          type="text"
                                          inputMode="numeric"
                                          value={activeElementStyle[key] ?? ''}
                                          placeholder="Auto"
                                          aria-label={`Padding ${label.toLowerCase()} in pixels`}
                                          onChange={(e) => {
                                            const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                                            if (digits === '') {
                                              updateElementStyle({ [key]: undefined });
                                              return;
                                            }
                                            const n = Number(digits);
                                            if (n >= 0 && n <= 500) updateElementStyle({ [key]: n });
                                          }}
                                          className="w-full rounded-lg border border-neutral-200 bg-white px-2 py-1 text-center text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                                        />
                                      </div>
                                    ))}
                                  </div>
                                </div>
                                <div>
                                  <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                    Margin (px)
                                  </label>
                                  <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                                    {(
                                      [
                                        { key: 'marginTopPx', label: 'Top' },
                                        { key: 'marginBottomPx', label: 'Bottom' },
                                        { key: 'marginLeftPx', label: 'Left' },
                                        { key: 'marginRightPx', label: 'Right' },
                                      ] as const
                                    ).map(({ key, label }) => (
                                      <div key={key}>
                                        <span className="mb-0.5 block text-center text-[10px] text-neutral-500 dark:text-neutral-400">
                                          {label}
                                        </span>
                                        <input
                                          type="text"
                                          inputMode="numeric"
                                          value={activeElementStyle[key] ?? ''}
                                          placeholder="Auto"
                                          aria-label={`Margin ${label.toLowerCase()} in pixels`}
                                          onChange={(e) => {
                                            const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                                            if (digits === '') {
                                              updateElementStyle({ [key]: undefined });
                                              return;
                                            }
                                            const n = Number(digits);
                                            if (n >= 0 && n <= 500) updateElementStyle({ [key]: n });
                                          }}
                                          className="w-full rounded-lg border border-neutral-200 bg-white px-2 py-1 text-center text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                                        />
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            )}
                        </>
                      )}

                      {inspectorTab === 'advanced' && (
                        <div className="space-y-3 rounded-lg border border-neutral-200 bg-neutral-50/70 p-3 dark:border-neutral-800 dark:bg-neutral-900/50">
                          {device === 'mobile' && (
                            <div className="rounded-md border border-amber-200 bg-amber-50/80 px-2 py-1 text-[10.5px] font-medium text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
                              Mobile View — spacing applies only to mobile.
                            </div>
                          )}
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">
                              Advanced Spacing (Padding &amp; Margin)
                            </span>
                            {selectedStyleKey && draft.styles?.[selectedStyleKey] && (
                              <button
                                type="button"
                                onClick={resetElementStyle}
                                className="text-[11px] font-medium text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
                              >
                                Reset
                              </button>
                            )}
                          </div>

                          {/* Padding Top / Bottom / Left / Right */}
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                              Padding (px)
                            </label>
                            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                              {(
                                [
                                  { key: 'paddingTopPx', label: 'Top' },
                                  { key: 'paddingBottomPx', label: 'Bottom' },
                                  { key: 'paddingLeftPx', label: 'Left' },
                                  { key: 'paddingRightPx', label: 'Right' },
                                ] as const
                              ).map(({ key, label }) => {
                                const cur = activeElementStyle[key] ?? 0;
                                return (
                                  <div key={key}>
                                    <span className="mb-0.5 block text-center text-[10px] text-neutral-500 dark:text-neutral-400">
                                      {label}
                                    </span>
                                    <div className="flex items-center overflow-hidden rounded-lg border border-neutral-200 bg-white focus-within:border-[#D8EC36] dark:border-neutral-700 dark:bg-neutral-950">
                                      <input
                                        type="text"
                                        inputMode="numeric"
                                        value={activeElementStyle[key] ?? ''}
                                        placeholder="0"
                                        aria-label={`${label} padding in pixels`}
                                        onChange={(e) => {
                                          const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                                          if (digits === '') {
                                            updateElementStyle({ [key]: undefined });
                                            return;
                                          }
                                          const n = Math.min(500, Math.max(0, Number(digits)));
                                          updateElementStyle({ [key]: n });
                                        }}
                                        className="w-full min-w-0 bg-transparent px-1.5 py-1 text-center text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100"
                                      />
                                      <div className="flex flex-col border-l border-neutral-200 dark:border-neutral-700">
                                        <button
                                          type="button"
                                          aria-label={`Increase ${label} padding`}
                                          onClick={() => updateElementStyle({ [key]: Math.min(500, cur + 2) })}
                                          className="px-1 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                        >
                                          <ChevronUp className="h-2.5 w-2.5" />
                                        </button>
                                        <button
                                          type="button"
                                          aria-label={`Decrease ${label} padding`}
                                          onClick={() => updateElementStyle({ [key]: Math.max(0, cur - 2) })}
                                          className="border-t border-neutral-200 px-1 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                        >
                                          <ChevronDown className="h-2.5 w-2.5" />
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>

                          {/* Margin Top / Bottom / Left / Right */}
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                              Margin (px)
                            </label>
                            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                              {(
                                [
                                  { key: 'marginTopPx', label: 'Top' },
                                  { key: 'marginBottomPx', label: 'Bottom' },
                                  { key: 'marginLeftPx', label: 'Left' },
                                  { key: 'marginRightPx', label: 'Right' },
                                ] as const
                              ).map(({ key, label }) => {
                                const cur = activeElementStyle[key] ?? 0;
                                return (
                                  <div key={key}>
                                    <span className="mb-0.5 block text-center text-[10px] text-neutral-500 dark:text-neutral-400">
                                      {label}
                                    </span>
                                    <div className="flex items-center overflow-hidden rounded-lg border border-neutral-200 bg-white focus-within:border-[#D8EC36] dark:border-neutral-700 dark:bg-neutral-950">
                                      <input
                                        type="text"
                                        inputMode="numeric"
                                        value={activeElementStyle[key] ?? ''}
                                        placeholder="0"
                                        aria-label={`${label} margin in pixels`}
                                        onChange={(e) => {
                                          const digits = e.target.value.replace(/[^\d]/g, '').slice(0, 3);
                                          if (digits === '') {
                                            updateElementStyle({ [key]: undefined });
                                            return;
                                          }
                                          const n = Math.min(500, Math.max(0, Number(digits)));
                                          updateElementStyle({ [key]: n });
                                        }}
                                        className="w-full min-w-0 bg-transparent px-1.5 py-1 text-center text-xs font-medium text-neutral-900 placeholder:text-neutral-400 focus:outline-none dark:text-neutral-100"
                                      />
                                      <div className="flex flex-col border-l border-neutral-200 dark:border-neutral-700">
                                        <button
                                          type="button"
                                          aria-label={`Increase ${label} margin`}
                                          onClick={() => updateElementStyle({ [key]: Math.min(500, cur + 2) })}
                                          className="px-1 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                        >
                                          <ChevronUp className="h-2.5 w-2.5" />
                                        </button>
                                        <button
                                          type="button"
                                          aria-label={`Decrease ${label} margin`}
                                          onClick={() => updateElementStyle({ [key]: Math.max(0, cur - 2) })}
                                          className="border-t border-neutral-200 px-1 py-0.5 text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
                                        >
                                          <ChevronDown className="h-2.5 w-2.5" />
                                        </button>
                                      </div>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 rounded-lg border border-neutral-200 bg-neutral-100 p-0.5 text-[11px] font-semibold dark:border-neutral-800 dark:bg-neutral-900">
                        <button
                          type="button"
                          onClick={() => setEditOverviewTab('widgets')}
                          className={`rounded-md py-1.5 transition ${editOverviewTab === 'widgets'
                            ? 'bg-[#D8EC36] text-[#171717] shadow-sm dark:bg-[#D8EC36] dark:text-[#171717]'
                            : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400'
                            }`}
                        >
                          Widgets &amp; Blocks
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditOverviewTab('navigator')}
                          className={`rounded-md py-1.5 transition ${editOverviewTab === 'navigator'
                            ? 'bg-[#D8EC36] text-[#171717] shadow-sm dark:bg-[#D8EC36] dark:text-[#171717]'
                            : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400'
                            }`}
                        >
                          Navigator ({draft.sections.length})
                        </button>
                      </div>

                      {editOverviewTab === 'navigator' ? (
                        <div className="space-y-1.5 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2.5 text-xs dark:border-neutral-800 dark:bg-neutral-900/50">
                          <div className="text-[11px] font-semibold text-neutral-700 dark:text-neutral-300">
                            Page Structure (Drag to reorder · Click to edit)
                          </div>
                          {(
                            [
                              ['siteTitle', 'Header / Site Title'],
                              ['headline', 'Hero Headline'],
                              ['tagline', 'Hero Tagline'],
                              ['cta', 'Hero Button'],
                              ['description', 'About / Description'],
                            ] as const
                          ).map(([k, lbl]) => (
                            <button
                              key={k}
                              type="button"
                              onClick={() => setSelectedTarget({ kind: k })}
                              className="flex w-full items-center justify-between rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 text-left text-[11px] font-medium text-neutral-700 hover:border-[#D8EC36] hover:bg-[#D8EC36]/10 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200"
                            >
                              <span>{lbl}</span>
                              <span className="text-[10px] text-neutral-400">Edit</span>
                            </button>
                          ))}
                          {(() => {
                            const moveNavSection = (from: number, to: number) => {
                              if (from === to || from < 0 || to < 0 || from >= draft.sections.length || to >= draft.sections.length) return;
                              const next = [...draft.sections];
                              const [moved] = next.splice(from, 1);
                              if (!moved) return;
                              next.splice(to, 0, moved);
                              const nextStyles = remapTopLevelCardStyles(draft.styles, from, to, draft.sections.length);
                              setDraft({ ...draft, sections: next, ...(nextStyles ? { styles: nextStyles } : {}) });
                            };
                            const renderNavNode = (node: PageSectionNode, path: number[], depth = 0): React.ReactNode => {
                              const topIdx = path[0]!;
                              const isTop = depth === 0;
                              return (
                                <div key={path.join('-')} className="space-y-1">
                                  <div
                                    style={{ marginLeft: `${depth * 12}px` }}
                                    draggable={isTop}
                                    onDragStart={(e) => {
                                      if (!isTop) return;
                                      setNavDragIdx(topIdx);
                                      e.dataTransfer.effectAllowed = 'move';
                                      e.dataTransfer.setData('text/plain', String(topIdx));
                                    }}
                                    onDragOver={(e) => {
                                      if (!isTop) return;
                                      e.preventDefault();
                                      e.dataTransfer.dropEffect = 'move';
                                      if (navDropIdx !== topIdx) setNavDropIdx(topIdx);
                                    }}
                                    onDragLeave={() => {
                                      if (navDropIdx === topIdx) setNavDropIdx(null);
                                    }}
                                    onDrop={(e) => {
                                      if (!isTop) return;
                                      e.preventDefault();
                                      const raw = e.dataTransfer.getData('text/plain');
                                      const from = navDragIdx ?? (raw !== '' ? Number(raw) : NaN);
                                      setNavDragIdx(null);
                                      setNavDropIdx(null);
                                      if (!Number.isNaN(from)) moveNavSection(from, topIdx);
                                    }}
                                    onDragEnd={() => {
                                      setNavDragIdx(null);
                                      setNavDropIdx(null);
                                    }}
                                    className={`flex items-center justify-between gap-1 rounded-md border bg-white px-2 py-1 text-[11px] transition dark:bg-neutral-950 ${isTop ? 'cursor-grab active:cursor-grabbing' : ''
                                      } ${navDropIdx === topIdx && isTop
                                        ? 'border-[#0a7c78] ring-2 ring-[#D8EC36] bg-[#D8EC36]/10'
                                        : 'border-neutral-200 dark:border-neutral-700'
                                      } ${navDragIdx === topIdx && isTop ? 'opacity-50' : ''}`}
                                  >
                                    <div className="flex min-w-0 flex-1 items-center gap-1.5">
                                      {isTop && (
                                        <GripVertical
                                          className="h-3.5 w-3.5 shrink-0 text-neutral-400"
                                          aria-hidden="true"
                                        />
                                      )}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setSelectedTarget({
                                            kind: 'card',
                                            index: topIdx,
                                            ...(path.length > 1 ? { childPath: path.slice(1) } : {}),
                                          })
                                        }
                                        className="truncate text-left font-medium text-neutral-800 hover:text-[#0a7c78] dark:text-neutral-200"
                                      >
                                        {node.kind === 'container' ? '📦 ' : '• '}
                                        {node.title}
                                      </button>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1">
                                      <span className="text-[10px] uppercase text-neutral-400">
                                        {node.kind ?? 'card'}
                                      </span>
                                      {isTop && (
                                        <>
                                          <button
                                            type="button"
                                            title="Move up"
                                            aria-label={`Move ${node.title} up`}
                                            disabled={topIdx === 0}
                                            onClick={() => moveNavSection(topIdx, topIdx - 1)}
                                            className="rounded px-1 text-[10px] text-neutral-500 hover:bg-neutral-100 disabled:opacity-30 dark:hover:bg-neutral-800"
                                          >
                                            ↑
                                          </button>
                                          <button
                                            type="button"
                                            title="Move down"
                                            aria-label={`Move ${node.title} down`}
                                            disabled={topIdx === draft.sections.length - 1}
                                            onClick={() => moveNavSection(topIdx, topIdx + 1)}
                                            className="rounded px-1 text-[10px] text-neutral-500 hover:bg-neutral-100 disabled:opacity-30 dark:hover:bg-neutral-800"
                                          >
                                            ↓
                                          </button>
                                        </>
                                      )}
                                    </div>
                                  </div>
                                  {node.children?.map((ch, ci) => renderNavNode(ch, [...path, ci], depth + 1))}
                                </div>
                              );
                            };
                            return draft.sections.map((sec, i) => renderNavNode(sec, [i]));
                          })()}
                          <button
                            type="button"
                            onClick={() => setSelectedTarget({ kind: 'contact' })}
                            className="flex w-full items-center justify-between rounded-md border border-neutral-200 bg-white px-2.5 py-1.5 text-left text-[11px] font-medium text-neutral-700 hover:border-[#D8EC36] hover:bg-[#D8EC36]/10 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200"
                          >
                            <span>Footer / Contact</span>
                            <span className="text-[10px] text-neutral-400">Edit</span>
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="rounded-lg border border-[#0a7c78]/25 bg-[#0a7c78]/5 px-3 py-2 text-xs text-neutral-700 dark:border-[#D8EC36]/25 dark:bg-[#D8EC36]/5 dark:text-neutral-300">
                            Click any element on the right to edit it, or double-click text to type directly on the page.
                          </div>

                          <div className="grid grid-cols-1 gap-2">
                            <div>
                              <label className="mb-1 block text-xs font-medium text-neutral-700 dark:text-neutral-300">Accent Color</label>
                              <div className="flex items-center gap-2">
                                <input
                                  type="color"
                                  value={draft.accentColor}
                                  onChange={(e) => {
                                    setDraft({ ...draft, accentColor: e.target.value });
                                    setColorPreference(e.target.value);
                                  }}
                                  className="h-9 w-11 cursor-pointer rounded border border-neutral-200 bg-transparent p-0.5 dark:border-neutral-700"
                                />
                                <input
                                  value={draft.accentColor}
                                  onChange={(e) => {
                                    setDraft({ ...draft, accentColor: e.target.value });
                                    setColorPreference(e.target.value);
                                  }}
                                  maxLength={7}
                                  aria-label="Accent color hex"
                                  className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-2 text-sm text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                                />
                              </div>
                            </div>
                          </div>

                          <div>
                            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-300">
                              <Palette className="h-3.5 w-3.5" /> Preferred color style
                            </label>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {COLOR_PRESETS.map((preset) => (
                                <button
                                  key={preset.id}
                                  type="button"
                                  onClick={() => {
                                    setDraft({ ...draft, accentColor: preset.hex });
                                    setColorPreference(preset.hex);
                                  }}
                                  title={preset.label}
                                  className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition ${draft.accentColor.toLowerCase() === preset.hex
                                    ? 'border-neutral-900 bg-neutral-100 font-medium dark:border-white dark:bg-neutral-800'
                                    : 'border-neutral-200 dark:border-neutral-800'
                                    }`}
                                >
                                  <span className="h-3 w-3 rounded-full" style={{ backgroundColor: preset.hex }} />
                                  <span>{preset.label}</span>
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="space-y-1.5 border-t border-neutral-200 pt-3 dark:border-neutral-800">
                            <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300">
                              Hero Image (optional)
                            </label>
                            <input
                              ref={editorFileRef}
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              className="hidden"
                              onChange={(e) => handleMediaUpload(e, 'editor')}
                            />
                            <div className="flex flex-wrap items-center gap-2">
                              <Button type="button" variant="secondary" onClick={() => editorFileRef.current?.click()}>
                                <ImagePlus className="mr-1.5 h-3.5 w-3.5" />
                                {draft.mediaDataUrl ? 'Replace Image' : 'Upload Image'}
                              </Button>
                              {draft.mediaDataUrl && (
                                <>
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src={draft.mediaDataUrl} alt="Current hero" className="h-9 w-14 rounded border border-neutral-200 object-cover dark:border-neutral-700" />
                                  <Button
                                    type="button"
                                    variant="secondary"
                                    onClick={() => {
                                      setDraft({ ...draft, mediaDataUrl: null });
                                      setPendingMediaDataUrl(null);
                                    }}
                                  >
                                    Remove
                                  </Button>
                                </>
                              )}
                            </div>
                            {selectedDomainId && imagesEnabled && (
                              <AiImagePanel
                                domainId={selectedDomainId}
                                slot="hero"
                                saveFirst={saveBeforeDrawing}
                                onError={(m) => notify({ type: 'error', message: m })}
                                onUse={([img]) => {
                                  if (!img) return;
                                  setDraft({ ...draft, mediaDataUrl: img.dataUrl, mediaAlt: img.alt });
                                  setPendingMediaDataUrl(img.dataUrl);
                                }}
                              />
                            )}
                            {selectedDomainId && imagesEnabled && (
                              <button
                                type="button"
                                data-testid="ai-fill-site-images"
                                onClick={handleFillSiteImages}
                                disabled={fillingImages}
                                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-violet-300 bg-white px-3 py-1.5 text-xs font-medium text-violet-800 hover:bg-violet-50 disabled:opacity-60 dark:border-violet-800 dark:bg-transparent dark:text-violet-300"
                              >
                                <Sparkles className="h-3.5 w-3.5" />
                                {fillingImages ? 'Drawing pictures… this can take a minute' : 'Fill every empty picture spot with AI'}
                              </button>
                            )}
                          </div>

                          <SampleBanner draft={draft} onChange={setDraft} onSelect={selectSampleBlock} />

                          <DesignControls draft={draft} onChange={setDraft} />

                          <HeroStyleControls draft={draft} onChange={setDraft} pickImage={compressImageToDataUrl} onError={(m) => notify({ type: 'error', message: m })} />

                          <ChromeControls draft={draft} onChange={setDraft} pickImage={prepareLogoDataUrl} onError={(m) => notify({ type: 'error', message: m })} />

                          <PageEffectsControls
                            draft={draft}
                            onChange={setDraft}
                            pickImage={compressImageToDataUrl}
                            onError={(m) => notify({ type: 'error', message: m })}
                          />

                          {/* WordPress-Style Draggable Blocks & Section Cards */}
                          <div className="space-y-2.5 border-t border-neutral-200 pt-3 dark:border-neutral-800">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                                Page Blocks &amp; Cards ({draft.sections.length}/24)
                              </span>
                              {draft.sections.length < 12 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDraft({
                                      ...draft,
                                      sections: [...draft.sections, { title: 'New Block', body: 'Describe this section.', icon: 'star' }],
                                    })
                                  }
                                  className="inline-flex items-center gap-1 text-xs font-medium text-neutral-800 hover:text-[#171717] hover:underline dark:text-[#D8EC36]"
                                >
                                  <Plus className="h-3.5 w-3.5" /> Add block
                                </button>
                              )}
                            </div>
                            {draft.sections.length < 12 && (
                              <div className="rounded-lg border border-dashed border-neutral-200 bg-neutral-50/80 p-2.5 dark:border-neutral-800 dark:bg-neutral-900/50">
                                <input
                                  value={widgetSearch}
                                  onChange={(e) => setWidgetSearch(e.target.value)}
                                  placeholder="Search Widget..."
                                  className="mb-2 w-full rounded-md border border-neutral-200 bg-white px-2.5 py-1 text-xs text-neutral-900 placeholder:text-neutral-400 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100"
                                />
                                <div className="mb-2 flex items-center justify-between gap-2">
                                  <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                                    Widgets — drag onto the page or click to add:
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const gridEntries = draft.sections.filter((s) => !s.placement || s.placement === 'grid');
                                      const hasGridContent = gridEntries.some((s) => (s.kind ?? 'card') !== 'divider');
                                      const needed = hasGridContent ? 2 : 1;
                                      if (draft.sections.length + needed > 24) {
                                        notify({ type: 'error', message: 'Maximum 24 blocks reached.' });
                                        return;
                                      }
                                      const beforeAfterContact = draft.sections.findIndex((s) => s.placement === 'after_contact');
                                      const insertAt = beforeAfterContact >= 0 ? beforeAfterContact : draft.sections.length;
                                      const toInsert: StarterPageContent['sections'] = [
                                        ...(hasGridContent
                                          ? [{ kind: 'divider' as const, placement: 'grid' as const, title: 'Divider', body: '', icon: 'layers' as const }]
                                          : []),
                                        { kind: 'heading' as const, placement: 'grid' as const, title: 'New Section', body: 'Add your content here.', icon: 'layers' as const },
                                      ];
                                      const nextSections = [...draft.sections];
                                      nextSections.splice(insertAt, 0, ...toInsert);
                                      let groupCount = 1;
                                      let seenInGroup = false;
                                      for (const s of gridEntries) {
                                        if ((s.kind ?? 'card') === 'divider') {
                                          if (seenInGroup) {
                                            groupCount++;
                                            seenInGroup = false;
                                          }
                                        } else {
                                          seenInGroup = true;
                                        }
                                      }
                                      const newPart = hasGridContent ? groupCount : 0;
                                      setDraft({ ...draft, sections: nextSections });
                                      setSelectedTarget(newPart > 0 ? { kind: 'gridSection', part: newPart } : { kind: 'gridSection' });
                                      setInspectorTab('style');
                                    }}
                                    className="shrink-0 rounded-md bg-[#D8EC36] px-2.5 py-1 text-[11px] font-semibold text-[#171717] transition hover:brightness-95"
                                  >
                                    + Add Outer Section
                                  </button>
                                </div>
                                <div className="space-y-3">
                                  {WIDGET_GROUPS.map((group) => {
                                    const items = ELEMENTOR_WIDGETS.filter(
                                      (w) =>
                                        group.kinds.includes(w.kind) &&
                                        (!widgetSearch.trim() || w.label.toLowerCase().includes(widgetSearch.trim().toLowerCase())),
                                    );
                                    if (items.length === 0) return null;
                                    return (
                                      <div key={group.label}>
                                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">{group.label}</div>
                                        <div className="grid grid-cols-3 gap-1.5">
                                  {items.map((widget) => (
                                    <button
                                      key={widget.kind}
                                      type="button"
                                      draggable
                                      onDragStart={(e) => {
                                        e.dataTransfer.setData('text/plain', `widget:${widget.kind}`);
                                        e.dataTransfer.effectAllowed = 'copyMove';
                                        setDragBlockPreset({
                                          kind: widget.kind,
                                          title: widget.title,
                                          body: widget.body,
                                          icon: widget.icon,
                                          ...(widget.sample ? { sample: true } : {}),
                                        });
                                      }}
                                      onDragEnd={() => {
                                        setDragBlockPreset(null);
                                        setDragOverSectionIdx(null);
                                      }}
                                      onClick={() =>
                                        setDraft({
                                          ...draft,
                                          sections: [
                                            ...draft.sections,
                                            { kind: widget.kind, title: widget.title, body: widget.body, icon: widget.icon, ...(widget.sample ? { sample: true } : {}) },
                                          ],
                                        })
                                      }
                                      className="flex cursor-grab flex-col items-center justify-center gap-1 rounded-lg border border-neutral-200 bg-white px-2 py-2.5 text-center text-[11px] font-medium text-neutral-700 transition hover:border-[#D8EC36] hover:bg-[#D8EC36]/15 active:cursor-grabbing dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200"
                                    >
                                      <SectionIconGlyph name={widget.icon} />
                                      <span>{widget.label}</span>
                                    </button>
                                  ))}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                            {draft.sections.map((sec, idx) => (
                              <div
                                key={idx}
                                draggable
                                onDragStart={(e) => {
                                  e.dataTransfer.setData('text/plain', `section:${idx}`);
                                  e.dataTransfer.effectAllowed = 'copyMove';
                                  setDragSectionIdx(idx);
                                }}
                                onDragOver={(e) => {
                                  e.preventDefault();
                                  if (dragOverSectionIdx !== idx) setDragOverSectionIdx(idx);
                                }}
                                onDrop={(e) => {
                                  e.preventDefault();
                                  if (dragBlockPreset && draft.sections.length < 24) {
                                    const next = [...draft.sections];
                                    next.splice(idx, 0, { ...dragBlockPreset });
                                    setDraft({ ...draft, sections: next });
                                  } else if (dragSectionIdx !== null && dragSectionIdx !== idx) {
                                    const next = [...draft.sections];
                                    const [moved] = next.splice(dragSectionIdx, 1);
                                    if (moved) next.splice(idx, 0, moved);
                                    setDraft({ ...draft, sections: next });
                                  }
                                  setDragSectionIdx(null);
                                  setDragOverSectionIdx(null);
                                  setDragBlockPreset(null);
                                }}
                                onDragEnd={() => {
                                  setDragSectionIdx(null);
                                  setDragOverSectionIdx(null);
                                  setDragBlockPreset(null);
                                }}
                                className={`space-y-1.5 rounded-lg border p-2.5 transition ${dragOverSectionIdx === idx && (dragSectionIdx !== idx || Boolean(dragBlockPreset))
                                  ? 'border-[#D8EC36] bg-[#D8EC36]/10'
                                  : 'border-neutral-200 dark:border-neutral-800'
                                  }`}
                              >
                                <div className="flex items-center gap-2">
                                  <span
                                    title="Drag to reorder card"
                                    className="cursor-grab text-neutral-400 hover:text-neutral-600 active:cursor-grabbing dark:hover:text-neutral-200"
                                  >
                                    <GripVertical className="h-4 w-4" />
                                  </span>
                                  <input
                                    value={sec.title}
                                    onChange={(e) => {
                                      const next = [...draft.sections];
                                      next[idx] = { ...sec, title: e.target.value };
                                      setDraft({ ...draft, sections: next });
                                    }}
                                    placeholder="Card title"
                                    maxLength={60}
                                    className="flex-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-sm text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                                  />
                                  <SectionIconPicker
                                    value={sec.icon}
                                    onChange={(ic) => {
                                      const next = [...draft.sections];
                                      next[idx] = { ...sec, icon: ic };
                                      setDraft({ ...draft, sections: next });
                                    }}
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const res = duplicateSectionWithStyles(draft.sections, draft.styles, [idx]);
                                      if (!res) {
                                        notify({ type: 'error', message: 'Maximum 24 blocks reached.' });
                                        return;
                                      }
                                      setDraft({ ...draft, sections: res.sections, ...(res.styles ? { styles: res.styles } : {}) });
                                    }}
                                    className="text-neutral-400 hover:text-[#0a7c78] dark:hover:text-[#D8EC36]"
                                    aria-label="Duplicate section"
                                    title="Duplicate block"
                                  >
                                    <Copy className="h-4 w-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const next = draft.sections.filter((_, i) => i !== idx);
                                      setDraft({ ...draft, sections: next });
                                    }}
                                    className="text-neutral-400 hover:text-red-500"
                                    aria-label="Remove section"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </div>
                                <BlockExtras
                                  canMenu
                                  sec={sec}
                                  hasDesign={Boolean(draft.design)}
                                  onPatch={(patch) =>
                                    setDraft(
                                      withMenuSync(
                                        { ...draft, sections: updateSectionAtPath(draft.sections, [idx], (cur) => ({ ...cur, ...patch })) },
                                        [idx],
                                        patch,
                                      ),
                                    )
                                  }
                                />
                                {(sec.kind === 'pricing_card' || sec.kind === 'booking_band') && (
                                  <div className="grid grid-cols-2 gap-2">
                                    {sec.kind === 'pricing_card' && (
<input
                                      value={sec.priceLabel ?? ''}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setDraft({
                                          ...draft,
                                          sections: updateSectionAtPath(draft.sections, [idx], (cur) => ({
                                            ...cur,
                                            priceLabel: val,
                                          })),
                                        });
                                      }}
                                      placeholder="Price (e.g. $49/mo)"
                                      maxLength={30}
                                      className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                                    />
)}
                                    <input
                                      value={sec.ctaLabel ?? ''}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setDraft({
                                          ...draft,
                                          sections: updateSectionAtPath(draft.sections, [idx], (cur) => ({
                                            ...cur,
                                            ctaLabel: val,
                                          })),
                                        });
                                      }}
                                      placeholder="Button text (e.g. Get Started)"
                                      maxLength={30}
                                      className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                                    />
                                    <input
                                      value={sec.linkUrl ?? ''}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        setDraft({
                                          ...draft,
                                          sections: updateSectionAtPath(draft.sections, [idx], (cur) => ({
                                            ...cur,
                                            linkUrl: val || null,
                                          })),
                                        });
                                      }}
                                      placeholder="Button Link (#contact or https://...)"
                                      maxLength={500}
                                      className="col-span-2 w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                                    />
                                  </div>
                                )}
                                {sec.kind === 'button' && (
                                  <input
                                    value={sec.linkUrl ?? ''}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setDraft({
                                        ...draft,
                                        sections: updateSectionAtPath(draft.sections, [idx], (cur) => ({
                                          ...cur,
                                          linkUrl: val || null,
                                        })),
                                      });
                                    }}
                                    placeholder="Button Link (#contact or https://...)"
                                    maxLength={500}
                                    className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                                  />
                                )}
                                {sec.kind === 'social_links' && (
                                  <div className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2.5 dark:border-neutral-800 dark:bg-neutral-900/40">
                                    <div className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">
                                      Social Profiles (leave blank to hide an icon)
                                    </div>
                                    {(
                                      SOCIAL_ROWS
                                    ).map(([plat, label, ph]) => {
                                      const lines = sec.body.split(/\r?\n/).filter(Boolean);
                                      const curLine = lines.find((l) => l.toLowerCase().startsWith(`${plat}|`));
                                      const curVal = curLine ? curLine.slice(plat.length + 1) : '';
                                      return (
                                        <div key={plat} className="space-y-1">
                                        <div className="flex items-center gap-2">
                                          <span className="w-20 shrink-0 text-[11px] font-medium text-neutral-700 dark:text-neutral-300">
                                            {label}
                                          </span>
                                          <input
                                            value={curVal}
                                            placeholder={ph}
                                            onChange={(e) => {
                                              const val = e.target.value.trim();
                                              const nextLines = lines.filter((l) => !l.toLowerCase().startsWith(`${plat}|`));
                                              if (val) nextLines.push(`${plat}|${val}`);
                                              setDraft({
                                                ...draft,
                                                sections: updateSectionAtPath(draft.sections, [idx], (cur) => ({
                                                  ...cur,
                                                  body: nextLines.join('\n').slice(0, 400),
                                                })),
                                              });
                                            }}
                                            className="w-full rounded-md border border-neutral-200 bg-white px-2 py-1 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                                          />
                                        </div>
                                        {curVal.trim() && parseSocialLinks(`${plat}|${curVal.trim()}`).length === 0 && (
                                          <p className="ml-[88px] text-[11px] text-red-600">This does not look like a web address, so no icon is shown. Use a full address such as {ph}.</p>
                                        )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                                {sec.kind !== 'button' && sec.kind !== 'divider' && sec.kind !== 'spacer' && sec.kind !== 'social_links' && !isLineBlockKind(sec.kind) && (
                                  <textarea
                                    value={sec.body}
                                    onChange={(e) => {
                                      const next = [...draft.sections];
                                      next[idx] = { ...sec, body: e.target.value };
                                      setDraft({ ...draft, sections: next });
                                    }}
                                    rows={2}
                                    maxLength={400}
                                    placeholder="Card text"
                                    className="w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                                  />
                                )}
                              </div>
                            ))}
                          </div>
                        </>
                      )}
                    </>
                  )}

                  <div className="flex flex-wrap gap-2 pt-2">
                    <Button type="button" onClick={handleSaveDraft} disabled={saving || Boolean(page?.suspended)} className="flex-1">
                      {saving ? 'Saving...' : 'Save Draft'}
                    </Button>
                    {page?.status === 'PUBLISHED' && page.hasUnpublishedChanges && (
                      <Button type="button" variant="secondary" onClick={handleDiscard} disabled={saving}>
                        <RotateCcw className="mr-1 h-3.5 w-3.5" /> Discard
                      </Button>
                    )}
                  </div>
                </div>
              )
            )}
          </div>

          {/* Drag to resize the two panels (double-click resets) */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize panels"
            title="Drag to resize"
            onPointerDown={startSplitDrag}
            onDoubleClick={() => {
              setSplitFrac(0.3);
              window.localStorage.removeItem('zoiko.builder.split.v1');
            }}
            className="group hidden cursor-col-resize touch-none items-center justify-center lg:flex"
          >
            <span className="h-16 w-1 rounded-full bg-neutral-300 transition group-hover:bg-neutral-500 group-active:bg-neutral-700 dark:bg-neutral-600" />
          </div>

          {/* Right Pane: Instant Live Preview + Publish Controls */}
          <div className="relative flex flex-col rounded-2xl bg-[#eceee7] p-3 shadow-[0_1px_2px_rgba(20,26,16,0.04),0_8px_30px_rgba(20,26,16,0.06)] dark:bg-[#141414] lg:h-full lg:overflow-hidden">
            {/* Top row, like Airo: the Website tab on the left, Publish and the profile on the right. */}
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#d8ec36] px-4 py-2 text-xs font-semibold text-[#171717]">
                <Monitor className="h-4 w-4" /> Website
              </span>
              <div className="flex items-center gap-2">
                {draft && (
                  <div className="relative" ref={shareRef}>
                    <button
                      type="button"
                      aria-label="Share a preview link"
                      title="Share preview"
                      aria-expanded={shareOpen}
                      onClick={async () => {
                        if (shareOpen) {
                          setShareOpen(false);
                          return;
                        }
                        setShareOpen(true);
                        setShareError(null);
                        setShareCopied(false);
                        setShare(null);
                        setShareBusy(true);
                        try {
                          // The link shows the saved draft, so save unsaved edits first.
                          if (selectedDomainId && page && previewMode !== 'published' && JSON.stringify(draft) !== JSON.stringify(page.draft)) {
                            const saved = await saveStarterPageDraft(selectedDomainId, draft);
                            setPage(saved.page);
                            setPreviewHtml(saved.previewHtml);
                          }
                          if (!selectedDomainId) throw new Error('Save your website first, then share it');
                          setShare(await createStarterShare(selectedDomainId));
                        } catch (err) {
                          if (isDraftChangedError(err)) setChangedElsewhere(true);
                          setShareError(err instanceof Error ? err.message : 'Could not make a preview link');
                        } finally {
                          setShareBusy(false);
                        }
                      }}
                      className="flex size-9 items-center justify-center rounded-full bg-white text-neutral-700 shadow-sm hover:bg-neutral-50"
                    >
                      <Share2 className="h-4 w-4" />
                    </button>
                    {shareOpen && (
                      <div className="absolute right-0 top-11 z-30 w-[320px] rounded-2xl border border-neutral-200 bg-white p-4 text-left shadow-[0_12px_40px_rgba(20,26,16,0.18)] dark:border-neutral-700 dark:bg-neutral-900">
                        <p className="text-[14px] font-bold text-neutral-900 dark:text-white">Preview</p>
                        <p className="mt-0.5 text-[12px] text-neutral-600 dark:text-neutral-400">Includes your latest changes.</p>
                        {shareBusy && <p className="mt-4 text-[12px] text-neutral-500">Making your link...</p>}
                        {shareError && <p className="mt-4 text-[12px] text-red-600">{shareError}</p>}
                        {share && (
                          <>
                            <div className="mt-3 flex items-center gap-1 rounded-lg border border-neutral-300 px-2 py-1.5 dark:border-neutral-600">
                              <input
                                readOnly
                                value={share.url}
                                onFocus={(e) => e.currentTarget.select()}
                                aria-label="Preview link"
                                className="min-w-0 flex-1 bg-transparent text-[12px] text-neutral-700 outline-none dark:text-neutral-200"
                              />
                              <button
                                type="button"
                                aria-label="Copy link"
                                title={shareCopied ? 'Copied' : 'Copy link'}
                                onClick={() => {
                                  void navigator.clipboard?.writeText(share.url).then(() => {
                                    setShareCopied(true);
                                    window.setTimeout(() => setShareCopied(false), 2000);
                                  });
                                }}
                                className="flex size-7 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                              >
                                {shareCopied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
                              </button>
                              <a
                                href={share.url}
                                target="_blank"
                                rel="noreferrer"
                                aria-label="Open link in a new tab"
                                title="Open in a new tab"
                                className="flex size-7 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                              >
                                <ExternalLink className="h-4 w-4" />
                              </a>
                            </div>
                            <p className="mt-1.5 text-[11px] text-neutral-500">Anyone with the link can access · Link expires in {share.days} days</p>
                            <div className="mt-3 flex flex-col items-center rounded-xl border border-neutral-200 p-3 dark:border-neutral-700">
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img src={share.qr} alt="QR code for the preview link" width={150} height={150} className="size-[150px]" />
                              <p className="mt-1 text-[11px] text-neutral-500">Scan to view on a mobile device</p>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {draft && (
                  <Button type="button" variant="secondary" className="!rounded-full !px-4 !py-2 !text-xs" onClick={handleSaveDraft} disabled={saving || Boolean(page?.suspended)}>
                    {saving ? 'Saving...' : 'Save Draft'}
                  </Button>
                )}
                {draft && (
                  <Button
                    type="button"
                    className="!rounded-full !px-4 !py-2 !text-xs"
                    onClick={tryPublish}
                    disabled={publishing || Boolean(page?.suspended)}
                  >
                    {publishing ? 'Publishing...' : page?.status === 'PUBLISHED' ? 'Publish Updates' : 'Publish Live'}
                  </Button>
                )}
                {portalUser && (
                  <Link
                    href="/account"
                    aria-label="Account"
                    title={portalUser.displayName || portalUser.email}
                    className="flex size-9 items-center justify-center rounded-full bg-[#d8ec36] text-xs font-extrabold text-[#171717]"
                  >
                    {(((portalUser.displayName?.trim() || portalUser.email).split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('')) || 'Z').toUpperCase()}
                  </Link>
                )}
              </div>
            </div>
            {/* The other editing tools float at the bottom middle of the preview. */}
            <div className="absolute bottom-5 left-1/2 z-20 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 flex-nowrap items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-white/95 p-1 shadow-[0_8px_30px_rgba(20,26,16,0.18)] backdrop-blur dark:bg-neutral-900/95">
              <div className="flex flex-wrap items-center gap-1.5 lg:shrink-0 lg:flex-nowrap">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setEditBarOn((v) => !v)}
                    aria-pressed={editBarOn}
                    title={editBarOn ? 'Edit is on: select an element to edit it here' : 'Turn on Edit to change an element right on the page'}
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${editBarOn ? 'bg-[#d8ec36] text-[#171717]' : 'bg-white text-neutral-700 shadow-sm hover:bg-neutral-50 dark:bg-neutral-800 dark:text-neutral-200'}`}
                  >
                    <Sparkles className="h-3.5 w-3.5" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={undoStack.length === 0}
                    title="Undo (Ctrl+Z)"
                    aria-label="Undo"
                    className="inline-flex items-center rounded-full border border-transparent bg-white p-1.5 shadow-sm dark:bg-neutral-800 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
                  >
                    <Undo2 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleRedo}
                    disabled={redoStack.length === 0}
                    title="Redo (Ctrl+Y)"
                    aria-label="Redo"
                    className="inline-flex items-center rounded-full border border-transparent bg-white p-1.5 shadow-sm dark:bg-neutral-800 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
                  >
                    <Redo2 className="h-4 w-4" />
                  </button>
                </div>
                {/* Projects are chosen from the Projects screen, so no domain switcher here. */}
                <button
                  type="button"
                  onClick={async () => {
                    // The preview opens on its own page and is drawn by the server from the saved draft, so save unsaved edits first.
                    // The tab is opened straight away so the browser does not block it.
                    const tab = window.open('about:blank', '_blank');
                    if (selectedDomainId && draft && page && previewMode !== 'published' && JSON.stringify(draft) !== JSON.stringify(page.draft)) {
                      try {
                        const saved = await saveStarterPageDraft(selectedDomainId, draft);
                        setPage(saved.page);
                        setPreviewHtml(saved.previewHtml);
                      } catch (err) {
                        tab?.close();
                        if (isDraftChangedError(err)) setChangedElsewhere(true);
                        else notify({ type: 'error', message: err instanceof Error ? err.message : 'Could not refresh the preview' });
                        return;
                      }
                    }
                    const url = `/website-preview?domainId=${encodeURIComponent(selectedDomainId ?? '')}${previewMode === 'published' ? '&view=published' : ''}`;
                    if (tab) tab.location.href = url;
                    else window.location.href = url;
                  }}
                  title="Full Preview"
                  aria-label="Full Preview"
                  className="inline-flex items-center rounded-full border border-transparent bg-white p-1.5 shadow-sm dark:bg-neutral-800 text-xs font-medium text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
                >
                  <Maximize2 className="h-4 w-4" />
                </button>
                <div className="flex items-center gap-0.5 rounded-full bg-white p-0.5 shadow-sm dark:bg-neutral-900">
                  <button
                    type="button"
                    onClick={() => { setDevice('desktop'); setTablet(false); }}
                    aria-label="Desktop view"
                    title="Desktop"
                    aria-pressed={device === 'desktop' && !tablet}
                    className={`inline-flex items-center rounded-full p-1.5 ${device === 'desktop' && !tablet
                      ? 'bg-[#d8ec36] text-[#171717] shadow-sm'
                      : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400'
                      }`}
                  >
                    <Monitor className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => { setDevice('desktop'); setTablet(true); }}
                    aria-label="Tablet view"
                    title="Tablet"
                    aria-pressed={device === 'desktop' && tablet}
                    className={`inline-flex items-center rounded-full p-1.5 ${device === 'desktop' && tablet
                      ? 'bg-[#d8ec36] text-[#171717] shadow-sm'
                      : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400'
                      }`}
                  >
                    <Tablet className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => { setDevice('mobile'); setTablet(false); }}
                    aria-label="Mobile view"
                    title="Mobile"
                    aria-pressed={device === 'mobile'}
                    className={`inline-flex items-center rounded-full p-1.5 ${device === 'mobile'
                      ? 'bg-[#d8ec36] text-[#171717] shadow-sm'
                      : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400'
                      }`}
                  >
                    <Smartphone className="h-4 w-4" />
                  </button>
                </div>

                {publishedHtml && (
                  <div className="flex items-center gap-1 rounded-full bg-white p-0.5 shadow-sm dark:bg-neutral-900">
                    <button
                      type="button"
                      onClick={() => setPreviewMode('draft')}
                      className={`rounded-full px-2.5 py-1 text-xs font-medium ${previewMode === 'draft'
                        ? 'bg-white text-neutral-900 shadow-sm dark:bg-neutral-800 dark:text-white'
                        : 'text-neutral-600 dark:text-neutral-400'
                        }`}
                    >
                      Draft
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewMode('published')}
                      className={`rounded-full px-2.5 py-1 text-xs font-medium ${previewMode === 'published'
                        ? 'bg-[#0a7c78] text-white shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400'
                        }`}
                    >
                      View Published
                    </button>
                  </div>
                )}
              </div>

              {draft && (
                <div className="flex flex-wrap items-center gap-1.5 lg:shrink-0 lg:flex-nowrap">
                  {page?.hasPreviousVersion && (
                    <Button
                      type="button"
                      variant="secondary"
                      className="!rounded-full !px-3 !py-1.5 !text-xs"
                      onClick={() => setConfirmRestore(true)}
                      disabled={publishing || Boolean(page?.suspended)}
                    >
                      Restore previous version
                    </Button>
                  )}
                  {page?.status === 'PUBLISHED' && (
                    <Button type="button" variant="secondary" className="!rounded-full !px-3 !py-1.5 !text-xs" onClick={handleUnpublish} disabled={publishing}>
                      Unpublish
                    </Button>
                  )}
                </div>
              )}
            </div>

            {confirmPublish && (
              <div className="mb-3 rounded-lg border border-[#0a7c78]/30 bg-[#0a7c78]/5 p-3 text-xs dark:border-[#D8EC36]/30 dark:bg-[#D8EC36]/5">
                {page?.domainId ? (
                  <p className="font-medium text-neutral-900 dark:text-neutral-100">
                    Publish your starter homepage live on {selectedDomain?.nameULabel}?
                  </p>
                ) : (
                  <div>
                    <p className="font-medium text-neutral-900 dark:text-neutral-100">Which domain should this website go on?</p>
                    <p className="mt-1 text-neutral-600 dark:text-neutral-400">
                      Only active domains of yours that do not already have a website can be chosen. The domain is checked again when you publish.
                    </p>
                    <div className="mt-2 space-y-1.5">
                      {domains.length === 0 && <p className="text-neutral-500">You do not have a domain yet.</p>}
                      {domains.map((d) => {
                        const inUse = usedDomainIds.has(d.domainId);
                        const active = d.lifecycleState === 'ACTIVE';
                        const blocked = inUse || !active;
                        return (
                          <label
                            key={d.domainId}
                            className={`flex items-center gap-2 rounded-md border px-2.5 py-2 ${blocked ? 'cursor-not-allowed border-neutral-200 opacity-60 dark:border-neutral-700' : 'cursor-pointer border-neutral-300 hover:border-[#0a7c78] dark:border-neutral-600'}`}
                          >
                            <input
                              type="radio"
                              name="publish-domain"
                              disabled={blocked}
                              checked={publishDomainId === d.domainId}
                              onChange={() => setPublishDomainId(d.domainId)}
                            />
                            <span className="flex-1 font-medium text-neutral-900 dark:text-neutral-100">{d.nameULabel}</span>
                            <span className="text-[11px] text-neutral-500">
                              {inUse ? 'Already has a website' : active ? 'Ready' : `Not active (${d.lifecycleState.toLowerCase()})`}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
                {expiryNotice && <p className="mt-1 text-neutral-600 dark:text-neutral-400">{expiryNotice}</p>}
                {!page?.rulesAccepted && (
                  <div className="mt-2.5 rounded-md border border-neutral-200 bg-white p-2.5 dark:border-neutral-700 dark:bg-neutral-900">
                    <p className="font-medium text-neutral-900 dark:text-neutral-100">Website rules</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-neutral-600 dark:text-neutral-400">
                      {STARTER_RULES_SUMMARY.map((rule) => (
                        <li key={rule}>{rule}</li>
                      ))}
                    </ul>
                    <label className="mt-2 flex cursor-pointer items-start gap-2 text-neutral-900 dark:text-neutral-100">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={rulesTicked}
                        onChange={(e) => setRulesTicked(e.target.checked)}
                      />
                      <span>
                        I accept these rules and the{' '}
                        <Link href="/terms" target="_blank" className="underline">
                          Terms
                        </Link>
                        .
                      </span>
                    </label>
                  </div>
                )}
                <div className="mt-2.5 flex gap-2">
                  <Button type="button" onClick={() => handlePublish(false)} disabled={publishing || (!page?.rulesAccepted && !rulesTicked) || (Boolean(page) && !page?.domainId && !publishDomainId)}>
                    {publishing ? 'Publishing...' : 'Confirm & Publish'}
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => setConfirmPublish(false)}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}

            {confirmRestore && (
              <div className="mb-3 rounded-lg border border-[#0a7c78]/30 bg-[#0a7c78]/5 p-3 text-xs dark:border-[#D8EC36]/30 dark:bg-[#D8EC36]/5">
                <p className="font-medium text-neutral-900 dark:text-neutral-100">
                  Go back to the version that was live before?
                  {page?.previousPublishedAt ? ` (published on ${new Date(page.previousPublishedAt).toLocaleDateString()})` : ''}
                </p>
                <p className="mt-1 text-neutral-600 dark:text-neutral-400">
                  It goes live straight away. The version live now is kept, so you can switch back. Your draft is not changed.
                </p>
                <div className="mt-2.5 flex gap-2">
                  <Button type="button" onClick={handleRestorePrevious} disabled={publishing}>
                    {publishing ? 'Restoring...' : 'Restore previous version'}
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => setConfirmRestore(false)}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}

            {replaceConflictPrompt && (
              <div className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                <p className="font-medium">{replaceConflictPrompt}</p>
                <div className="mt-2 flex gap-2">
                  <Button type="button" onClick={() => handlePublish(true)} disabled={publishing}>
                    Replace Existing Website Records & Publish
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => setReplaceConflictPrompt(null)}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}

            {(previewMode === 'published' && publishedHtml ? publishedHtml : previewHtml) && (
              <StarterPagePreview
                html={(previewMode === 'published' && publishedHtml ? publishedHtml : previewHtml)!}
                device={device}
                frameWidth={device === 'desktop' && tablet ? 768 : undefined}
                outerEdit={editBarOn}
                draft={pagePreview ?? (previewMode === 'draft' ? draft : null)}
                domainName={selectedDomain?.nameULabel}
                onNavigatePage={(path) => {
                  if (draft?.pages?.some((p) => p.path === path)) {
                    setPreviewPagePath(path);
                    setLeftTab('pages');
                  }
                }}
                selectedTarget={pagePreview && !isSharedChromeTarget(selectedTarget) ? null : selectedTarget}
                onSelectTarget={(target, measured) => {
                  // The header and footer are shared by every page, so they stay editable while a separate page is shown.
                  if (pagePreview && !isSharedChromeTarget(target)) return;
                  setSelectedTarget(target);
                  setMeasuredSize(measured ?? null);
                  setLeftTab('edit');
                  if (
                    target.kind === 'headerSection' ||
                    target.kind === 'footerSection'
                  ) {
                    setInspectorTab('content');
                  } else if (
                    target.kind === 'heroSection' ||
                    target.kind === 'descriptionSection' ||
                    target.kind === 'gridSection' ||
                    target.kind === 'contactSection'
                  ) {
                    setInspectorTab('style');
                  }
                }}
                onResizeImage={(key, widthPx, heightPx) => {
                  if (!draft) return;
                  const prev = draft.styles?.[key] ?? {};
                  setDraft({
                    ...draft,
                    styles: {
                      ...(draft.styles ?? {}),
                      [key]: { ...prev, imageWidthPx: widthPx, imageHeightPx: heightPx, imageFit: prev.imageFit ?? 'cover' },
                    },
                  });
                }}
                onDropWidget={(insertIndex, placement) => {
                  if (!draft || !dragBlockPreset || draft.sections.length >= 24) return;
                  const next = [...draft.sections];
                  const idx = typeof insertIndex === 'number' ? insertIndex : next.length;
                  next.splice(idx, 0, { ...dragBlockPreset, ...(placement ? { placement } : {}) });
                  setDraft({ ...draft, sections: next });
                  setSelectedTarget({ kind: 'card', index: idx });
                  setLeftTab('edit');
                  setDragBlockPreset(null);
                  setDragOverSectionIdx(null);
                }}
                onReorderSections={(from, to, placement) => {
                  if (!draft || from < 0 || to < 0 || from >= draft.sections.length || to >= draft.sections.length) return;
                  if (from === to && !placement) return;
                  const next = [...draft.sections];
                  const [moved] = next.splice(from, 1);
                  if (!moved) return;
                  next.splice(to, 0, placement ? { ...moved, placement } : moved);
                  const nextStyles = remapTopLevelCardStyles(draft.styles, from, to, draft.sections.length);
                  setDraft({ ...draft, sections: next, ...(nextStyles ? { styles: nextStyles } : {}) });
                  setSelectedTarget({ kind: 'card', index: to });
                }}
                onDropIntoContainer={(parentPath) => {
                  if (!draft || !dragBlockPreset) return;
                  const parent = getSectionAtPath(draft.sections, parentPath);
                  if (!parent || (parent.children?.length ?? 0) >= 12) return;
                  if (!fitsNesting(parentPath, dragBlockPreset as PageSectionNode)) {
                    notify({ type: 'error', message: NEST_MESSAGE });
                    return;
                  }
                  const newIdx = parent.children?.length ?? 0;
                  const nextSections = appendChildAtPath(draft.sections, parentPath, { ...dragBlockPreset });
                  setDraft({ ...draft, sections: nextSections });
                  const nextPath = [...parentPath, newIdx];
                  setSelectedTarget({
                    kind: 'card',
                    index: nextPath[0]!,
                    childPath: nextPath.slice(1),
                  });
                  setLeftTab('edit');
                  setDragBlockPreset(null);
                  setDragOverSectionIdx(null);
                }}
                onMoveSectionIntoContainer={(fromIdx, parentPath) => {
                  if (!draft || fromIdx < 0 || fromIdx >= draft.sections.length || fromIdx === parentPath[0]) return;
                  const moved = draft.sections[fromIdx];
                  if (!moved) return;
                  const remaining = draft.sections.filter((_, i) => i !== fromIdx);
                  const adjParentPath = [
                    fromIdx < parentPath[0]! ? parentPath[0]! - 1 : parentPath[0]!,
                    ...parentPath.slice(1),
                  ];
                  const parent = getSectionAtPath(remaining, adjParentPath);
                  if (!parent || (parent.children?.length ?? 0) >= 12) return;
                  if (!fitsNesting(adjParentPath, moved)) {
                    notify({ type: 'error', message: NEST_MESSAGE });
                    return;
                  }
                  const newIdx = parent.children?.length ?? 0;
                  const nextSections = appendChildAtPath(remaining, adjParentPath, moved);
                  setDraft({ ...draft, sections: nextSections });
                  const nextPath = [...adjParentPath, newIdx];
                  setSelectedTarget({
                    kind: 'card',
                    index: nextPath[0]!,
                    childPath: nextPath.slice(1),
                  });
                  setLeftTab('edit');
                }}
                onDuplicateSection={(path) => {
                  if (!draft) return;
                  const res = duplicateSectionWithStyles(draft.sections, draft.styles, path);
                  if (!res) {
                    notify({ type: 'error', message: 'Maximum 24 blocks reached in this section.' });
                    return;
                  }
                  setDraft({ ...draft, sections: res.sections, ...(res.styles ? { styles: res.styles } : {}) });
                  setSelectedTarget({
                    kind: 'card',
                    index: res.newPath[0]!,
                    ...(res.newPath.length > 1 ? { childPath: res.newPath.slice(1) } : {}),
                  });
                  setLeftTab('edit');
                }}
                onDeleteSection={(path) => {
                  if (!draft) return;
                  setDraft({ ...draft, sections: deleteSectionAtPath(draft.sections, path) });
                  setSelectedTarget(null);
                }}
                onHideElement={(kind, hidden) => {
                  if (!draft) return;
                  if (previewedPage) {
                    patchPreviewedPage((p) => ({ ...p, styles: { ...(p.styles ?? {}), [kind]: { ...(p.styles?.[kind] ?? {}), hidden: hidden ? true : undefined } } }));
                    return;
                  }
                  const cur = draft.styles?.[kind] ?? {};
                  const next = { ...cur, hidden: hidden ? true : undefined };
                  setDraft({ ...draft, styles: { ...(draft.styles ?? {}), [kind]: next } });
                  if (hidden) setSelectedTarget(null);
                }}
                onDeleteOuterSection={(target, sectionIndices) => {
                  if (!draft) return;
                  if (previewedPage && target.kind !== 'headerSection' && target.kind !== 'footerSection') {
                    if (target.kind === 'gridSection' && sectionIndices && sectionIndices.length > 0) {
                      const idxSet = new Set(sectionIndices);
                      const lo = Math.min(...sectionIndices);
                      const hi = Math.max(...sectionIndices);
                      patchPreviewedPage((p) => {
                        if (lo > 0 && p.sections[lo - 1]?.kind === 'divider') idxSet.add(lo - 1);
                        else if (hi + 1 < p.sections.length && p.sections[hi + 1]?.kind === 'divider') idxSet.add(hi + 1);
                        return { ...p, sections: p.sections.filter((_, i) => !idxSet.has(i)) };
                      });
                      return;
                    }
                    const k = target.kind;
                    patchPreviewedPage((p) => ({
                      ...p,
                      ...(k === 'descriptionSection' ? { description: '' } : {}),
                      ...(k === 'contactSection' ? { contactForm: false } : {}),
                      styles: { ...(p.styles ?? {}), [k]: { ...(p.styles?.[k] ?? {}), hidden: true } },
                    }));
                    return;
                  }
                  if (target.kind === 'gridSection' && sectionIndices && sectionIndices.length > 0) {
                    const idxSet = new Set(sectionIndices);
                    // Also remove a preceding or trailing divider that solely separated this outer section
                    const minIdx = Math.min(...sectionIndices);
                    const maxIdx = Math.max(...sectionIndices);
                    if (minIdx > 0 && draft.sections[minIdx - 1]?.kind === 'divider') {
                      idxSet.add(minIdx - 1);
                    } else if (maxIdx + 1 < draft.sections.length && draft.sections[maxIdx + 1]?.kind === 'divider') {
                      idxSet.add(maxIdx + 1);
                    }
                    const nextStyles = { ...(draft.styles ?? {}) };
                    const styleKey = target.part ? `gridSection-${target.part}` : 'gridSection';
                    delete nextStyles[styleKey];
                    setDraft({
                      ...draft,
                      sections: draft.sections.filter((_, i) => !idxSet.has(i)),
                      styles: nextStyles,
                    });
                    setSelectedTarget(null);
                    return;
                  }
                  const key = target.kind;
                  const nextStyles = {
                    ...(draft.styles ?? {}),
                    [key]: { ...(draft.styles?.[key] ?? {}), hidden: true },
                  };
                  if (target.kind === 'descriptionSection') {
                    setDraft({ ...draft, description: '', styles: nextStyles });
                  } else if (target.kind === 'contactSection') {
                    setDraft({ ...draft, contactEmail: null, contactForm: false, styles: nextStyles });
                  } else {
                    setDraft({ ...draft, styles: nextStyles });
                  }
                  setSelectedTarget(null);
                }}
                onInlineEdit={({ field, path, prop, value }) => {
                  if (!draft) return;
                  if (previewedPage) {
                    if (field === 'headline' || field === 'tagline' || field === 'description') {
                      const lim = { headline: 120, tagline: 200, description: 1000 }[field];
                      if (field === 'headline' && !value.trim()) return;
                      patchPreviewedPage((p) => ({ ...p, [field]: clipColoredText(value, lim) }));
                    } else if (path && prop) {
                      patchPreviewedPage((p) => ({
                        ...p,
                        sections: updateSectionAtPath(p.sections, path, (cur) => ({ ...cur, [prop]: clipColoredText(value, prop === 'title' ? 60 : 400) })),
                      }));
                    }
                    return;
                  }
                  if (field) {
                    const lim = { siteTitle: 80, headline: 120, tagline: 200, description: 1000, ctaLabel: 40 }[field];
                    setDraft({ ...draft, [field]: clipColoredText(value, lim) });
                    return;
                  }
                  if (path && prop) {
                    setDraft({
                      ...draft,
                      sections: updateSectionAtPath(draft.sections, path, (cur) => ({
                        ...cur,
                        [prop]: clipColoredText(value, prop === 'title' ? 60 : 400),
                      })),
                    });
                  }
                }}
                onDropElement={(elKind, dest) => {
                  if (!draft) return;
                  const built = elementToExactBlock(draft, elKind);
                  if (!built) return;
                  if (dest.containerPath) {
                    const parent = getSectionAtPath(draft.sections, dest.containerPath);
                    if (!parent || (parent.children?.length ?? 0) >= 12) return;
                    if (!fitsNesting(dest.containerPath, built.block)) {
                      notify({ type: 'error', message: NEST_MESSAGE });
                      return;
                    }
                    const cIdx = parent.children?.length ?? 0;
                    const nextSections = appendChildAtPath(draft.sections, dest.containerPath, built.block);
                    const nextPath = [...dest.containerPath, cIdx];
                    const styleKey = `card-${nextPath.join('-')}`;
                    setDraft({
                      ...draft,
                      sections: nextSections,
                      ...(built.style ? { styles: { ...(draft.styles ?? {}), [styleKey]: built.style } } : {}),
                    });
                    setSelectedTarget({ kind: 'card', index: nextPath[0]!, childPath: nextPath.slice(1) });
                    setLeftTab('edit');
                    return;
                  }
                  if (draft.sections.length >= 24) return;
                  const idx = typeof dest.insertIndex === 'number' ? Math.min(dest.insertIndex, draft.sections.length) : draft.sections.length;
                  const res = insertSectionWithStyles(
                    draft.sections,
                    draft.styles,
                    idx,
                    { ...built.block, ...(dest.placement ? { placement: dest.placement } : {}) },
                    built.style,
                  );
                  setDraft({
                    ...draft,
                    sections: res.sections,
                    ...(res.styles ? { styles: res.styles } : {}),
                  });
                  setSelectedTarget({ kind: 'card', index: idx });
                  setLeftTab('edit');
                }}
              />
            )}
          </div>
        </div>
      )}

      {cropModalOpen && draft?.mediaDataUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-xl rounded-2xl border border-neutral-200 bg-white p-5 shadow-2xl dark:border-neutral-800 dark:bg-[#141414]">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Crop Hero Image</h3>
              <button
                type="button"
                onClick={() => setCropModalOpen(false)}
                className="rounded-lg p-1 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="relative mx-auto overflow-hidden rounded-xl border border-neutral-200 bg-neutral-950 dark:border-neutral-800">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={draft.mediaDataUrl} alt="Crop preview" className="block max-h-[320px] w-full object-contain opacity-45" />
              <div
                className="pointer-events-none absolute border-2 border-[#D8EC36] shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
                style={{
                  left: `${cropBox.xPct}%`,
                  top: `${cropBox.yPct}%`,
                  width: `${cropBox.wPct}%`,
                  height: `${cropBox.hPct}%`,
                }}
              />
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
              <div>
                <div className="mb-1 flex justify-between text-neutral-600 dark:text-neutral-400">
                  <span>Left</span>
                  <span>{cropBox.xPct}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={80}
                  value={cropBox.xPct}
                  onChange={(e) => {
                    const x = Number(e.target.value);
                    setCropBox((b) => ({ ...b, xPct: x, wPct: Math.min(b.wPct, 100 - x) }));
                  }}
                  className="w-full accent-[#D8EC36]"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-neutral-600 dark:text-neutral-400">
                  <span>Top</span>
                  <span>{cropBox.yPct}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={80}
                  value={cropBox.yPct}
                  onChange={(e) => {
                    const y = Number(e.target.value);
                    setCropBox((b) => ({ ...b, yPct: y, hPct: Math.min(b.hPct, 100 - y) }));
                  }}
                  className="w-full accent-[#D8EC36]"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-neutral-600 dark:text-neutral-400">
                  <span>Crop Width</span>
                  <span>{cropBox.wPct}%</span>
                </div>
                <input
                  type="range"
                  min={15}
                  max={100 - cropBox.xPct}
                  value={cropBox.wPct}
                  onChange={(e) => setCropBox((b) => ({ ...b, wPct: Number(e.target.value) }))}
                  className="w-full accent-[#D8EC36]"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-neutral-600 dark:text-neutral-400">
                  <span>Crop Height</span>
                  <span>{cropBox.hPct}%</span>
                </div>
                <input
                  type="range"
                  min={15}
                  max={100 - cropBox.yPct}
                  value={cropBox.hPct}
                  onChange={(e) => setCropBox((b) => ({ ...b, hPct: Number(e.target.value) }))}
                  className="w-full accent-[#D8EC36]"
                />
              </div>
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setCropModalOpen(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                onClick={async () => {
                  const src = draft.mediaDataUrl;
                  if (!src) return;
                  try {
                    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
                      const el = new Image();
                      el.onload = () => resolve(el);
                      el.onerror = () => reject(new Error('Failed to load image'));
                      el.src = src;
                    });
                    const sx = Math.round((cropBox.xPct / 100) * img.width);
                    const sy = Math.round((cropBox.yPct / 100) * img.height);
                    const sw = Math.max(10, Math.round((cropBox.wPct / 100) * img.width));
                    const sh = Math.max(10, Math.round((cropBox.hPct / 100) * img.height));
                    const canvas = document.createElement('canvas');
                    canvas.width = sw;
                    canvas.height = sh;
                    const ctx = canvas.getContext('2d');
                    if (!ctx) return;
                    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
                    const croppedUrl = canvas.toDataURL('image/jpeg', 0.85);
                    setDraft({ ...draft, mediaDataUrl: croppedUrl });
                    setPendingMediaDataUrl(croppedUrl);
                    setCropModalOpen(false);
                    notify({ type: 'success', message: 'Image cropped' });
                  } catch {
                    notify({ type: 'error', message: 'Could not crop image' });
                  }
                }}
              >
                Apply Crop
              </Button>
            </div>
          </div>
        </div>
      )}
      {(() => {
        // The bar above the main (hero) picture: replace, crop, draw with AI, remove, or ask Zalfie.
        const t = selectedTarget;
        if (!(editBarOn && draft && t?.kind === 'media' && draft.mediaDataUrl && !previewedPage && previewMode === 'draft')) return null;
        return (
          <SelectionToolbar
            active
            mode="image"
            selectionKey="media"
            style={{}}
            defaultSizePx={16}
            onStyle={() => undefined}
            onReplace={() => editorFileRef.current?.click()}
            onCrop={() => {
              setCropBox({ xPct: 10, yPct: 10, wPct: 80, hPct: 80 });
              setCropModalOpen(true);
            }}
            {...(imagesEnabled
              ? {
                  onDraw: () => {
                    setLeftTab('edit');
                    window.setTimeout(() => {
                      (document.querySelector('[data-testid="ai-image-hero-selected"] button') as HTMLButtonElement | null)?.click();
                    }, 80);
                  },
                }
              : {})}
            onDelete={() => {
              setDraft({ ...draft, mediaDataUrl: null });
              setPendingMediaDataUrl(null);
              setSelectedTarget(null);
            }}
            onAsk={() => {
              setLeftTab('chat');
              setInstruction('Change the main picture: ');
              window.setTimeout(() => {
                const box = document.querySelector('input[placeholder="Ask Zalfie..."]') as HTMLInputElement | null;
                box?.focus();
                box?.setSelectionRange(box.value.length, box.value.length);
              }, 60);
            }}
          />
        );
      })()}
      {(() => {
        // The edit bar above the selected element (text-like elements of the home page).
        const t = selectedTarget;
        const kinds = ['siteTitle', 'headline', 'tagline', 'cta', 'description', 'card', 'contact', 'heroSection', 'descriptionSection', 'gridSection', 'contactSection', 'headerSection', 'footerSection'];
        // A whole block (Box) gets colour options; bold, italic and size appear when its Title or Description is the style target.
        const isBox = t?.kind === 'card' && hasTitleBodyStyleSplit && cardStyleSubTarget === 'block';
        // A footer column (links, contact, follow, copyright...) is text: it gets bold, italic, colour and size like other text. The footer as a whole is a section.
        const isFooterPart = t?.kind === 'footerSection' && Boolean(t.part);
        const isSection = ['heroSection', 'descriptionSection', 'gridSection', 'contactSection', 'headerSection', 'footerSection'].includes(t?.kind ?? '') && !isFooterPart;
        const cardKind = activeCardSection?.kind ?? 'card';
        const active = Boolean(
          editBarOn && draft && t && !previewedPage && previewMode === 'draft' && kinds.includes(t.kind) && selectedStyleKey && !(t.kind === 'card' && ['divider', 'spacer'].includes(cardKind)),
        );
        if (!active || !draft || !t) return null;
        const hideKinds = ['headline', 'tagline', 'cta'];
        const label =
          t.kind === 'headline' ? 'the headline' : t.kind === 'tagline' ? 'the tagline' : t.kind === 'cta' ? 'the main button' : t.kind === 'description' ? 'the description' : t.kind === 'siteTitle' ? 'the site name' : isFooterPart ? 'this footer column' : t.kind === 'contact' ? (t.subTarget === 'title' ? 'the contact heading' : t.subTarget === 'body' ? 'the contact text' : 'the contact area') : isBox ? 'this block' : isSection ? 'this section' : `the "${activeCardSection?.title ?? 'selected'}" block`;
        return (
          <SelectionToolbar
            active
            mode={isSection || isBox ? 'section' : 'text'}
            boxLabel={isBox ? 'Box' : 'Section'}
            selectionKey={`${selectedStyleKey}`}
            style={activeElementStyle}
            defaultSizePx={defaultFontSizePx}
            onStyle={updateElementStyle}
            onDelete={
              hideKinds.includes(t.kind)
                ? () => {
                    const cur = draft.styles?.[t.kind] ?? {};
                    setDraft({ ...draft, styles: { ...(draft.styles ?? {}), [t.kind]: { ...cur, hidden: true } } });
                    setSelectedTarget(null);
                  }
                : t.kind === 'card' && activeCardPath
                  ? () => {
                      setDraft({ ...draft, sections: deleteSectionAtPath(draft.sections, activeCardPath) });
                      setSelectedTarget(null);
                    }
                  : undefined
            }
            onAsk={() => {
              setLeftTab('chat');
              setInstruction(`Change ${label}: `);
              window.setTimeout(() => {
                const box = document.querySelector('input[placeholder="Ask Zalfie..."]') as HTMLInputElement | null;
                box?.focus();
                box?.setSelectionRange(box.value.length, box.value.length);
              }, 60);
            }}
          />
        );
      })()}
      {leaveTo && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Save as draft?">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl dark:bg-neutral-900">
            <h2 className="text-[18px] font-bold text-neutral-900 dark:text-white">Save as draft?</h2>
            <p className="mt-2 text-[14px] text-neutral-600 dark:text-neutral-300">You have changes that are not saved yet. Do you want to save them as a draft before you leave?</p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={leaveBusy}
                onClick={() => setLeaveTo(null)}
                className="mr-auto text-[13px] font-medium text-neutral-500 hover:text-neutral-800 hover:underline dark:text-neutral-400 dark:hover:text-neutral-200"
              >
                Keep editing
              </button>
              <button
                type="button"
                disabled={leaveBusy}
                onClick={() => {
                  const to = leaveTo;
                  dirtyRef.current = false;
                  setLeaveTo(null);
                  router.push(to);
                }}
                className="h-10 rounded-lg border border-neutral-300 px-4 text-[14px] font-semibold text-neutral-800 hover:bg-neutral-50 disabled:opacity-60 dark:border-neutral-600 dark:text-neutral-100"
              >
                No
              </button>
              <button
                type="button"
                disabled={leaveBusy}
                onClick={async () => {
                  if (!selectedDomainId || !draft) return;
                  setLeaveBusy(true);
                  try {
                    await saveStarterPageDraft(selectedDomainId, draft);
                    const to = leaveTo;
                    dirtyRef.current = false;
                    setLeaveTo(null);
                    router.push(to);
                  } catch (err) {
                    setLeaveTo(null);
                    if (isDraftChangedError(err)) setChangedElsewhere(true);
                    else notify({ type: 'error', message: err instanceof Error ? err.message : 'Could not save the draft, so you are still in the editor' });
                  } finally {
                    setLeaveBusy(false);
                  }
                }}
                className="h-10 rounded-lg bg-[#D8EC36] px-4 text-[14px] font-bold text-[#171717] hover:brightness-105 disabled:opacity-60"
              >
                {leaveBusy ? 'Saving...' : 'Yes'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
