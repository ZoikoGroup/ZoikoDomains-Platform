'use client';

import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, FileText, Home, Plus, Trash2 } from 'lucide-react';
import {
  addStarterPageToSite,
  renamePageLinks,
  STARTER_MAX_SUBPAGES,
  STARTER_PAGE_TEMPLATE_LABELS,
  STARTER_PAGE_TEMPLATES,
  starterBrokenLinks,
  starterPageWarnings,
  StarterSubPageSchema,
  type StarterPageContent,
  type StarterPageSection,
  type StarterPageTemplateKind,
  type StarterSubPage,
} from '@zoiko/shared';

const field =
  'w-full rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-[#D8EC36] focus:outline-none dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100';
const label = 'mb-1 block text-[11px] font-medium text-neutral-600 dark:text-neutral-400';
const MAX_BLOCKS = 24;

const PATH_RULE = /^\/[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The pages of the site: add them from a starting point, rename them, write their text and blocks, remove them. */
export function PagesPanel({
  draft,
  onChange,
  activePath,
  onActivePath,
}: {
  draft: StarterPageContent;
  onChange: (next: StarterPageContent) => void;
  /** The page being shown in the preview, or null for the home page. */
  activePath: string | null;
  onActivePath: (path: string | null) => void;
}) {
  const pages = draft.pages ?? [];
  const active = activePath ? pages.find((p) => p.path === activePath) ?? null : null;
  const [pathText, setPathText] = useState(active?.path ?? '');
  const [pathError, setPathError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const broken = starterBrokenLinks(draft);
  const warnings = starterPageWarnings(draft);

  useEffect(() => {
    setPathText(active?.path ?? '');
    setPathError(null);
    setConfirmDelete(false);
  }, [active?.path]);

  // A page that no longer exists (for example after undo) cannot stay selected.
  useEffect(() => {
    if (activePath && !active) onActivePath(null);
  }, [activePath, active, onActivePath]);

  const setPages = (next: StarterSubPage[]) => onChange({ ...draft, pages: next.length ? next : undefined });
  const patchActive = (patch: Partial<StarterSubPage>) => {
    if (!active) return;
    setPages(pages.map((p) => (p.path === active.path ? { ...p, ...patch } : p)));
  };
  const setBlocks = (sections: StarterPageSection[]) => patchActive({ sections });

  const add = (kind: StarterPageTemplateKind) => {
    if (pages.length >= STARTER_MAX_SUBPAGES) return;
    // The page comes with the site header and footer, and is linked from them.
    const { site, page } = addStarterPageToSite(draft, kind);
    onChange(site);
    onActivePath(page.path);
  };

  const commitPath = () => {
    if (!active) return;
    const wanted = pathText.trim().toLowerCase();
    const finalPath = wanted.startsWith('/') ? wanted : `/${wanted}`;
    if (finalPath === active.path) {
      setPathText(active.path);
      setPathError(null);
      return;
    }
    if (!PATH_RULE.test(finalPath) || finalPath.length > 40) {
      setPathError('Use a short address with letters, numbers and dashes, such as /about.');
      return;
    }
    if (pages.some((p) => p.path === finalPath)) {
      setPathError('Another page already uses that address.');
      return;
    }
    const renamed = renamePageLinks({ ...draft, pages: pages.map((p) => (p.path === active.path ? { ...p, path: finalPath } : p)) }, active.path, finalPath);
    onChange(renamed);
    onActivePath(finalPath);
    setPathError(null);
  };

  const remove = () => {
    if (!active) return;
    setPages(pages.filter((p) => p.path !== active.path));
    onActivePath(null);
  };

  const legal = active && /privacy|terms/i.test(active.title);

  return (
    <div className="zb-edit space-y-3">
      <div>
        <div className="text-sm font-semibold text-neutral-900 dark:text-white">Pages</div>
        <p className="m-0 text-xs text-neutral-500 dark:text-neutral-400">
          Your website can have more pages, each at its own address. Link to them from the header and footer under Edit Fields.
        </p>
      </div>

      <div className="space-y-1">
        <button
          type="button"
          onClick={() => onActivePath(null)}
          className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs ${
            !active ? 'border-neutral-900 bg-neutral-50 dark:border-[#D8EC36] dark:bg-neutral-900' : 'border-neutral-200 hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-900'
          }`}
        >
          <Home className="h-3.5 w-3.5 shrink-0" />
          <span className="flex-1 font-medium">Home page</span>
          <span className="text-neutral-500">/</span>
        </button>
        {pages.map((p) => (
          <button
            key={p.path}
            type="button"
            onClick={() => onActivePath(p.path)}
            className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs ${
              active?.path === p.path ? 'border-neutral-900 bg-neutral-50 dark:border-[#D8EC36] dark:bg-neutral-900' : 'border-neutral-200 hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-900'
            }`}
          >
            <FileText className="h-3.5 w-3.5 shrink-0" />
            <span className="flex-1 truncate font-medium">{p.title}</span>
            <span className="text-neutral-500">{p.path}</span>
          </button>
        ))}
      </div>

      {!active && (
        <p className="m-0 text-[11px] text-neutral-500 dark:text-neutral-400">
          The home page is edited with the chat and under Edit Fields.
        </p>
      )}

      <div className="space-y-1.5 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2.5 dark:border-neutral-800 dark:bg-neutral-900/40">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Add a page</span>
          <span className="text-[11px] text-neutral-500">
            {pages.length}/{STARTER_MAX_SUBPAGES}
          </span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {STARTER_PAGE_TEMPLATES.map((kind) => (
            <button
              key={kind}
              type="button"
              disabled={pages.length >= STARTER_MAX_SUBPAGES}
              onClick={() => add(kind)}
              className="inline-flex items-center gap-1 rounded-full border border-neutral-200 bg-white px-2.5 py-1 text-xs text-neutral-700 hover:border-neutral-400 disabled:opacity-40 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-300"
            >
              <Plus className="h-3 w-3" /> {STARTER_PAGE_TEMPLATE_LABELS[kind]}
            </button>
          ))}
        </div>
      </div>

      {broken.length > 0 && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-[11px] text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          These links go to pages that do not exist yet:{' '}
          {Array.from(new Set(broken.map((b) => `"${b.label}" (${b.href})`))).join(', ')}. Add the pages above, or change the links under Edit Fields. Publishing waits until this is fixed.
        </div>
      )}

      {warnings.length > 0 && (
        <ul className="m-0 list-none space-y-0.5 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
          {warnings.map((w, i) => (
            <li key={i}>
              <button type="button" onClick={() => onActivePath(w.path)} className="font-semibold underline-offset-2 hover:underline">
                {w.title}
              </button>{' '}
              {w.message}
            </li>
          ))}
        </ul>
      )}

      {active && (
        <div className="space-y-2.5 rounded-xl border border-neutral-200 p-3 dark:border-neutral-800">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-neutral-900 dark:text-white">Edit this page</span>
            {confirmDelete ? (
              <span className="flex items-center gap-2 text-[11px]">
                Delete this page?
                <button type="button" onClick={remove} className="font-semibold text-red-600 hover:underline">
                  Yes, delete
                </button>
                <button type="button" onClick={() => setConfirmDelete(false)} className="text-neutral-600 hover:underline dark:text-neutral-300">
                  Keep
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1 text-[11px] text-neutral-600 hover:text-red-600 dark:text-neutral-400"
              >
                <Trash2 className="h-3 w-3" /> Delete page
              </button>
            )}
          </div>

          {legal && (
            <p className="m-0 rounded-md border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
              This is plain starting text, not legal advice. Read it and change it to match your business before you publish.
            </p>
          )}

          <div className="grid grid-cols-2 gap-2">
            <label className="block">
              <span className={label}>Page name</span>
              <input type="text" maxLength={60} value={active.title} onChange={(e) => patchActive({ title: e.target.value.replace(/[<>]/g, '') })} className={field} />
            </label>
            <label className="block">
              <span className={label}>Address</span>
              <input
                type="text"
                maxLength={40}
                value={pathText}
                onChange={(e) => setPathText(e.target.value.replace(/[<>\s]/g, ''))}
                onBlur={commitPath}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                }}
                className={`${field} ${pathError ? 'border-red-400' : ''}`}
              />
            </label>
          </div>
          {pathError && <p className="m-0 text-[11px] text-red-600 dark:text-red-400">{pathError}</p>}
          <p className="m-0 text-[11px] text-neutral-500 dark:text-neutral-400">Links to this page follow it when you change the address.</p>

          <label className="block">
            <span className={label}>Headline</span>
            <input type="text" maxLength={120} value={active.headline} onChange={(e) => patchActive({ headline: e.target.value })} className={field} />
          </label>
          <label className="block">
            <span className={label}>Line under the headline</span>
            <input type="text" maxLength={200} value={active.tagline} onChange={(e) => patchActive({ tagline: e.target.value })} className={field} />
          </label>
          <label className="block">
            <span className={label}>Introduction</span>
            <textarea rows={3} maxLength={1000} value={active.description} onChange={(e) => patchActive({ description: e.target.value })} className={field} />
          </label>

          <div className="space-y-1 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2 dark:border-neutral-800 dark:bg-neutral-900/40">
            <label className="flex items-center gap-2 text-xs text-neutral-800 dark:text-neutral-200">
              <input
                type="checkbox"
                checked={active.contactForm ?? Boolean(draft.contactForm)}
                onChange={(e) => patchActive({ contactForm: e.target.checked })}
                className="h-3.5 w-3.5 accent-neutral-900"
              />
              Show a contact form on this page
            </label>
            <p className="m-0 text-[11px] text-neutral-500 dark:text-neutral-400">Messages from the form are sent to the email address of your account.</p>
          </div>

          <div className="space-y-1.5 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2 dark:border-neutral-800 dark:bg-neutral-900/40">
            <span className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">How this page looks in search results</span>
            <label className="block">
              <span className={label}>
                Title <span className="font-normal text-neutral-400">({(active.metaTitle ?? '').length}/70)</span>
              </span>
              <input
                type="text"
                maxLength={70}
                value={active.metaTitle ?? ''}
                placeholder={`${active.title} | ${draft.siteTitle}`}
                onChange={(e) => patchActive({ metaTitle: e.target.value.replace(/[<>]/g, '') || undefined })}
                className={field}
              />
            </label>
            <label className="block">
              <span className={label}>
                Description <span className="font-normal text-neutral-400">({(active.metaDescription ?? '').length}/160)</span>
              </span>
              <textarea
                rows={2}
                maxLength={160}
                value={active.metaDescription ?? ''}
                placeholder="A short sentence about this page. Empty uses the line under the headline."
                onChange={(e) => patchActive({ metaDescription: e.target.value.replace(/[<>]/g, '') || undefined })}
                className={field}
              />
            </label>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-neutral-600 dark:text-neutral-400">Blocks on this page</span>
              {active.sections.length < MAX_BLOCKS && (
                <button
                  type="button"
                  onClick={() => setBlocks([...active.sections, { kind: 'text', title: 'New heading', body: '', icon: 'star' }])}
                  className="inline-flex items-center gap-0.5 text-[11px] font-medium text-neutral-700 hover:text-neutral-950 dark:text-neutral-300 dark:hover:text-white"
                >
                  <Plus className="h-3 w-3" /> Add text block
                </button>
              )}
            </div>
            {active.sections.length === 0 && <p className="m-0 text-[11px] text-neutral-500">No blocks yet. Add a text block to write the page.</p>}
            {active.sections.map((s, i) => (
              <div key={i} className="space-y-1.5 rounded-lg border border-neutral-200 bg-neutral-50/70 p-2 dark:border-neutral-800 dark:bg-neutral-900/40">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    maxLength={60}
                    value={s.title}
                    aria-label="Block heading"
                    onChange={(e) => setBlocks(active.sections.map((x, j) => (j === i ? { ...x, title: e.target.value } : x)))}
                    className={field}
                  />
                  <button
                    type="button"
                    aria-label="Move block up"
                    disabled={i === 0}
                    onClick={() => {
                      const next = [...active.sections];
                      [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
                      setBlocks(next);
                    }}
                    className="rounded p-1 text-neutral-500 hover:bg-neutral-200/70 disabled:opacity-30 dark:hover:bg-neutral-800"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Move block down"
                    disabled={i === active.sections.length - 1}
                    onClick={() => {
                      const next = [...active.sections];
                      [next[i + 1], next[i]] = [next[i]!, next[i + 1]!];
                      setBlocks(next);
                    }}
                    className="rounded p-1 text-neutral-500 hover:bg-neutral-200/70 disabled:opacity-30 dark:hover:bg-neutral-800"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Remove block"
                    onClick={() => setBlocks(active.sections.filter((_, j) => j !== i))}
                    className="rounded p-1 text-neutral-400 hover:bg-neutral-200/70 hover:text-red-600 dark:hover:bg-neutral-800"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <textarea
                  rows={3}
                  maxLength={400}
                  value={s.body}
                  aria-label="Block text"
                  onChange={(e) => setBlocks(active.sections.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))}
                  className={field}
                />
              </div>
            ))}
          </div>
          {!StarterSubPageSchema.safeParse(active).success && (
            <p className="m-0 text-[11px] text-red-600 dark:text-red-400">Something on this page needs fixing: check the name, headline and address.</p>
          )}
        </div>
      )}
    </div>
  );
}
