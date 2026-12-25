import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Mic,
  MicOff,
  RotateCcw,
  Square,
  X,
} from "lucide-react";
import { askAssistant } from "../lib/api";
import { briefShortLabel, stripChannelIds } from "../utils/formatters";
import AskAiMark from "./AskAiMark";
import TypingIndicator from "./qa/TypingIndicator";
import AudioWaveform from "./qa/AudioWaveform";
import MarkdownRenderer from "./qa/MarkdownRenderer";

const STORAGE_KEY = "spend-it-right-qa-history";
const MAX_PERSISTED_MESSAGES = 30;
const PRESET_IDS = new Set(["sunscreen", "gaming_headset", "protein_snack"]);

function getSpeechRecognitionCtor() {
  if (typeof window === "undefined") return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function getPlanLabel(plan) {
  if (!plan?.brief) return "Current plan";
  if (plan.brief.brief_id && PRESET_IDS.has(plan.brief.brief_id)) {
    return briefShortLabel(plan.brief.brief_id);
  }
  return plan.brief.title || "Custom Brief";
}

export default function AskDrawer({ open, onClose, plan }) {
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState([]);
  const [isLoaded, setIsLoaded] = useState(false);

  const [isRequesting, setIsRequesting] = useState(false);
  const [activeError, setActiveError] = useState(null); // { message, retryPrompt, retryHistory }
  const [isListening, setIsListening] = useState(false);
  const [voiceError, setVoiceError] = useState(null);
  const [showJumpButton, setShowJumpButton] = useState(false);
  const [contextChangedLabel, setContextChangedLabel] = useState(null);

  const abortRef = useRef(null);
  const recognitionRef = useRef(null);
  const scrollContainerRef = useRef(null);
  const stickToBottomRef = useRef(true);
  const textareaRef = useRef(null);
  const nextIdRef = useRef(1);
  const lastPlanIdRef = useRef(null);

  const hasSpeechSupport = Boolean(getSpeechRecognitionCtor());
  const isPresetPlan = Boolean(plan?.brief?.brief_id && PRESET_IDS.has(plan.brief.brief_id));
  const currentPlanId = plan?.plan_id || plan?.brief?.brief_id || null;
  const currentPlanLabel = getPlanLabel(plan);

  const starterChips = useMemo(() => {
    const chips = [
      "Why were these creators picked?",
      "Which hard rules or caps triggered?",
    ];
    if (isPresetPlan) {
      chips.push("Compare this plan vs. Top-Followed");
    } else {
      chips.push("What is the worst-case view forecast and remaining budget?");
    }
    chips.push("How would cutting budget by 20% change picks?");
    return chips;
  }, [isPresetPlan]);

  // Hydrate persisted text history once (guarded by isLoaded so mount never wipes storage).
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const clean = parsed.slice(-MAX_PERSISTED_MESSAGES);
          setMessages(clean);
          const maxId = clean.reduce((acc, m) => Math.max(acc, Number(m.seq || 0)), 0);
          nextIdRef.current = maxId + 1;
        }
      }
    } catch {
      // ignore corrupted storage
    } finally {
      setIsLoaded(true);
    }
  }, []);

  // Persist last 30 text messages safely (no base64/media).
  useEffect(() => {
    if (!isLoaded) return;
    try {
      const clean = messages
        .slice(-MAX_PERSISTED_MESSAGES)
        .map(({ fading: _f, ...rest }) => rest);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // ignore quota errors
    }
  }, [messages, isLoaded]);

  // Subtle context-changed banner when active plan switches while conversation exists.
  useEffect(() => {
    if (!currentPlanId) return;
    if (lastPlanIdRef.current && lastPlanIdRef.current !== currentPlanId) {
      if (messages.length > 0) {
        setContextChangedLabel(currentPlanLabel);
      }
    }
    lastPlanIdRef.current = currentPlanId;
  }, [currentPlanId, currentPlanLabel, messages.length]);

  // Smooth auto-growing textarea up to 140px (no 56px clamp).
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [question]);

  const stopVoice = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    setIsListening(false);
  }, []);

  const handleStop = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setIsRequesting(false);
  }, []);

  // Teardown async resources cleanly on unmount.
  useEffect(() => {
    return () => {
      if (abortRef.current) abortRef.current.abort();
      stopVoice();
    };
  }, [stopVoice]);

  // Handle Escape close + mobile body scroll lock while drawer is open.
  useEffect(() => {
    if (!open) {
      stopVoice();
      setVoiceError(null);
      return undefined;
    }
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);

    let prevOverflow = null;
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      prevOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    return () => {
      window.removeEventListener("keydown", onKey);
      if (prevOverflow !== null) document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose, stopVoice]);

  // Smart scroll: always let the user scroll up freely; pause auto-scroll >120px from bottom.
  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom <= 120;
    stickToBottomRef.current = nearBottom;
    setShowJumpButton(!nearBottom && messages.length > 0);
  };

  const scrollToLatest = useCallback((behavior = "smooth") => {
    const el = scrollContainerRef.current;
    if (!el) return;
    stickToBottomRef.current = true;
    setShowJumpButton(false);
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  useEffect(() => {
    if (!open) return;
    if (stickToBottomRef.current) {
      const el = scrollContainerRef.current;
      if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
      setShowJumpButton(false);
    } else if (messages.length > 0) {
      setShowJumpButton(true);
    }
  }, [messages, isRequesting, open]);

  // Send message with explicit historyOverride so retry() never suffers stale closures.
  const sendMessage = useCallback(
    async (rawQ, historyOverride = null) => {
      const q = String(rawQ ?? "").trim();
      if (!q || !plan) return;

      stopVoice();
      setVoiceError(null);
      if (isRequesting) handleStop();

      setActiveError(null);
      setQuestion("");
      stickToBottomRef.current = true;
      setShowJumpButton(false);

      const baseHistory = historyOverride !== null ? historyOverride : messages;
      const userSeq = nextIdRef.current++;
      const nextHistory = [...baseHistory, { seq: userSeq, role: "user", text: q }];
      setMessages(nextHistory);

      const controller = new AbortController();
      abortRef.current = controller;
      setIsRequesting(true);

      try {
        const res = await askAssistant(
          {
            question: q,
            plan_json: plan,
            include_backtest: isPresetPlan,
          },
          { signal: controller.signal }
        );
        if (controller.signal.aborted) return;

        const cleanedAnswer = stripChannelIds(res?.answer || "");
        const refs = Array.isArray(res?.referenced_numbers)
          ? res.referenced_numbers.map((r) => stripChannelIds(String(r)))
          : [];

        const assistantSeq = nextIdRef.current++;
        setMessages((prev) => [
          ...prev,
          {
            seq: assistantSeq,
            role: "assistant",
            text: cleanedAnswer,
            referenced_numbers: refs,
            fading: true,
          },
        ]);
      } catch (err) {
        if (err?.name === "AbortError") return;
        setActiveError({
          message: err?.message || "Unable to reach Ask AI service.",
          retryPrompt: q,
          retryHistory: baseHistory,
        });
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setIsRequesting(false);
        }
      }
    },
    [messages, plan, isPresetPlan, isRequesting, stopVoice, handleStop]
  );

  const handleRetry = useCallback(() => {
    if (!activeError) return;
    const { retryPrompt, retryHistory } = activeError;
    sendMessage(retryPrompt, retryHistory);
  }, [activeError, sendMessage]);

  const handleToggleVoice = () => {
    setVoiceError(null);
    if (isListening) {
      stopVoice();
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceError("Voice dictation is not supported in this browser.");
      return;
    }

    try {
      const rec = new Ctor();
      rec.lang = "en-IN";
      rec.interimResults = true;
      rec.continuous = false;
      const baseText = question.trim() ? `${question.trim()} ` : "";

      rec.onresult = (event) => {
        let transcript = "";
        for (let i = 0; i < event.results.length; i += 1) {
          transcript += event.results[i][0].transcript;
        }
        setQuestion(`${baseText}${transcript}`.trimStart());
      };
      rec.onerror = (event) => {
        stopVoice();
        if (event?.error === "not-allowed") {
          setVoiceError("Microphone permission denied.");
        } else if (event?.error && event.error !== "no-speech" && event.error !== "aborted") {
          setVoiceError("Voice recognition error. Try typing instead.");
        }
      };
      rec.onend = () => stopVoice();

      recognitionRef.current = rec;
      setIsListening(true);
      rec.start();
    } catch {
      stopVoice();
      setVoiceError("Could not start microphone dictation.");
    }
  };

  const handleClearChat = () => {
    handleStop();
    stopVoice();
    setMessages([]);
    setActiveError(null);
    setVoiceError(null);
    setContextChangedLabel(null);
    setShowJumpButton(false);
    setQuestion("");
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (question.trim() && plan) {
        sendMessage(question);
      }
    }
  };

  if (!open) return null;

  const isEmpty = messages.length === 0 && !isRequesting && !activeError;

  return (
    <>
      {/* Backdrop overlay (closes drawer on click) */}
      <div
        aria-hidden="true"
        onClick={onClose}
        className="animate-fade-in fixed inset-0 z-30 bg-black/50 backdrop-blur-[1px] lg:bg-black/25"
      />

      <aside
        role="dialog"
        aria-label="Ask AI"
        className="animate-drawer-slide-in fixed inset-y-0 right-0 z-40 flex h-dvh w-full flex-col border-l border-zinc-200 bg-white transition-colors duration-150 sm:w-[420px] lg:w-[460px] dark:border-white/10 dark:bg-[#050814]"
      >
        {/* Header */}
        <div
          className="flex shrink-0 items-center justify-between border-b border-zinc-200 bg-white px-4 pb-3 sm:px-5 dark:border-white/10 dark:bg-[#060913]"
          style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top, 0px))" }}
        >
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-zinc-200 bg-zinc-100 text-zinc-900 dark:border-white/10 dark:bg-white/[0.04] dark:text-white">
              <AskAiMark size={16} active={isRequesting} showDot />
            </span>
            <div className="leading-tight">
              <h2 className="text-[14px] font-semibold tracking-tight text-zinc-900 dark:text-white">
                Ask AI
              </h2>
              <p className="text-[10.5px] text-zinc-500 dark:text-gray-400">
                Plan Q&amp;A · {currentPlanLabel}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {messages.length > 0 && (
              <button
                type="button"
                onClick={handleClearChat}
                className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 dark:text-gray-400 dark:hover:bg-white/[0.06] dark:hover:text-white"
                title="Clear chat"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Clear chat</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Ask AI"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 dark:text-gray-400 dark:hover:bg-white/[0.06] dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Plan-changed subtle indicator */}
        {contextChangedLabel && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-200 bg-zinc-50 px-4 py-1.5 text-[11px] text-zinc-600 dark:border-white/10 dark:bg-blue-950/40 dark:text-gray-300">
            <span>Context updated to <strong className="font-medium text-zinc-900 dark:text-white">{contextChangedLabel}</strong>.</span>
            <button
              type="button"
              onClick={handleClearChat}
              className="shrink-0 font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              Clear chat
            </button>
          </div>
        )}

        {/* Flex-column MessageList (scrolls freely even during generation) */}
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={scrollContainerRef}
            onScroll={handleScroll}
            className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-5"
          >
            {isEmpty ? (
              <div className="flex h-full flex-col items-center justify-center text-center">
                <span className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-100 text-zinc-900 dark:border-white/10 dark:bg-white/[0.04] dark:text-white">
                  <AskAiMark size={20} showDot />
                </span>
                <h3 className="text-[15px] font-semibold tracking-tight text-zinc-900 dark:text-white">
                  Ask about this plan
                </h3>
                <p className="mt-1 max-w-[270px] text-[12px] leading-relaxed text-zinc-500 dark:text-gray-400">
                  Answers use exact numbers from the active <strong className="font-medium text-zinc-700 dark:text-gray-200">{currentPlanLabel}</strong> allocation.
                </p>

                <div className="mt-6 flex w-full flex-col gap-2">
                  {starterChips.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      disabled={!plan}
                      onClick={() => sendMessage(chip)}
                      className="rounded-lg border border-zinc-200 bg-zinc-50/70 px-3.5 py-2.5 text-left text-[12.5px] text-zinc-700 transition hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.03] dark:text-gray-200 dark:hover:bg-white/[0.07] dark:hover:text-white"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {messages.map((m) => (
                  <div
                    key={m.seq}
                    className={`flex flex-col ${
                      m.role === "user" ? "animate-user-msg items-end" : "items-start"
                    }`}
                  >
                    {m.role === "user" ? (
                      <div className="max-w-[90%] break-words rounded-2xl rounded-br-sm border border-zinc-200 bg-zinc-100 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-zinc-900 sm:max-w-[85%] dark:border-blue-400/25 dark:bg-blue-600/20 dark:text-white">
                        {m.text}
                      </div>
                    ) : (
                      <div className="flex w-full max-w-[96%] items-start gap-2.5">
                        <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-zinc-100 text-zinc-900 dark:border-white/10 dark:bg-white/[0.04] dark:text-white">
                          <AskAiMark size={16} />
                        </span>
                        <div className="min-w-0 flex-1 break-words rounded-2xl rounded-bl-sm border border-zinc-200 bg-zinc-50/60 px-3.5 py-3 dark:border-white/10 dark:bg-white/[0.03]">
                          <MarkdownRenderer content={m.text} fading={Boolean(m.fading)} />

                          {(m.referenced_numbers || []).length > 0 && (
                            <div className="mt-2.5 flex flex-wrap items-center gap-1 border-t border-zinc-200/80 pt-2 dark:border-white/10">
                              {m.referenced_numbers.map((num, idx) => (
                                <span
                                  key={`${num}-${idx}`}
                                  className="rounded border border-zinc-200 bg-white px-1.5 py-0.5 font-sans text-[10.5px] font-medium text-zinc-700 tabular-nums dark:border-white/15 dark:bg-[#060913] dark:text-gray-300"
                                >
                                  {num}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))}

                {isRequesting && (
                  <div className="flex justify-start">
                    <TypingIndicator />
                  </div>
                )}

                {activeError && (
                  <div className="animate-panel-expand flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-[12px] text-rose-900 dark:border-rose-500/30 dark:bg-rose-950/40 dark:text-rose-200">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
                      <span>{activeError.message}</span>
                    </div>
                    <button
                      type="button"
                      onClick={handleRetry}
                      className="shrink-0 rounded-md border border-rose-300 bg-white px-2 py-0.5 text-[11px] font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-[#060913] dark:text-rose-300 dark:hover:bg-rose-950"
                    >
                      Retry
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {showJumpButton && (
            <button
              type="button"
              onClick={() => scrollToLatest("smooth")}
              className="animate-fade-in absolute bottom-3 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1 rounded-full border border-zinc-200 bg-white/95 px-3 py-1 text-[11px] font-medium text-zinc-700 shadow-sm backdrop-blur transition hover:bg-zinc-50 dark:border-white/15 dark:bg-[#060913]/95 dark:text-gray-200 dark:hover:bg-gray-800"
            >
              <ArrowDown className="h-3 w-3" />
              Jump to latest
            </button>
          )}
        </div>

        {/* Composer (never locked by error state) */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (isRequesting) handleStop();
            else sendMessage(question);
          }}
          className="shrink-0 border-t border-zinc-200 bg-white px-3 pt-3 sm:px-4 dark:border-white/10 dark:bg-[#060913]"
          style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom, 0px))" }}
        >
          {voiceError && (
            <p className="mb-1.5 text-[11px] font-medium text-rose-600 dark:text-rose-400">
              {voiceError}
            </p>
          )}

          <div className="rounded-xl border border-zinc-200 bg-white px-3.5 py-2 transition focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/30 dark:border-white/15 dark:bg-black/60">
            {isListening && (
              <div className="mb-1.5 flex items-center justify-between border-b border-zinc-100 pb-1.5 dark:border-white/10">
                <AudioWaveform active={isListening} />
                <span className="text-[11px] font-medium text-blue-600 dark:text-blue-400">
                  Listening…
                </span>
              </div>
            )}

            <div className="flex items-end gap-2">
              <textarea
                ref={textareaRef}
                rows={1}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={plan ? "Ask about this plan…" : "Load a plan first…"}
                disabled={!plan}
                className="max-h-[140px] flex-1 resize-none bg-transparent py-1 text-base leading-snug text-zinc-900 caret-zinc-900 placeholder:text-zinc-400 outline-none disabled:opacity-50 sm:text-sm dark:text-white dark:caret-white dark:placeholder:text-gray-500"
              />

              {hasSpeechSupport && (
                <button
                  type="button"
                  onClick={handleToggleVoice}
                  disabled={!plan}
                  title={isListening ? "Stop dictation" : "Voice input"}
                  aria-label={isListening ? "Stop dictation" : "Start voice input"}
                  className={`mb-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 disabled:opacity-40 ${
                    isListening
                      ? "bg-blue-50 text-blue-600 dark:bg-blue-500/20 dark:text-blue-400"
                      : "text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:text-gray-400 dark:hover:bg-white/[0.06] dark:hover:text-white"
                  }`}
                >
                  {isListening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                </button>
              )}

              <button
                type="submit"
                disabled={!plan || (!isRequesting && !question.trim())}
                title={isRequesting ? "Stop response" : "Send question"}
                aria-label={isRequesting ? "Stop response" : "Send question"}
                className={`mb-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/60 disabled:opacity-40 ${
                  isRequesting
                    ? "bg-rose-600 text-white hover:bg-rose-500"
                    : "bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-white dark:text-gray-900 dark:hover:bg-gray-100"
                }`}
              >
                {isRequesting ? (
                  <Square className="h-3 w-3 fill-current" />
                ) : (
                  <ArrowUp className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>
        </form>
      </aside>
    </>
  );
}
