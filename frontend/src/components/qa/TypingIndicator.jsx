import AskAiMark from "../AskAiMark";

export default function TypingIndicator() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Preparing response"
      className="inline-flex items-center gap-2.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2 dark:border-white/10 dark:bg-white/[0.04]"
    >
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-zinc-200 bg-zinc-100 text-zinc-900 dark:border-white/10 dark:bg-white/[0.04] dark:text-white">
        <AskAiMark size={16} active showDot />
      </span>
      <div className="flex items-center gap-1" aria-hidden="true">
        <span
          className="typing-dot h-1.5 w-1.5 rounded-full bg-zinc-500 dark:bg-gray-400"
          style={{ animationDelay: "0ms" }}
        />
        <span
          className="typing-dot h-1.5 w-1.5 rounded-full bg-zinc-500 dark:bg-gray-400"
          style={{ animationDelay: "150ms" }}
        />
        <span
          className="typing-dot h-1.5 w-1.5 rounded-full bg-zinc-500 dark:bg-gray-400"
          style={{ animationDelay: "300ms" }}
        />
      </div>
    </div>
  );
}
