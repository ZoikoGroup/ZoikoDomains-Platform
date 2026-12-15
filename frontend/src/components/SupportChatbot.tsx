'use client';

import React, { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowRight,
  Check,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  ShoppingCart,
  ThumbsDown,
  ThumbsUp,
  Ticket,
  X,
} from 'lucide-react';
import { buildChatbotReply, type ChatbotAction } from '@zoiko/shared';
import { addToCart } from '@/lib/cart-store';
import { updateDomainSettings } from '@/lib/domain-api';

const API_BASE = process.env.NEXT_PUBLIC_API_URL
  ? `${process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, '')}/v1`
  : '/api/v1';

const STORAGE_KEY = 'zoiko_support_chatbot_v1';
const TEASER_DISMISSED_KEY = 'zoiko_support_chatbot_teaser_dismissed';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  action?: ChatbotAction;
  redirecting?: boolean;
  addedToCart?: boolean;
  bundlePrivacy?: boolean;
  addedSuggestions?: string[];
  feedback?: 'up' | 'down';
  actionDoneText?: string;
  actionBusy?: boolean;
  ticketOpen?: boolean;
  ticketRef?: string;
}

const INITIAL_SUGGESTIONS = [
  'How do I buy a domain?',
  'Set up DNS or email',
  'Transfer my domain',
  'View my invoices',
];

const WELCOME_MESSAGE: ChatMessage = {
  id: 'welcome',
  role: 'assistant',
  text: 'Hi! How may I help you today? Ask me anything about buying a domain, DNS setup, transfers, renewals, or billing, and I will guide you or take you straight to the right page.',
};

/** Chat bubble outline with the Zoiko Domains ":/" mark (from the favicon) inside, in the current colour. */
function ZoikoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.1}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <svg x="7.1" y="6.5" width="10.2" height="10.9" viewBox="560 520 840 900" fill="currentColor">
        <rect x="595" y="721" width="149" height="132" rx="22" />
        <rect x="595" y="985" width="149" height="132" rx="22" />
        <path d="M1046 541h75c12 0 16 7 12 18L868 1370c-6 17-9 20-24 20h-70c-12 0-16-7-12-18l264-811c6-17 9-20 20-20z" />
        <path d="M1282 541h75c12 0 16 7 12 18l-265 811c-6 17-9 20-24 20h-70c-12 0-16-7-12-18l264-811c6-17 9-20 20-20z" />
      </svg>
    </svg>
  );
}

