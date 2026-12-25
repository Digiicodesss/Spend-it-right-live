import { Fragment, useState } from "react";
import { Check, Copy } from "lucide-react";

// Strict safe inline parser: NO dangerouslySetInnerHTML anywhere.
const INLINE_TOKEN_RE =
  /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
const LINK_RE = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/;

function CodeBlock({ lang, content }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors in restricted browsers
    }
  };

  return (
    <div className="max-w-full overflow-hidden rounded-lg border border-zinc-200 bg-zinc-950 dark:border-white/10 dark:bg-[#040711]">
      <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-1.5 text-[10.5px] text-zinc-400">
        <span className="font-mono uppercase tracking-wider">{lang || "code"}</span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy code"
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-zinc-300 transition hover:bg-zinc-800 hover:text-white"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              Copy
            </>
          )}
        </button>
      </div>
      <pre className="max-w-full overflow-x-auto overscroll-x-contain p-3 font-mono text-[11px] leading-relaxed text-zinc-100">
        <code>{content}</code>
      </pre>
    </div>
  );
}

function renderInline(text, keyPrefix) {
  const segments = String(text || "").split(INLINE_TOKEN_RE);
  return segments.map((seg, idx) => {
    if (!seg) return null;
    const k = `${keyPrefix}-${idx}`;

    if (seg.startsWith("`") && seg.endsWith("`") && seg.length >= 2) {
      return (
        <code
          key={k}
          className="rounded border border-zinc-200 bg-zinc-100 px-1 py-0.5 font-mono text-[11px] text-zinc-800 dark:border-white/15 dark:bg-white/[0.06] dark:text-gray-200"
        >
          {seg.slice(1, -1)}
        </code>
      );
    }

    if (seg.startsWith("**") && seg.endsWith("**") && seg.length >= 4) {
      return (
        <strong key={k} className="font-semibold text-zinc-900 dark:text-white">
          {seg.slice(2, -2)}
        </strong>
      );
    }

    if (seg.startsWith("*") && seg.endsWith("*") && seg.length >= 3) {
      return (
        <em key={k} className="italic">
          {seg.slice(1, -1)}
        </em>
      );
    }

    const linkMatch = seg.match(LINK_RE);
    if (linkMatch) {
      return (
        <a
          key={k}
          href={linkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-blue-600 underline decoration-blue-600/40 underline-offset-2 hover:decoration-blue-600 dark:text-blue-400 dark:decoration-blue-400/40"
        >
          {linkMatch[1]}
        </a>
      );
    }

    return <Fragment key={k}>{seg}</Fragment>;
  });
}

function isTableSeparator(line) {
  return /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line);
}

function splitTableRow(line) {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function looksNumeric(cellText) {
  return /^[₹+\-]?\s*[\d,]+(?:\.\d+)?(?:\s*[%×xKLCr])?$/i.test(cellText.trim());
}

function parseBlocks(markdown) {
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (/^\s*```/.test(line)) {
      const lang = line.trim().slice(3).trim();
      const buf = [];
      i += 1;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        buf.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push({ type: "code", lang, content: buf.join("\n") });
      continue;
    }

    // Markdown table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const header = splitTableRow(line);
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].trim() !== "" && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: "table", header, rows });
      continue;
    }

    // Heading
    const headingMatch = line.match(/^(#{1,4})\s+(.*)$/);
    if (headingMatch) {
      blocks.push({
        type: "heading",
        level: headingMatch[1].length,
        content: headingMatch[2],
      });
      i += 1;
      continue;
    }

    // Bullet list
    if (/^\s*[-*•]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    // Numbered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    if (line.trim() === "") {
      i += 1;
      continue;
    }

    const para = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^\s*(```|#{1,4}\s+|[-*•]\s+|\d+[.)]\s+)/.test(lines[i]) &&
      !(lines[i].includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      para.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: "p", content: para.join(" ") });
  }

  return blocks;
}

export default function MarkdownRenderer({ content, fading = false }) {
  const blocks = parseBlocks(content);

  return (
    <div
      className={`space-y-2.5 text-[12.5px] leading-relaxed text-zinc-800 dark:text-gray-200 ${
        fading ? "animate-msg-fade" : ""
      }`}
    >
      {blocks.map((block, bIdx) => {
        const key = `b-${bIdx}`;
        if (block.type === "heading") {
          const sizeClass =
            block.level === 1 ? "text-[14px] font-semibold" : "text-[13px] font-semibold";
          return (
            <div key={key} className={`${sizeClass} text-zinc-900 dark:text-white`}>
              {renderInline(block.content, key)}
            </div>
          );
        }

        if (block.type === "ul") {
          return (
            <ul key={key} className="list-disc space-y-1 pl-4 marker:text-zinc-400 dark:marker:text-gray-500">
              {block.items.map((item, idx) => (
                <li key={`${key}-${idx}`}>{renderInline(item, `${key}-${idx}`)}</li>
              ))}
            </ul>
          );
        }

        if (block.type === "ol") {
          return (
            <ol key={key} className="list-decimal space-y-1 pl-4 marker:text-zinc-400 dark:marker:text-gray-500">
              {block.items.map((item, idx) => (
                <li key={`${key}-${idx}`}>{renderInline(item, `${key}-${idx}`)}</li>
              ))}
            </ol>
          );
        }

        if (block.type === "code") {
          return <CodeBlock key={key} lang={block.lang} content={block.content} />;
        }

        if (block.type === "table") {
          return (
            <div
              key={key}
              className="max-w-full overflow-x-auto overscroll-x-contain rounded-md border border-zinc-200 dark:border-white/10"
            >
              <table className="w-full border-collapse text-left text-[11.5px]">
                <thead className="bg-zinc-100 text-[10.5px] font-medium uppercase tracking-wider text-zinc-600 dark:bg-white/[0.06] dark:text-gray-300">
                  <tr className="border-b border-zinc-200 dark:border-white/10">
                    {block.header.map((h, hIdx) => (
                      <th key={`${key}-h-${hIdx}`} className="px-2.5 py-1.5 whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200/80 dark:divide-white/10">
                  {block.rows.map((row, rIdx) => (
                    <tr key={`${key}-r-${rIdx}`}>
                      {row.map((cell, cIdx) => (
                        <td
                          key={`${key}-r-${rIdx}-c-${cIdx}`}
                          className={`px-2.5 py-1.5 ${
                            looksNumeric(cell) ? "text-right font-sans tabular-nums" : "text-left"
                          }`}
                        >
                          {renderInline(cell, `${key}-${rIdx}-${cIdx}`)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        return (
          <p key={key} className="whitespace-pre-wrap">
            {renderInline(block.content, key)}
          </p>
        );
      })}
    </div>
  );
}
