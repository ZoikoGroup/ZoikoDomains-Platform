'use client';

import React, { useEffect, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { isBuilderHref, openBuilderWindow } from '@/lib/builder-window';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Copy,
  MessageCircle,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  ShoppingCart,
  Sparkles,
  Ticket,
  Volume2,
  VolumeX,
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

const SLASH_COMMANDS = [
  { cmd: '/search', desc: 'Find & register domains', query: 'How do I buy a domain?' },
  { cmd: '/audit', desc: 'Run domain health & security check', query: 'Audit my domains' },
  { cmd: '/dns', desc: 'DNS records & templates', query: 'Set up DNS or email' },
  { cmd: '/transfers', desc: 'Transfer domains & EPP auth code', query: 'How do transfers work?' },
  { cmd: '/renewals', desc: 'Check renewals & auto-renew', query: 'Check renewals' },
  { cmd: '/billing', desc: 'Orders & PDF invoices', query: 'View my invoices' },
  { cmd: '/inr', desc: 'Convert .com price to INR', query: 'How much is .com in INR?' },
  { cmd: '/ticket', desc: 'Create a support ticket', query: 'Create a support ticket' },
  { cmd: '/bug', desc: 'Report an issue or bug', query: 'Create a support ticket' },
];

function renderInlineFormatting(line: string): React.ReactNode[] {
  const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-black/5 px-1 py-0.5 font-mono text-[11.5px] dark:bg-white/10"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function renderChatText(text: string): React.ReactNode {
  const lines = text.split('\n');
  if (lines.length === 1) {
    return <p dir="auto">{renderInlineFormatting(lines[0] ?? '')}</p>;
  }
  return (
    <div dir="auto" className="space-y-1">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (trimmed.startsWith('- ') || trimmed.startsWith('• ')) {
          return (
            <div key={i} className="flex items-start gap-1.5 pl-1">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#84d100]" />
              <span>{renderInlineFormatting(trimmed.slice(2))}</span>
            </div>
          );
        }
        return <p key={i}>{renderInlineFormatting(line)}</p>;
      })}
    </div>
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
  const [alerts, setAlerts] = useState<string[]>([]);
  const [authenticated, setAuthenticated] = useState(false);
  const [copiedTranscript, setCopiedTranscript] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const redirectTimerRef = useRef<number | null>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const historyLoadedRef = useRef(false);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const speakTimerRef = useRef<number | null>(null);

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

  // Load cross-device saved chat history only when chat is opened
  useEffect(() => {
    if (!open || historyLoadedRef.current) {
      return;
    }
    historyLoadedRef.current = true;
    let active = true;
    void fetch(`${API_BASE}/support/chat/history`, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { authenticated?: boolean; messages?: ChatMessage[]; alerts?: string[] } | null) => {
        if (!active || !data?.authenticated) {
          return;
        }
        setAuthenticated(true);
        if (Array.isArray(data.alerts) && data.alerts.length > 0) {
          setAlerts(data.alerts);
        }
        if (Array.isArray(data.messages) && data.messages.length > 0) {
          setMessages([
            WELCOME_MESSAGE,
            ...data.messages.map((m) => ({ ...m, redirecting: false })),
          ]);
        }
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, [open]);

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

  // Clicking anywhere else on the page closes the chat.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const root = rootRef.current;
      if (root && e.target instanceof Node && !root.contains(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  const prevMessageCountRef = useRef(0);
  useEffect(() => {
    const list = listRef.current;
    if (!open || !list) return;
    const last = messages[messages.length - 1];
    const grew = messages.length > prevMessageCountRef.current;
    const wasOpenWithMessages = prevMessageCountRef.current > 0;
    prevMessageCountRef.current = messages.length;
    if (grew && wasOpenWithMessages && last?.role === 'assistant') {
      // A new reply: show it from its first line so the user reads it from the start.
      const el = list.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(last.id)}"]`);
      if (el) {
        el.scrollIntoView({ block: 'start' });
        return;
      }
    }
    list.scrollTop = list.scrollHeight;
  }, [open, messages]);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) {
        window.clearTimeout(redirectTimerRef.current);
      }
    };
  }, []);

  // Keep admin workspace and auth screens free of the floating chatbot
  if (
    pathname.startsWith('/admin') ||
    pathname === '/login' ||
    pathname === '/signup' ||
    pathname === '/forgot-password' ||
    pathname === '/reset-password'
  ) {
    return null;
  }

  function copyTranscript() {
    const text = messages
      .map((m) => `${m.role === 'user' ? 'You' : 'Zoiko Assistant'}: ${m.text}`)
      .join('\n\n');
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedTranscript(true);
      window.setTimeout(() => setCopiedTranscript(false), 1800);
    });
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
    void fetch(`${API_BASE}/support/chat/history`, {
      method: 'DELETE',
      credentials: 'include',
    }).catch(() => undefined);
  }

  function voiceNote(text: string) {
    setMessages((prev) => [...prev, { id: `voice-${Date.now()}`, role: 'assistant', text }]);
  }

  /** Record from the mic and send to the server for transcription (works in Brave and any browser with a microphone). */
  async function startRecordedVoice() {
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      voiceNote('Voice input is not supported in this browser. Please type your question below.');
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      voiceNote('Microphone permission was blocked. Please allow microphone access in your browser address bar and try again.');
      return;
    }
    const mimeType = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => MediaRecorder.isTypeSupported(m));
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    const autoStop = window.setTimeout(() => {
      if (recorder.state !== 'inactive') recorder.stop();
    }, 30_000);
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    recorder.onstop = async () => {
      window.clearTimeout(autoStop);
      stream.getTracks().forEach((t) => t.stop());
      recorderRef.current = null;
      setListening(false);
      const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
      if (blob.size < 1500) {
        voiceNote('I did not hear anything. Please tap the microphone, speak, then tap it again to stop.');
        return;
      }
      setTranscribing(true);
      try {
        const buf = new Uint8Array(await blob.arrayBuffer());
        let bin = '';
        for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        const res = await fetch(`${API_BASE}/support/chat/transcribe`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audio: btoa(bin), mimeType: blob.type }),
        });
        const data = (await res.json().catch(() => ({}))) as { text?: string; detail?: string };
        if (!res.ok) throw new Error(data.detail || 'Could not understand the recording.');
        if (data.text?.trim()) setInput(data.text.trim());
        else voiceNote('I could not make out any words. Please try again, speaking a little closer to the microphone.');
      } catch (err) {
        voiceNote(err instanceof Error ? err.message : 'Could not understand the recording. Please type your question.');
      } finally {
        setTranscribing(false);
      }
    };
    recorderRef.current = recorder;
    recorder.start();
    setListening(true);
  }

  function toggleVoiceInput() {
    if (transcribing) return;
    if (listening && recorderRef.current) {
      recorderRef.current.stop();
      return;
    }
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
    const isBrave = Boolean((navigator as unknown as { brave?: unknown }).brave);
    if (!SpeechRec || isBrave) {
      void startRecordedVoice();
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
        if (code === 'network' || code === 'service-not-allowed') {
          void startRecordedVoice();
          return;
        }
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

  function toggleSpeakMessage(msgId: string, rawText: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const synth = window.speechSynthesis;
    if (speakTimerRef.current) {
      window.clearTimeout(speakTimerRef.current);
      speakTimerRef.current = null;
    }
    if (speakingMsgId === msgId) {
      synth.cancel();
      utteranceRef.current = null;
      setSpeakingMsgId(null);
      return;
    }

    const startSpeaking = () => {
      const cleanText = rawText
        .replace(/\*\*/g, '')
        .replace(/`/g, '')
        .replace(/\n+/g, '. ');
      const utter = new SpeechSynthesisUtterance(cleanText);
      utter.volume = 1;
      utter.rate = 1;
      utter.pitch = 1;
      const voices = synth.getVoices();
      const preferred =
        voices.find((v) => v.lang.toLowerCase().startsWith('en') && v.localService) ??
        voices.find((v) => v.lang.toLowerCase().startsWith('en')) ??
        voices[0];
      if (preferred) {
        utter.voice = preferred;
        utter.lang = preferred.lang;
      } else {
        utter.lang = 'en-US';
      }
      utter.onend = () => {
        utteranceRef.current = null;
        setSpeakingMsgId(null);
      };
      utter.onerror = () => {
        utteranceRef.current = null;
        setSpeakingMsgId(null);
      };
      utteranceRef.current = utter;
      setSpeakingMsgId(msgId);
      if (synth.paused) synth.resume();
      synth.speak(utter);
    };

    if (synth.speaking || synth.pending) {
      synth.cancel();
      speakTimerRef.current = window.setTimeout(startSpeaking, 60);
    } else {
      startSpeaking();
    }
  }

  function recordFeedback(messageId: string, helpful: boolean) {
    const wanted = helpful ? 'up' : 'down';
    // Tapping the same thumb again takes the feedback back.
    const current = messages.find((m) => m.id === messageId)?.feedback;
    const clearing = current === wanted;
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId) return m;
        if (clearing) {
          const { feedback: _removed, ...rest } = m;
          return rest;
        }
        return { ...m, feedback: wanted };
      }),
    );
    void fetch(`${API_BASE}/support/chat/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ messageId, helpful: clearing ? null : helpful }),
    }).catch(() => undefined);
  }

  function navigateTo(href: string) {
    if (redirectTimerRef.current) {
      window.clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = null;
    }
    if (isBuilderHref(href)) {
      openBuilderWindow(href);
      return;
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
        messageId?: string;
      };

      try {
        const controller = new AbortController();
        const timeoutId = window.setTimeout(() => controller.abort(), 12_000);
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
        const isPortalPath = /^\/(overview|domains(?!\/search)|dns-security|transfers|renewals|account|billing|cart|checkout|support|admin|bulk|email|connections|notifications)\b/.test(
          pathname,
        );
        data = buildChatbotReply({
          message: trimmed,
          currentPath: pathname,
          authenticated: authenticated || isPortalPath,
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

      let autoAddedToCart = false;
      if (data.action?.type === 'add_to_cart' && data.action.autoAdd) {
        addToCart({
          ...data.action.domain,
          autoRenew: true,
          selectedAddons: ['whois_privacy'],
        });
        autoAddedToCart = true;
      }

      const botMsgId = data.messageId || `b-${Date.now()}`;
      const botMsg: ChatMessage = {
        id: botMsgId,
        role: 'assistant',
        text: data.reply,
        action: data.action,
        addedToCart: autoAddedToCart,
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
    <div ref={rootRef} className="zoiko-chatbot-root fixed bottom-4 right-4 z-40 flex flex-col items-end gap-3 sm:bottom-5 sm:right-5">
      {open && (
        <section
          role="dialog"
          aria-label="Zoiko Domains Assistant"
          className="flex max-h-[calc((100vh-9.5rem)/var(--ui-zoom,1))] w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-[20px] border border-[#e2e5dc] bg-white shadow-[0_24px_60px_rgba(20,26,16,0.22)] dark:border-[#2a3122] dark:bg-[#141710] dark:shadow-[0_24px_60px_rgba(0,0,0,0.55)] sm:w-[320px]"
        >
          {/* Header with AI Grille */}
          <div className="relative flex shrink-0 items-center justify-between gap-3 overflow-hidden bg-gradient-to-r from-[#12160d] via-[#1a2113] to-[#232d18] px-3.5 py-1.5 text-white">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 opacity-65"
              style={{
                backgroundImage:
                  'radial-gradient(rgba(216, 236, 54, 0.22) 1px, transparent 1px), radial-gradient(circle at 12% 50%, rgba(216, 236, 54, 0.18), transparent 45%)',
                backgroundSize: '10px 10px, 100% 100%',
              }}
            />
            <div className="relative flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#D8EC36] text-[#181a15] shadow-[0_0_16px_rgba(216,236,54,0.5)] ring-2 ring-[#D8EC36]/40">
                <Sparkles className="h-3.5 w-3.5" strokeWidth={2.3} />
              </span>
              <div>
                <div className="flex items-center gap-1.5 text-[14px] font-semibold leading-tight tracking-[-0.01em] text-white">
                  <span>Zoiko Assistant</span>
                  <span className="rounded-full border border-[#D8EC36]/35 bg-[#D8EC36]/15 px-1.5 py-0.5 text-[9.5px] font-bold tracking-wider text-[#D8EC36]">
                    AI
                  </span>
                </div>
              </div>
            </div>
            <div className="relative flex items-center gap-1">
              <button
                type="button"
                aria-label="Copy chat transcript"
                title={copiedTranscript ? 'Copied!' : 'Copy chat transcript'}
                onClick={copyTranscript}
                className="flex h-6 w-6 items-center justify-center rounded-full text-[#c8cdc2] transition-colors hover:bg-white/12 hover:text-white cursor-pointer"
              >
                {copiedTranscript ? (
                  <Check className="h-3.5 w-3.5 text-[#D8EC36]" strokeWidth={2.2} />
                ) : (
                  <Copy className="h-3.5 w-3.5" strokeWidth={2} />
                )}
              </button>
              <button
                type="button"
                aria-label="New chat"
                title="New chat"
                onClick={resetConversation}
                className="flex h-6 w-6 items-center justify-center rounded-full text-[#c8cdc2] transition-colors hover:bg-white/12 hover:text-white cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
              <button
                type="button"
                aria-label="Close chat"
                onClick={() => setOpen(false)}
                className="flex h-6 w-6 items-center justify-center rounded-full text-[#c8cdc2] transition-colors hover:bg-white/12 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" strokeWidth={2} />
              </button>
            </div>
          </div>

          {/* Proactive Expiry Reminders */}
          {alerts.length > 0 && (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#fde68a] bg-[#fffbeb] px-3.5 py-2 text-[11.5px] text-[#92400e] dark:border-[#78350f] dark:bg-[#291d07] dark:text-[#fcd34d]">
              <button
                type="button"
                onClick={() => navigateTo('/renewals')}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium hover:underline cursor-pointer"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#d97706] dark:text-[#fbbf24]" strokeWidth={2} />
                <span className="truncate">{alerts[0]}</span>
              </button>
              <button
                type="button"
                aria-label="Dismiss reminder"
                onClick={() => setAlerts([])}
                className="shrink-0 rounded p-0.5 text-[#b45309] hover:bg-[#fef3c7] dark:text-[#fbbf24] dark:hover:bg-[#451a03] cursor-pointer"
              >
                <X className="h-3 w-3" strokeWidth={2} />
              </button>
            </div>
          )}

          {/* Messages */}
          <div
            ref={listRef}
            className="min-h-0 flex-1 space-y-3.5 overflow-y-auto bg-[#f6f7f3] bg-[radial-gradient(rgba(101,163,13,0.1)_1px,transparent_1px)] [background-size:16px_16px] p-4 dark:bg-[#0e110b] dark:bg-[radial-gradient(rgba(216,236,54,0.08)_1px,transparent_1px)]"
          >
            {messages.map((m) => (
              <div
                key={m.id}
                data-msg-id={m.id}
                className={`flex items-end gap-2 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {m.role === 'assistant' && (
                  <span
                    aria-hidden="true"
                    className="mb-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#181a15] text-[10px] font-bold text-[#D8EC36] dark:bg-[#252b1d] dark:ring-1 dark:ring-[#D8EC36]/30"
                  >
                    Z
                  </span>
                )}
                <div
                  className={`max-w-[82%] px-3.5 py-2.5 text-[13px] leading-[19.5px] ${
                    m.role === 'user'
                      ? 'rounded-[16px] rounded-br-[4px] bg-[#D8EC36] font-medium text-[#181a15] shadow-[0_2px_6px_rgba(132,209,0,0.22)]'
                      : 'rounded-[16px] rounded-bl-[4px] border border-[#e6e8e0] bg-white text-[#171717] shadow-[0_1px_3px_rgba(0,0,0,0.05)] dark:border-[#2a3122] dark:bg-[#191d14] dark:text-[#eef2e6]'
                  }`}
                >
                  {renderChatText(m.text)}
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
                        <span className="text-[11px] text-[#737373] dark:text-[#9ca392]">Opening page…</span>
                      )}
                    </div>
                  )}
                  {m.action && m.action.type === 'add_to_cart' && (
                    <div className="mt-2.5 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {m.addedToCart ? (
                          <>
                            <span className="inline-flex items-center gap-1 rounded-[7px] bg-[#ecfccb] px-2.5 py-1.5 text-[12px] font-semibold text-[#3f6212] dark:bg-[#243610] dark:text-[#d8ec36]">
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
                        <div className="rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-2 dark:border-[#2a3122] dark:bg-[#12160e]">
                          <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wide text-[#737373] dark:text-[#9ca392]">
                            Recommended Bundles
                          </div>
                          <div className="space-y-1">
                            {m.action.bundles.map((b) =>
                              b.id === 'whois_privacy' ? (
                                <label
                                  key={b.id}
                                  className="flex cursor-pointer items-center justify-between gap-2 rounded-[6px] border border-[#eeeeee] bg-white px-2 py-1 text-[11.5px] dark:border-[#2c3324] dark:bg-[#1b2016]"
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
                                    <span className="truncate font-medium text-[#171717] dark:text-[#eef2e6]">
                                      {b.title}
                                    </span>
                                  </span>
                                  <span className="shrink-0 rounded-full bg-[#ecfccb] px-1.5 py-0.5 text-[10px] font-semibold text-[#3f6212] dark:bg-[#243610] dark:text-[#d8ec36]">
                                    {b.badge}
                                  </span>
                                </label>
                              ) : (
                                <a
                                  key={b.id}
                                  href={b.href ?? '/connections'}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex items-center justify-between gap-2 rounded-[6px] border border-[#eeeeee] bg-white px-2 py-1 text-[11.5px] hover:bg-[#f4f9ec] dark:border-[#2c3324] dark:bg-[#1b2016] dark:hover:bg-[#22291c]"
                                >
                                  <div className="min-w-0">
                                    <div className="truncate font-medium text-[#171717] dark:text-[#eef2e6]">
                                      {b.title}
                                    </div>
                                    <div className="truncate text-[10px] text-[#737373] dark:text-[#9ca392]">
                                      {b.subtitle}
                                    </div>
                                  </div>
                                  <span className="shrink-0 rounded-full bg-[#f4f4f5] px-1.5 py-0.5 text-[10px] font-semibold text-[#525252] dark:bg-[#272d20] dark:text-[#c7d0ba]">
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
                  {m.action && m.action.type === 'toggle_domain_setting' && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      {m.actionDoneText ? (
                        <span className="inline-flex items-center gap-1 rounded-[7px] bg-[#ecfccb] px-2.5 py-1.5 text-[12px] font-semibold text-[#3f6212] dark:bg-[#243610] dark:text-[#d8ec36]">
                          <Check className="h-3.5 w-3.5" strokeWidth={2.2} />
                          {m.actionDoneText}
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={m.actionBusy}
                          onClick={async () => {
                            if (m.action?.type !== 'toggle_domain_setting') return;
                            const { domainId, domainName, setting, nextValue } = m.action;
                            setMessages((prev) =>
                              prev.map((item) =>
                                item.id === m.id ? { ...item, actionBusy: true } : item,
                              ),
                            );
                            try {
                              await updateDomainSettings(domainId, { [setting]: nextValue });
                              const label =
                                setting === 'registrarLock'
                                  ? nextValue
                                    ? `Locked ${domainName}`
                                    : `Unlocked ${domainName}`
                                  : `WHOIS Privacy ${nextValue ? 'Enabled' : 'Disabled'} for ${domainName}`;
                              setMessages((prev) =>
                                prev.map((item) =>
                                  item.id === m.id
                                    ? { ...item, actionBusy: false, actionDoneText: label }
                                    : item,
                                ),
                              );
                            } catch {
                              setMessages((prev) =>
                                prev.map((item) =>
                                  item.id === m.id
                                    ? {
                                        ...item,
                                        actionBusy: false,
                                        actionDoneText: 'Unable to update — open My Domains',
                                      }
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
                  {m.action && m.action.type === 'toggle_autorenew' && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                      {m.actionDoneText ? (
                        <span className="inline-flex items-center gap-1 rounded-[7px] bg-[#ecfccb] px-2.5 py-1.5 text-[12px] font-semibold text-[#3f6212] dark:bg-[#243610] dark:text-[#d8ec36]">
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
                        <div className="inline-flex items-center gap-1.5 rounded-[7px] bg-[#ecfccb] px-2.5 py-1.5 text-[12px] font-semibold text-[#3f6212] dark:bg-[#243610] dark:text-[#d8ec36]">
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
                              const contextSummary = messages
                                .filter((msg) => msg.id !== 'welcome')
                                .slice(-4)
                                .map((msg) => `${msg.role === 'user' ? 'User' : 'Assistant'}: ${msg.text}`)
                                .join('\n');
                              const fullMessage = contextSummary
                                ? `${ticketBody.trim()}\n\n--- Recent Chat Context ---\n${contextSummary}`
                                : ticketBody.trim();
                              const res = await fetch(`${API_BASE}/support/tickets`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                credentials: 'include',
                                body: JSON.stringify({
                                  category: 'domains',
                                  subject: ticketSubject.trim(),
                                  message: fullMessage.slice(0, 3900),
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
                          className="mt-1 space-y-2 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-2.5 dark:border-[#2a3122] dark:bg-[#12160e]"
                        >
                          <input
                            type="text"
                            value={ticketSubject}
                            onChange={(e) => setTicketSubject(e.target.value)}
                            placeholder="Subject (e.g. DNS setup help)"
                            className="w-full rounded-[6px] border border-[#d4d4d8] bg-white px-2.5 py-1.5 text-[12px] text-[#171717] placeholder:text-[#737373] dark:border-[#323a29] dark:bg-[#191d14] dark:text-[#eef2e6] dark:placeholder:text-[#8c9482]"
                          />
                          <textarea
                            rows={2}
                            value={ticketBody}
                            onChange={(e) => setTicketBody(e.target.value)}
                            placeholder="Describe what you need help with (10+ chars)"
                            className="w-full rounded-[6px] border border-[#d4d4d8] bg-white px-2.5 py-1.5 text-[12px] text-[#171717] placeholder:text-[#737373] dark:border-[#323a29] dark:bg-[#191d14] dark:text-[#eef2e6] dark:placeholder:text-[#8c9482]"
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
                              className="text-[11.5px] text-[#737373] hover:text-[#171717] dark:text-[#9ca392] dark:hover:text-white cursor-pointer"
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
                            className="flex items-center justify-between gap-2 rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] px-2.5 py-1.5 dark:border-[#2a3122] dark:bg-[#12160e]"
                          >
                            <div className="min-w-0">
                              <div className="truncate text-[12px] font-semibold text-[#171717] dark:text-[#eef2e6]">
                                {dom.displayName}
                              </div>
                              <div className="text-[11px] text-[#737373] dark:text-[#9ca392]">
                                ${(dom.unitPriceMinor / 100).toFixed(2)} · {dom.years} yr
                                {dom.years > 1 ? 's' : ''}
                              </div>
                            </div>
                            {isAdded ? (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-[6px] bg-[#ecfccb] px-2 py-1 text-[11px] font-semibold text-[#3f6212] dark:bg-[#243610] dark:text-[#d8ec36]">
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
                    <div className="mt-1 flex items-center justify-end gap-0.5 border-t border-[#f4f4f5] pt-0.5 dark:border-[#262c1f]">
                      <button
                        type="button"
                        aria-label={speakingMsgId === m.id ? 'Stop reading' : 'Read aloud'}
                        title={speakingMsgId === m.id ? 'Stop reading' : 'Read aloud'}
                        onClick={() => toggleSpeakMessage(m.id, m.text)}
                        className={`rounded p-1 transition-colors cursor-pointer ${
                          speakingMsgId === m.id
                            ? 'bg-[#ecfccb] text-[#3f6212] dark:bg-[#243610] dark:text-[#d8ec36]'
                            : 'text-[#a3a3a3] hover:text-[#525252] dark:text-[#78806f] dark:hover:text-[#d4dcc9]'
                        }`}
                      >
                        {speakingMsgId === m.id ? (
                          <VolumeX className="h-3 w-3" strokeWidth={2} />
                        ) : (
                          <Volume2 className="h-3 w-3" strokeWidth={2} />
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label="Copy reply"
                        title={copiedMsgId === m.id ? 'Copied!' : 'Copy reply'}
                        onClick={() => {
                          if (navigator.clipboard?.writeText) {
                            void navigator.clipboard.writeText(m.text);
                          }
                          setCopiedMsgId(m.id);
                          window.setTimeout(() => {
                            setCopiedMsgId((cur) => (cur === m.id ? null : cur));
                          }, 1500);
                        }}
                        className="rounded p-1 text-[#a3a3a3] transition-colors hover:text-[#525252] dark:text-[#78806f] dark:hover:text-[#d4dcc9] cursor-pointer"
                      >
                        {copiedMsgId === m.id ? (
                          <Check className="h-3 w-3 text-[#65a30d]" strokeWidth={2.2} />
                        ) : (
                          <Copy className="h-3 w-3" strokeWidth={2} />
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {sending && (
              <div className="flex items-end gap-2">
                <span
                  aria-hidden="true"
                  className="mb-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#181a15] text-[10px] font-bold text-[#D8EC36] dark:bg-[#252b1d] dark:ring-1 dark:ring-[#D8EC36]/30"
                >
                  Z
                </span>
                <div className="flex items-center gap-1.5 rounded-[16px] rounded-bl-[4px] border border-[#e6e8e0] bg-white px-4 py-3 shadow-[0_1px_3px_rgba(0,0,0,0.05)] dark:border-[#2a3122] dark:bg-[#191d14]">
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#84d100] [animation-delay:-0.2s]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#84d100] [animation-delay:-0.1s]" />
                  <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#84d100]" />
                </div>
              </div>
            )}
          </div>

          {/* Quick Suggestion Chips */}
          {suggestions.length > 0 && (
            <div className="flex shrink-0 flex-nowrap gap-1 overflow-hidden border-t border-[#eceee7] bg-white px-3 py-1 dark:border-[#262c1f] dark:bg-[#141710]">
              {suggestions.slice(0, 2).map((s) => (
                <button
                  key={s}
                  type="button"
                  disabled={sending}
                  onClick={() => void sendMessage(s)}
                  className="min-w-0 truncate rounded-full border border-[#e2e5dc] bg-[#f8f9f5] px-2 py-0.5 text-[10.5px] font-medium text-[#1c2415] transition-colors hover:border-[#b7d93b] hover:bg-[#eef7cc] disabled:opacity-50 dark:border-[#2c3324] dark:bg-[#1c2117] dark:text-[#e4eadb] dark:hover:border-[#84d100] dark:hover:bg-[#252d1c] cursor-pointer"
                >
                  {s}
                </button>
              ))}
            </div>
          )}

          {/* Slash Command Menu */}
          {input.startsWith('/') && (
            <div className="max-h-40 shrink-0 overflow-y-auto border-t border-[#eceee7] bg-white px-2 py-1.5 dark:border-[#262c1f] dark:bg-[#141710]">
              <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-[#737373] dark:text-[#9ca392]">
                Quick Commands
              </div>
              {SLASH_COMMANDS.filter((c) => c.cmd.startsWith(input.trim().toLowerCase())).map((c) => (
                <button
                  key={c.cmd}
                  type="button"
                  onClick={() => {
                    setInput('');
                    void sendMessage(c.query);
                  }}
                  className="flex w-full items-center justify-between gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[12px] hover:bg-[#f4f9ec] dark:hover:bg-[#1f2618] cursor-pointer"
                >
                  <span className="font-mono font-semibold text-[#4d7c0f] dark:text-[#D8EC36]">{c.cmd}</span>
                  <span className="truncate text-[11px] text-[#525252] dark:text-[#9ca392]">{c.desc}</span>
                </button>
              ))}
            </div>
          )}

          {/* Input Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const trimmedSlash = input.trim().toLowerCase();
              const matchedCmd = SLASH_COMMANDS.find((c) => c.cmd === trimmedSlash);
              if (matchedCmd) {
                setInput('');
                void sendMessage(matchedCmd.query);
                return;
              }
              void sendMessage(input);
            }}
            className="shrink-0 border-t border-[#eceee7] bg-white px-3 py-1 dark:border-[#262c1f] dark:bg-[#141710]"
          >
            <div className="flex items-center gap-1.5 rounded-[12px] border border-[#dfe3d8] bg-[#f8f9f5] p-1 transition-all focus-within:border-[#84d100] focus-within:bg-white focus-within:ring-2 focus-within:ring-[#D8EC36]/35 dark:border-[#2c3324] dark:bg-[#1a1f15] dark:focus-within:border-[#84d100] dark:focus-within:bg-[#1f2519]">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={transcribing ? 'Transcribing…' : listening ? 'Listening… tap the mic again when done' : 'Ask anything…'}
                aria-label="Ask Zoiko Assistant"
                className="h-6 flex-1 bg-transparent px-2.5 text-[12.5px] text-[#171717] placeholder:text-[#737373] focus:outline-none dark:text-[#eef2e6] dark:placeholder:text-[#8c9482]"
              />
              <button
                type="button"
                onClick={toggleVoiceInput}
                aria-label={listening ? 'Stop voice input' : 'Voice input'}
                title={transcribing ? 'Transcribing…' : listening ? 'Listening… click to stop' : 'Speak your question'}
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] transition-colors cursor-pointer ${
                  listening
                    ? 'bg-[#fee2e2] text-[#dc2626] dark:bg-[#3f1616] dark:text-[#f87171]'
                    : 'text-[#525252] hover:bg-[#eceee7] hover:text-[#171717] dark:text-[#9ca392] dark:hover:bg-[#262c1f] dark:hover:text-white'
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
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[8px] bg-[#D8EC36] text-[#181a15] shadow-xs transition-colors hover:bg-[#cbe028] disabled:opacity-45 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" strokeWidth={2.2} />
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Floating Launcher Row (only shown when chat is closed) */}
      {!open && (
        <div className="flex items-center gap-2.5">
          {showTeaser && (
            <div className="hidden items-center gap-2 rounded-full border border-[#e5e5e5] bg-white py-2 pl-3.5 pr-2 text-[13px] font-medium text-[#171717] shadow-[0_8px_24px_rgba(24,26,21,0.12)] sm:flex dark:border-[#2c3324] dark:bg-[#191d14] dark:text-[#eef2e6] dark:shadow-[0_8px_24px_rgba(0,0,0,0.45)]">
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
                className="flex h-5 w-5 items-center justify-center rounded-full text-[#737373] transition-colors hover:bg-[#f4f4f5] hover:text-[#171717] dark:text-[#9ca392] dark:hover:bg-[#262c1f] dark:hover:text-white cursor-pointer"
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
            className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#D8EC36] text-[#181a15] shadow-[0_0_24px_rgba(216,236,54,0.45),0_8px_24px_rgba(24,26,21,0.24)] ring-2 ring-[#D8EC36]/60 transition-transform hover:scale-105 hover:bg-[#cbe028] active:scale-95 cursor-pointer"
          >
            <MessageCircle className="h-5 w-5" strokeWidth={2.25} />
            <span
              aria-hidden="true"
              className="absolute -top-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#181a15] text-[#D8EC36] ring-1 ring-[#D8EC36]"
            >
              <Sparkles className="h-2.5 w-2.5" strokeWidth={2.4} />
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
