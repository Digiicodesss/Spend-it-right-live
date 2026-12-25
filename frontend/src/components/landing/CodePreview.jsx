export default function CodePreview({ code, animKey, label }) {
  const lines = String(code || "").split("\n");

  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-zinc-800 bg-[#0D0D10] text-zinc-100">
      {label && (
        <div className="flex items-center justify-between gap-2 border-b border-zinc-800/90 px-4 py-2.5 text-[11px] text-zinc-400">
          <div className="flex min-w-0 items-center gap-2">
            <span className="h-2 w-2 shrink-0 rounded-full bg-zinc-700" />
            <span className="h-2 w-2 shrink-0 rounded-full bg-zinc-700" />
            <span className="h-2 w-2 shrink-0 rounded-full bg-zinc-700" />
            <span className="ml-2 truncate font-code text-zinc-300">{label}</span>
          </div>
          <span className="shrink-0 font-code text-[10px] uppercase tracking-wider text-zinc-500">
            JSON
          </span>
        </div>
      )}
      <pre
        key={animKey}
        className="font-code max-h-[380px] overflow-auto overscroll-x-contain p-4 text-xs leading-[1.65] text-zinc-300 sm:p-5 sm:text-[13px]"
      >
        {lines.map((line, idx) => (
          <div
            key={idx}
            className="code-line-reveal whitespace-pre-wrap break-words sm:whitespace-pre"
            style={{ animationDelay: `${Math.min(idx * 28, 360)}ms` }}
          >
            <span className="mr-4 inline-block w-5 select-none text-right text-zinc-600 tabular-nums">
              {idx + 1}
            </span>
            <span
              className="code-char-reveal"
              style={{ animationDelay: `${Math.min(idx * 28 + 40, 420)}ms` }}
            >
              {colorizeJsonLine(line)}
            </span>
          </div>
        ))}
      </pre>
    </div>
  );
}

function colorizeJsonLine(line) {
  const keyMatch = line.match(/^(\s*)("[^"]+")(\s*:\s*)(.*)$/);
  if (!keyMatch) {
    return <span className="text-zinc-400">{line}</span>;
  }
  const [, indent, key, colon, rest] = keyMatch;
  let valueClass = "text-zinc-300";
  const trimmed = rest.trim();
  if (/^"/.test(trimmed)) valueClass = "text-teal-300";
  else if (/^-?\d/.test(trimmed)) valueClass = "text-zinc-100";
  else if (/^(true|false|null)/.test(trimmed)) valueClass = "text-zinc-400 italic";

  return (
    <>
      <span>{indent}</span>
      <span className="text-zinc-300">{key}</span>
      <span className="text-zinc-600">{colon}</span>
      <span className={valueClass}>{rest}</span>
    </>
  );
}