export function SupportChatbot() {
  const pathname = usePathname() ?? '/';
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [showTeaser, setShowTeaser] = useState(true);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MESSAGE]);
  const [suggestions, setSuggestions] = useState<string[]>(INITIAL_SUGGESTIONS);
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketBody, setTicketBody] = useState('');
  const [ticketError, setTicketError] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const listRef = useRef<HTMLDivElement | null>(null);
  const redirectTimerRef = useRef<number | null>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);

  // Restore chat state across page redirects
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        open?: boolean;
        messages?: ChatMessage[];
        suggestions?: string[];
      };
      if (typeof parsed.open === 'boolean') setOpen(parsed.open);
      if (Array.isArray(parsed.messages) && parsed.messages.length > 0) {
        setMessages(parsed.messages.map((m) => ({ ...m, redirecting: false })));
      }
      if (Array.isArray(parsed.suggestions) && parsed.suggestions.length > 0) {
        setSuggestions(parsed.suggestions);
      }
      if (sessionStorage.getItem(TEASER_DISMISSED_KEY) === '1') {
        setShowTeaser(false);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          open,
          messages: messages.slice(-24),
          suggestions,
        }),
      );
    } catch {
      // Ignore storage errors
    }
  }, [open, messages, suggestions]);

  useEffect(() => {
    if (open && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [open, messages]);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) {
        window.clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  // Keep admin workspace strictly admin-only
  if (pathname.startsWith('/admin')) {
    return null;
  }

  function resetConversation() {
    if (redirectTimerRef.current) {
      window.clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = null;
    }
    setMessages([WELCOME_MESSAGE]);
    setSuggestions(INITIAL_SUGGESTIONS);
    setInput('');
    setTicketError(null);
    try {
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  function toggleVoiceInput() {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: ((e: { error?: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: ((e: { error?: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };
    const SpeechRec = win.SpeechRecognition ?? win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setMessages((prev) => [
        ...prev,
        {
          id: `voice-${Date.now()}`,
          role: 'assistant',
          text: 'Voice input is not supported in this browser. Please type your question below or try Google Chrome / Microsoft Edge.',
        },
      ]);
      return;
    }
    try {
      const recognition = new SpeechRec();
      recognition.lang = 'en-US';
      recognition.interimResults = false;
      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript ?? '';
        if (transcript.trim()) {
          setInput(transcript.trim());
        }
      };
      recognition.onerror = (event) => {
        setListening(false);
        const code = event?.error ?? '';
        if (code === 'aborted') return;
        const msg =
          code === 'not-allowed' || code === 'permission-denied'
            ? 'Microphone permission was blocked. Please allow microphone access in your browser address bar and try again.'
            : code === 'network' || code === 'service-not-allowed'
              ? 'Voice recognition service is blocked by this browser (Brave blocks speech servers by default). Please type your question below or use Chrome/Edge.'
              : 'Could not hear clearly — please try speaking again or type your question below.';
        setMessages((prev) => [
          ...prev,
          { id: `voice-err-${Date.now()}`, role: 'assistant', text: msg },
        ]);
      };
      recognition.onend = () => setListening(false);
      recognitionRef.current = recognition;
      setListening(true);
      recognition.start();
    } catch {
      setListening(false);
      setMessages((prev) => [
        ...prev,
        {
          id: `voice-err-${Date.now()}`,
          role: 'assistant',
          text: 'Unable to start microphone in this browser. Please type your question below.',
        },
      ]);
    }
  }

  function recordFeedback(messageId: string, helpful: boolean) {
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, feedback: helpful ? 'up' : 'down' } : m)),
    );
    void fetch(`${API_BASE}/support/chat/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ messageId, helpful }),
    }).catch(() => undefined);
  }

  function navigateTo(href: string) {
    if (redirectTimerRef.current) {
      window.clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = null;
    }
    router.push(href);
  }

  async function sendMessage(rawText: string) {
    const trimmed = rawText.trim();
    if (!trimmed || sending) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);

    try {
      const history = messages.slice(-6).map((m) => ({ role: m.role, text: m.text }));
      let data: {
        reply: string;
        action?: ChatbotAction;
        suggestions?: string[];
      };

      try {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), 5_000);
        const res = await fetch(`${API_BASE}/support/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          signal: controller.signal,
          body: JSON.stringify({ message: trimmed, currentPath: pathname, history }),
        });
        window.clearTimeout(timeoutId);
        if (!res.ok) {
          throw new Error('Fallback to local assistant');
        }
        data = (await res.json()) as {
          reply: string;
          action?: ChatbotAction;
          suggestions?: string[];
        };
      } catch {
        data = buildChatbotReply({
          message: trimmed,
          currentPath: pathname,
          authenticated: false,
          history,
        });
      }

      const isAuthPage =
        pathname === '/login' ||
        pathname === '/signup' ||
        pathname === '/forgot-password' ||
        pathname === '/reset-password';
      const navAction = data.action?.type === 'navigate' ? data.action : undefined;
      const targetBase = navAction?.href.split('?')[0] ?? '';
      const shouldAutoRedirect = Boolean(
        !isAuthPage && navAction?.autoRedirect && navAction.href && pathname !== targetBase,
      );

      const botMsgId = `b-${Date.now()}`;
      const botMsg: ChatMessage = {
        id: botMsgId,
        role: 'assistant',
        text: data.reply,
        action: data.action,
        redirecting: shouldAutoRedirect,
      };
      setMessages((prev) => [...prev, botMsg]);
      if (Array.isArray(data.suggestions) && data.suggestions.length > 0) {
        setSuggestions(data.suggestions);
      }

      if (shouldAutoRedirect && navAction) {
        const dest = navAction.href;
        if (redirectTimerRef.current) {
          window.clearTimeout(redirectTimerRef.current);
        }
        redirectTimerRef.current = window.setTimeout(() => {
          setMessages((prev) =>
            prev.map((m) => (m.id === botMsgId ? { ...m, redirecting: false } : m)),
          );
          router.push(dest);
        }, 800);
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="fixed bottom-5 right-5 z-40 flex flex-col items-end gap-3">
      {open && (
        <section
          role="dialog"
          aria-label="Zoiko Domains Assistant"
          className="flex h-[min(640px,calc(100vh-7rem))] w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-[16px] border border-[#e5e5e5] bg-white shadow-[0_18px_48px_rgba(0,0,0,0.16)] sm:w-[390px]"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-3 border-b border-[#e5e5e5] bg-[#181a15] px-4 py-3 text-white">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#D8EC36] text-[#181a15]">
                <ZoikoMark className="h-[18px] w-[18px]" />
              </span>
              <div>
                <div className="text-[13.5px] font-semibold leading-tight text-white">
                  Zoiko Assistant
                </div>
                <div className="text-[11px] text-[#c8cdc2]">
                  Instant help &amp; page navigation
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="New chat"
                title="New chat"
                onClick={resetConversation}
                className="rounded-[6px] p-1 text-[#c8cdc2] transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
              <button
                type="button"
                aria-label="Close chat"
                onClick={() => setOpen(false)}
                className="rounded-[6px] p-1 text-[#c8cdc2] transition-colors hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto bg-white p-4">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[85%] rounded-[12px] px-3.5 py-2.5 text-[13px] leading-[19px] ${
                    m.role === 'user'
                      ? 'bg-[#D8EC36] font-medium text-[#181a15]'
                      : 'bg-[#f4f4f2] text-[#171717]'
                  }`}
                >
                  <p dir="auto">{m.text}</p>
                  {m.action && m.action.type === 'navigate' && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => m.action?.type === 'navigate' && navigateTo(m.action.href)}
                        className="inline-flex items-center gap-1.5 rounded-[7px] bg-[#D8EC36] px-3 py-1.5 text-[12px] font-semibold text-[#181a15] transition-colors hover:bg-[#cbe028] cursor-pointer"
                      >
                        <span>{m.action.label}</span>
                        <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                      {m.redirecting && (
                        <span className="text-[11px] text-[#737373]">Opening page…</span>
                      )}
                    </div>
                  )}
                  {m.action && m.action.type === 'add_to_cart' && (
                    <div className="mt-2.5 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {m.addedToCart ? (
                          <>
                            <span className="inline-flex items-center gap-1 rounded-[7px] bg-[#ecfccb] px-2.5 py-1.5 text-[12px] font-semibold text-[#3f6212]">
                              <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
                              Added to Cart
                            </span>
                            <button
                              type="button"
                              onClick={() => navigateTo('/cart')}
                              className="inline-flex items-center gap-1 rounded-[7px] bg-[#D8EC36] px-2.5 py-1.5 text-[12px] font-semibold text-[#181a15] hover:bg-[#cbe028] cursor-pointer"
                            >
                              <span>Go to Cart</span>
                              <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              if (m.action?.type !== 'add_to_cart') return;
                              const withPrivacy = m.bundlePrivacy !== false;
                              addToCart({
                                ...m.action.domain,
                                autoRenew: true,
                                selectedAddons: withPrivacy ? ['whois_privacy'] : [],
                              });
                              setMessages((prev) =>
                                prev.map((item) =>
                                  item.id === m.id ? { ...item, addedToCart: true } : item,
                                ),
                              );
                            }}
                            className="inline-flex items-center gap-1.5 rounded-[7px] bg-[#D8EC36] px-3 py-1.5 text-[12px] font-semibold text-[#181a15] transition-colors hover:bg-[#cbe028] cursor-pointer"
                          >
                            <ShoppingCart className="h-3.5 w-3.5" strokeWidth={2} />
                            <span>{m.action.label}</span>
                          </button>
                        )}
                      </div>
                      {m.action.bundles && m.action.bundles.length > 0 && (
                        <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-2">
                          <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-[#737373]">
                            Recommended Bundles
                          </div>
                          <div className="space-y-1">
                            {m.action.bundles.map((b) =>
                              b.id === 'whois_privacy' ? (
                                <label
                                  key={b.id}
                                  className="flex cursor-pointer items-center justify-between gap-2 rounded-[6px] bg-white px-2 py-1 text-[11.5px] border border-[#eeeeee]"
                                >
                                  <span className="flex items-center gap-1.5 min-w-0">
                                    <input
                                      type="checkbox"
                                      checked={m.bundlePrivacy !== false}
                                      disabled={Boolean(m.addedToCart)}
                                      onChange={(e) => {
                                        const checked = e.target.checked;
                                        setMessages((prev) =>
                                          prev.map((item) =>
                                            item.id === m.id
                                              ? { ...item, bundlePrivacy: checked }
                                              : item,
                                          ),
                                        );
                                      }}
                                      className="h-3.5 w-3.5 accent-[#65a30d]"
                                    />
                                    <span className="truncate font-medium text-[#171717]">
                                      {b.title}
                                    </span>
                                  </span>
                                  <span className="shrink-0 rounded-full bg-[#ecfccb] px-1.5 py-0.5 text-[10px] font-semibold text-[#3f6212]">
                                    {b.badge}
                                  </span>
                                </label>
                              ) : (
                                <a
                                  key={b.id}
                                  href={b.href ?? '/connections'}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex items-center justify-between gap-2 rounded-[6px] border border-[#eeeeee] bg-white px-2 py-1 text-[11.5px] hover:bg-[#f4f9ec]"
                                >
                                  <div className="min-w-0">
                                    <div className="truncate font-medium text-[#171717]">
                                      {b.title}
                                    </div>
                                    <div className="truncate text-[10px] text-[#737373]">
                                      {b.subtitle}
                                    </div>
                                  </div>
                                  <span className="shrink-0 rounded-full bg-[#f4f4f5] px-1.5 py-0.5 text-[10px] font-semibold text-[#525252]">
                                    {b.badge} →
                                  </span>
                                </a>
                              ),
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  {m.action && m.action.type === 'toggle_autorenew' && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      {m.actionDoneText ? (
                        <span className="inline-flex items-center gap-1 rounded-[7px] bg-[#ecfccb] px-2.5 py-1.5 text-[12px] font-semibold text-[#3f6212]">
                          <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
                          {m.actionDoneText}
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={m.actionBusy}
                          onClick={async () => {
                            if (m.action?.type !== 'toggle_autorenew') return;
                            const { domainId, domainName, nextValue } = m.action;
                            setMessages((prev) =>
                              prev.map((item) =>
                                item.id === m.id ? { ...item, actionBusy: true } : item,
                              ),
                            );
                            try {
                              await updateDomainSettings(domainId, { autoRenew: nextValue });
                              setMessages((prev) =>
                                prev.map((item) =>
                                  item.id === m.id
                                    ? {
                                        ...item,
                                        actionBusy: false,
                                        actionDoneText: `Auto-Renew ${nextValue ? 'Enabled' : 'Disabled'} for ${domainName}`,
                                      }
                                    : item,
                                ),
                              );
                            } catch {
                              setMessages((prev) =>
                                prev.map((item) =>
                                  item.id === m.id
                                    ? { ...item, actionBusy: false, actionDoneText: 'Unable to update — open Renewals' }
                                    : item,
                                ),
                              );
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-[7px] bg-[#D8EC36] px-3 py-1.5 text-[12px] font-semibold text-[#181a15] transition-colors hover:bg-[#cbe028] disabled:opacity-60 cursor-pointer"
                        >
                          <span>{m.actionBusy ? 'Updating…' : m.action.label}</span>
                        </button>
                      )}
                    </div>
                  )}
                  {m.action && m.action.type === 'open_ticket_form' && (
                    <div className="mt-2.5">
                      {m.ticketRef ? (
                        <div className="inline-flex items-center gap-1.5 rounded-[7px] bg-[#ecfccb] px-2.5 py-1.5 text-[12px] font-semibold text-[#3f6212]">
                          <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
                          <span>Ticket {m.ticketRef} created</span>
                        </div>
                      ) : m.ticketOpen ? (
                        <form
                          onSubmit={async (e) => {
                            e.preventDefault();
                            setTicketError(null);
                            if (ticketSubject.trim().length < 4 || ticketBody.trim().length < 10) {
                              setTicketError('Enter a subject (4+ chars) and details (10+ chars).');
                              return;
                            }
                            setMessages((prev) =>
                              prev.map((item) =>
                                item.id === m.id ? { ...item, actionBusy: true } : item,
                              ),
                            );
                            try {
                              const res = await fetch(`${API_BASE}/support/tickets`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                credentials: 'include',
                                body: JSON.stringify({
                                  category: 'domains',
                                  subject: ticketSubject.trim(),
                                  message: ticketBody.trim(),
                                }),
                              });
                              if (!res.ok) {
                                throw new Error('Unable to create ticket');
                              }
                              const created = (await res.json()) as { ticket?: { reference?: string } };
                              setTicketSubject('');
                              setTicketBody('');
                              setMessages((prev) =>
                                prev.map((item) =>
                                  item.id === m.id
                                    ? {
                                        ...item,
                                        actionBusy: false,
                                        ticketOpen: false,
                                        ticketRef: created.ticket?.reference ?? 'submitted',
                                      }
                                    : item,
                                ),
                              );
                            } catch {
                              setTicketError('Could not submit ticket right now.');
                              setMessages((prev) =>
                                prev.map((item) =>
                                  item.id === m.id ? { ...item, actionBusy: false } : item,
                                ),
                              );
                            }
                          }}
                          className="mt-1 space-y-2 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-2.5"
                        >
                          <input
                            type="text"
                            value={ticketSubject}
                            onChange={(e) => setTicketSubject(e.target.value)}
                            placeholder="Subject (e.g. DNS setup help)"
                            className="w-full rounded-[6px] border border-[#d4d4d8] bg-white px-2.5 py-1.5 text-[12px] text-[#171717]"
                          />
                          <textarea
                            rows={2}
                            value={ticketBody}
                            onChange={(e) => setTicketBody(e.target.value)}
                            placeholder="Describe what you need help with (10+ chars)"
                            className="w-full rounded-[6px] border border-[#d4d4d8] bg-white px-2.5 py-1.5 text-[12px] text-[#171717]"
                          />
                          {ticketError && (
                            <p className="text-[11px] text-[#dc2626]">{ticketError}</p>
                          )}
                          <div className="flex items-center gap-2">
                            <button
                              type="submit"
                              disabled={m.actionBusy}
                              className="rounded-[6px] bg-[#D8EC36] px-2.5 py-1 text-[11.5px] font-semibold text-[#181a15] hover:bg-[#cbe028] disabled:opacity-60 cursor-pointer"
                            >
                              {m.actionBusy ? 'Sending…' : 'Submit Ticket'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setMessages((prev) =>
                                  prev.map((item) =>
                                    item.id === m.id ? { ...item, ticketOpen: false } : item,
                                  ),
                                )
                              }
                              className="text-[11.5px] text-[#737373] hover:text-[#171717] cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            if (m.action?.type !== 'open_ticket_form') return;
                            setTicketSubject(m.action.suggestedSubject ?? 'Support request');
                            setTicketError(null);
                            setMessages((prev) =>
                              prev.map((item) =>
                                item.id === m.id ? { ...item, ticketOpen: true } : item,
                              ),
                            );
                          }}
                          className="inline-flex items-center gap-1.5 rounded-[7px] bg-[#D8EC36] px-3 py-1.5 text-[12px] font-semibold text-[#181a15] transition-colors hover:bg-[#cbe028] cursor-pointer"
                        >
                          <Ticket className="h-3.5 w-3.5" strokeWidth={2} />
                          <span>{m.action.label}</span>
                        </button>
                      )}
                    </div>
                  )}
                  {m.action && m.action.type === 'domain_suggestions' && (
                    <div className="mt-2.5 space-y-1.5">
                      {m.action.domains.map((dom) => {
                        const isAdded = (m.addedSuggestions ?? []).includes(dom.domainName);
                        return (
                          <div
                            key={dom.domainName}
                            className="flex items-center justify-between gap-2 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-2.5 py-1.5"
                          >
                            <div className="min-w-0">
                              <div className="truncate text-[12px] font-semibold text-[#171717]">
                                {dom.displayName}
                              </div>
                              <div className="text-[11px] text-[#737373]">
                                ${(dom.unitPriceMinor / 100).toFixed(2)} · {dom.years} yr
                                {dom.years > 1 ? 's' : ''}
                              </div>
                            </div>
                            {isAdded ? (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-[6px] bg-[#ecfccb] px-2 py-1 text-[11px] font-semibold text-[#3f6212]">
                                <Check className="h-3 w-3" strokeWidth={2.2} />
                                Added
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  addToCart({ ...dom, autoRenew: true });
                                  setMessages((prev) =>
                                    prev.map((item) =>
                                      item.id === m.id
                                        ? {
                                            ...item,
                                            addedSuggestions: [
                                              ...(item.addedSuggestions ?? []),
                                              dom.domainName,
                                            ],
                                          }
                                        : item,
                                    ),
                                  );
                                }}
                                className="inline-flex shrink-0 items-center gap-1 rounded-[6px] bg-[#D8EC36] px-2 py-1 text-[11px] font-semibold text-[#181a15] hover:bg-[#cbe028] cursor-pointer"
                              >
                                <ShoppingCart className="h-3 w-3" strokeWidth={2} />
                                Add
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {m.role === 'assistant' && m.id !== 'welcome' && (
                    <div className="mt-2 flex items-center justify-end gap-1 border-t border-[#f4f4f5] pt-1.5">
                      <button
                        type="button"
                        aria-label="Helpful"
                        onClick={() => recordFeedback(m.id, true)}
                        className={`rounded p-1 transition-colors cursor-pointer ${
                          m.feedback === 'up'
                            ? 'bg-[#ecfccb] text-[#3f6212]'
                            : 'text-[#a3a3a3] hover:text-[#525252]'
                        }`}
                      >
                        <ThumbsUp className="h-3 w-3" strokeWidth={2} />
                      </button>
                      <button
                        type="button"
                        aria-label="Not helpful"
                        onClick={() => recordFeedback(m.id, false)}
                        className={`rounded p-1 transition-colors cursor-pointer ${
                          m.feedback === 'down'
                            ? 'bg-[#fee2e2] text-[#dc2626]'
                            : 'text-[#a3a3a3] hover:text-[#525252]'
                        }`}
                      >
                        <ThumbsDown className="h-3 w-3" strokeWidth={2} />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {sending && (
              <div className="flex items-start">
                <div className="rounded-[12px] bg-[#f4f4f2] px-3.5 py-2 text-[12.5px] text-[#737373]">
                  Thinking…
                </div>
              </div>
            )}
          </div>

          {/* Quick Suggestion Chips */}
          {suggestions.length > 0 && (
            <div className="flex flex-wrap gap-1.5 bg-white px-4 pb-2 pt-1">
              {suggestions.slice(0, 3).map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={sending}
                  onClick={() => void sendMessage(s)}
                  className="rounded-full border border-[#e5e5e5] bg-[#fafafa] px-2.5 py-1 text-[11.5px] font-medium text-[#171717] transition-colors hover:bg-[#f4f9ec] disabled:opacity-50 cursor-pointer"
                >
                  {s}
                </button>
              ))}
            </div>
          )}

          {/* Input Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
            className="flex items-center gap-2 border-t border-[#f0f0f0] bg-white p-3"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask anything (e.g. How to buy a domain?)"
              aria-label="Ask Zoiko Assistant"
              className="h-9 flex-1 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-3 text-[13px] text-[#171717] placeholder:text-[#737373] focus:border-[#181a15] focus:bg-white focus:outline-none"
            />
            <button
              type="button"
              onClick={toggleVoiceInput}
              aria-label={listening ? 'Stop voice input' : 'Voice input'}
              title={listening ? 'Listening… click to stop' : 'Speak your question'}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border transition-colors cursor-pointer ${
                listening
                  ? 'border-[#dc2626] bg-[#fee2e2] text-[#dc2626]'
                  : 'border-[#e5e5e5] bg-[#fafafa] text-[#525252] hover:bg-[#f4f4f5] hover:text-[#171717]'
              }`}
            >
              {listening ? (
                <MicOff className="h-4 w-4" strokeWidth={2} />
              ) : (
                <Mic className="h-4 w-4" strokeWidth={2} />
              )}
            </button>
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label="Send message"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#D8EC36] text-[#181a15] transition-colors hover:bg-[#cbe028] disabled:opacity-50 cursor-pointer"
            >
              <Send className="h-4 w-4" strokeWidth={2} />
            </button>
          </form>
        </section>
      )}

      {/* Floating Launcher Row (only shown when chat is closed) */}
      {!open && (
        <div className="flex items-center gap-2.5">
          {showTeaser && (
            <div className="flex items-center gap-2 rounded-full border border-[#e5e5e5] bg-white py-2 pl-3.5 pr-2 text-[13px] font-medium text-[#171717] shadow-[0_8px_24px_rgba(24,26,21,0.12)]">
              <button
                type="button"
                onClick={() => setOpen(true)}
                className="text-left hover:opacity-80 cursor-pointer"
              >
                Hi! I&apos;m here to help you
              </button>
              <button
                type="button"
                aria-label="Dismiss chat greeting"
                onClick={() => {
                  setShowTeaser(false);
                  try {
                    sessionStorage.setItem(TEASER_DISMISSED_KEY, '1');
                  } catch {
                    // Ignore storage errors
                  }
                }}
                className="flex h-5 w-5 items-center justify-center rounded-full text-[#737373] transition-colors hover:bg-[#f4f4f5] hover:text-[#171717] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Open support chat"
            aria-expanded={false}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#D8EC36] text-[#181a15] shadow-[0_8px_24px_rgba(24,26,21,0.22)] ring-2 ring-[#181a15]/10 transition-transform hover:scale-105 hover:bg-[#cbe028] active:scale-95 cursor-pointer"
          >
            <ZoikoMark className="h-6 w-6" />
          </button>
        </div>
      )}
    </div>
  );
}
