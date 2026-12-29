'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Inter, Montserrat } from 'next/font/google';
import type { AuthUser } from '@zoiko/shared';
import { Loader } from '@/components/ui/Loader';
import { authAdapter } from '@/lib/auth-adapter';
import { deleteStarterPage, getStarterPage, listStarterProjects, type StarterPageStateResponse } from '@/lib/domain-api';
import { ProjectOverview } from './ProjectOverview';

const inter = Inter({ subsets: ['latin'], weight: ['400', '600', '700'], display: 'swap' });
const montserrat = Montserrat({ subsets: ['latin'], weight: ['700', '800'], display: 'swap' });

interface Project {
  projectId: string;
  name: string;
  status: 'DRAFT' | 'PUBLISHED';
  updatedAt: string;
  html: string | null;
}

function initialsOf(user: AuthUser): string {
  const source = user.displayName?.trim() || user.email;
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || 'Z';
}

function plain(text: string): string {
  return text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

function editorHref(domainId: string): string {
  return `/website-builder/editor?domainId=${encodeURIComponent(domainId)}`;
}

/** Shows the list of projects, or one project's overview when the address names it. */
export function ProjectsEntry() {
  const params = useSearchParams();
  return params.get('domainId') ? <ProjectOverview /> : <ProjectsList />;
}

const iconProps = {
  width: 16,
  height: 16,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

function PencilIcon() {
  return (
    <svg {...iconProps}>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg {...iconProps}>
      <path d="M3 6h18" />
      <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
    </svg>
  );
}

function Thumb({ html }: { html: string | null }) {
  // The page is drawn at a normal desktop width and scaled down to the card.
  return (
    <div className="relative h-[170px] w-full overflow-hidden bg-neutral-50 dark:bg-neutral-900">
      {html ? (
        <iframe
          title="Preview"
          srcDoc={html}
          sandbox=""
          tabIndex={-1}
          loading="lazy"
          className="pointer-events-none absolute left-0 top-0 origin-top-left border-0"
          style={{ width: 1200, height: 740, transform: 'scale(0.2)' }}
        />
      ) : null}
    </div>
  );
}

function ProjectsList() {
  const router = useRouter();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [query, setQuery] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [sort, setSort] = useState<'recent' | 'name'>('recent');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [toDelete, setToDelete] = useState<Project | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      const session = await authAdapter.getSession().catch(() => null);
      if (!active) return;
      if (!session || !session.emailVerified) {
        router.replace('/login');
        return;
      }
      if (!session.onboardingCompleted) {
        router.replace('/onboarding');
        return;
      }
      setUser(session);
      const rows = await listStarterProjects().catch(() => []);
      const states = await Promise.all(
        rows.map((r) =>
          getStarterPage(r.projectId)
            .then((s) => ({ r, s }))
            .catch(() => ({ r, s: null as StarterPageStateResponse | null })),
        ),
      );
      if (!active) return;
      setProjects(
        states.map(({ r, s }) => ({
          projectId: r.projectId,
          name: plain(r.siteTitle || 'Untitled project'),
          status: r.live ? 'PUBLISHED' : 'DRAFT',
          updatedAt: r.updatedAt,
          html: s?.previewHtml ?? s?.publishedHtml ?? null,
        })),
      );
    })();
    return () => {
      active = false;
    };
  }, [router]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (projects ?? []).filter((p) => !q || p.name.toLowerCase().includes(q));
    return [...list].sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : Date.parse(b.updatedAt) - Date.parse(a.updatedAt)));
  }, [projects, query, sort]);

  const menuRef = React.useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [menuOpen]);

  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteStarterPage(toDelete.projectId);
      setProjects((list) => (list ?? []).filter((p) => p.projectId !== toDelete.projectId));
      setToDelete(null);
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : 'Unable to delete this project');
    } finally {
      setDeleting(false);
    }
  };

  /** A new draft has no domain: it gets its own id, and the domain is chosen when it is published. */
  const createWithZalfie = () => {
    setMenuOpen(false);
    router.push(`${editorHref(crypto.randomUUID())}&start=1`);
  };

  return (
    <div className={`${inter.className} min-h-[125vh] bg-white text-[#171717]`}>
      <header className="flex h-16 items-center justify-between px-6 sm:px-10">
        <Link href="/website-builder" aria-label="Zalfie, your projects" className="relative inline-flex text-[#171717]">
          <span className={`${montserrat.className} text-[26px] font-extrabold leading-none tracking-[-0.5px]`}>Zalfie</span>
          <span className={`${montserrat.className} absolute -right-3 top-0 text-[10px] font-bold leading-none`}>™</span>
        </Link>
        {user && (
          <Link
            href="/account"
            aria-label={`Account: ${user.displayName || user.email}`}
            className="flex size-10 items-center justify-center rounded-full bg-[#d8ec36] text-[14px] font-extrabold text-[#171717]"
          >
            {initialsOf(user)}
          </Link>
        )}
      </header>

      <main className="mx-auto w-full max-w-[1360px] px-10 pb-16 pt-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-[28px] font-bold leading-tight">
              Projects <span className="text-[13px] font-normal text-neutral-500">({projects?.length ?? 0})</span>
            </h1>
            <p className="mt-1 text-[13px] text-neutral-500">Manage your AI-powered projects</p>
          </div>
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              style={{ background: '#d8ec36' }}
              className="inline-flex h-10 items-center gap-2 rounded-lg px-4 text-[14px] font-bold text-[#171717] shadow-sm hover:brightness-105"
            >
              + Create Project
            </button>
            {menuOpen && (
              <div role="menu" className="absolute right-0 z-10 mt-2 w-72 rounded-lg border border-neutral-200 bg-white p-2 shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
                <p className="px-2 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">How would you like to start?</p>
                <button
                  type="button"
                  role="menuitem"
                  onClick={createWithZalfie}
                  className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-[14px] hover:bg-neutral-100 dark:text-neutral-100 dark:hover:bg-neutral-800"
                >
                  <span className={`${montserrat.className} flex size-9 items-center justify-center rounded-lg bg-[#d8ec36] text-[16px] font-extrabold text-[#171717]`}>Z</span>
                  Create with Zalfie
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search for projects"
            aria-label="Search for projects"
            className="h-10 w-full max-w-[280px] rounded-lg border border-neutral-300 bg-white px-3 text-[14px] text-neutral-900 outline-none focus:border-neutral-500 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:placeholder:text-neutral-500 dark:focus:border-[#D8EC36]"
          />
          <div className="ml-auto flex items-center gap-3 text-[13px] text-neutral-500 dark:text-neutral-400">
            <label className="flex items-center gap-2">
              Sort by
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as 'recent' | 'name')}
                className="rounded-md border border-neutral-300 bg-white px-2 py-1 text-[13px] text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100"
              >
                <option value="recent">Last edited</option>
                <option value="name">Name</option>
              </select>
            </label>
            <button type="button" aria-label="Grid view" aria-pressed={view === 'grid'} onClick={() => setView('grid')} className={`rounded-md border px-2 py-1 ${view === 'grid' ? 'border-neutral-900 text-neutral-900 dark:border-[#D8EC36] dark:text-[#D8EC36]' : 'border-neutral-200 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800'}`}>▦</button>
            <button type="button" aria-label="List view" aria-pressed={view === 'list'} onClick={() => setView('list')} className={`rounded-md border px-2 py-1 ${view === 'list' ? 'border-neutral-900 text-neutral-900 dark:border-[#D8EC36] dark:text-[#D8EC36]' : 'border-neutral-200 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800'}`}>☰</button>
          </div>
        </div>

        {projects === null ? (
          <div className="mt-16 flex justify-center">
            <Loader label="Loading your projects..." />
          </div>
        ) : shown.length === 0 ? (
          <p className="mt-16 text-center text-[14px] text-neutral-500">
            {projects.length === 0 ? 'No projects yet. Choose Create Project to start your first website.' : 'No project matches your search.'}
          </p>
        ) : (
          <div className={view === 'grid' ? 'mt-6 grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-5' : 'mt-6 flex flex-col gap-3'}>
            {shown.map((p) => (
              <div
                key={p.projectId}
                className={`group relative rounded-xl border border-neutral-200 bg-white shadow-sm transition hover:shadow-md dark:border-neutral-800 dark:bg-neutral-900`}
              >
              <Link
                href={editorHref(p.projectId)}
                className={`block overflow-hidden rounded-xl ${view === 'list' ? 'flex items-center gap-4 p-3 pr-24' : ''}`}
              >
                {view === 'grid' ? <Thumb html={p.html} /> : null}
                <div className={view === 'grid' ? 'p-3' : 'flex flex-1 items-center justify-between gap-4'}>
                  <div>
                    <span
                      className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${p.status === 'PUBLISHED' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200'}`}
                    >
                      {p.status === 'PUBLISHED' ? 'LIVE' : 'DRAFT'}
                    </span>
                    <p className="mt-1.5 text-[15px] font-semibold">{p.name}</p>
                  </div>
                  <p className="text-[12px] text-neutral-500 dark:text-neutral-400">
                    Updated {new Date(p.updatedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                  </p>
                </div>
              </Link>
              <div
                data-card-menu
                className={`absolute flex items-center gap-1 ${view === 'grid' ? 'right-2 top-2' : 'right-3 top-1/2 -translate-y-1/2'} opacity-0 focus-within:opacity-100 group-hover:opacity-100`}
              >
                <Link
                  href={editorHref(p.projectId)}
                  aria-label={`Edit ${p.name}`}
                  title="Edit"
                  className="flex size-8 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-700 shadow-sm hover:bg-neutral-100 hover:text-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800 dark:hover:text-white"
                >
                  <PencilIcon />
                </Link>
                <button
                  type="button"
                  aria-label={`Delete ${p.name}`}
                  title="Delete"
                  onClick={() => {
                    setDeleteError(null);
                    setToDelete(p);
                  }}
                  className="flex size-8 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-700 shadow-sm hover:bg-red-50 hover:text-red-600 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                >
                  <TrashIcon />
                </button>
              </div>
              </div>
            ))}
          </div>
        )}
      </main>
      {toDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Delete project">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl dark:bg-neutral-900">
            <h2 className="text-[18px] font-bold dark:text-white">Delete this project?</h2>
            <p className="mt-2 text-[14px] text-neutral-600 dark:text-neutral-300">
              “{toDelete.name}” will be deleted{toDelete.status === 'PUBLISHED' ? ' and taken offline' : ''}. This cannot be undone.
            </p>
            {deleteError && <p className="mt-3 text-[13px] text-red-600 dark:text-red-400">{deleteError}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setToDelete(null)}
                className="h-10 rounded-lg border border-neutral-300 px-4 text-[14px] font-semibold hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void confirmDelete()}
                className="h-10 rounded-lg bg-red-600 px-4 text-[14px] font-bold text-white hover:bg-red-700 disabled:opacity-60"
              >
                {deleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
