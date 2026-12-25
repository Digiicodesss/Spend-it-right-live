export default function AskAiMark({
  size = 16,
  active = false,
  showDot = false,
  className = "",
}) {
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />
        <path d="M8.5 11.5h7" />
        <path d="M8.5 14.5h4.25" />
      </svg>
      {showDot && (
        <span
          className={`absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full bg-blue-500 dark:bg-blue-400 ${
            active ? "animate-pulse" : ""
          }`}
        />
      )}
    </span>
  );
}
