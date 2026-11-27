import type { ReactNode } from "react";

interface MarkdownProps {
  content: string;
  className?: string;
}

function renderInline(text: string): ReactNode[] {
  const pattern =
    /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*|\[[^\]]+\]\([^)]+\))/g;
  const parts = text.split(pattern).filter((part) => part !== "");
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={index} className="font-semibold text-ink">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={index}
          className="rounded bg-elevated px-1.5 py-0.5 font-mono text-[0.86em] text-ink"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("*") && part.endsWith("*")) {
      return (
        <em key={index} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    const link = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (link) {
      const href = /^(https?:|mailto:)/i.test(link[2]) ? link[2] : "#";
      return (
        <a
          key={index}
          href={href}
          target="_blank"
          rel="noreferrer"
          className="text-brand underline decoration-brand/40 underline-offset-2 hover:decoration-brand"
        >
          {link[1]}
        </a>
      );
    }
    return <span key={index}>{part}</span>;
  });
}

export function Markdown({ content, className = "" }: MarkdownProps) {
  if (!content?.trim()) return null;

  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();

    if (!trimmed) {
      index += 1;
      continue;
    }

    if (/^```/.test(trimmed)) {
      const code: string[] = [];
      index += 1;
      while (index < lines.length && !/^```/.test(lines[index].trim())) {
        code.push(lines[index]);
        index += 1;
      }
      index += 1;
      blocks.push(
        <pre
          key={`code-${index}`}
          className="my-3 overflow-x-auto rounded-md border border-line bg-[#161616] p-3 font-mono text-[13px] leading-relaxed text-ink-secondary"
        >
          <code>{code.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    if (/^#{1,6}\s/.test(trimmed)) {
      const level = trimmed.match(/^#+/)?.[0].length ?? 1;
      const text = trimmed.replace(/^#+\s*/, "");
      if (level <= 2) {
        blocks.push(
          <h3
            key={`h-${index}`}
            className="mt-5 mb-2 text-[17px] font-semibold tracking-tight text-ink first:mt-0"
          >
            {renderInline(text)}
          </h3>,
        );
      } else {
        blocks.push(
          <h4
            key={`h-${index}`}
            className="mt-4 mb-1.5 text-[15px] font-semibold text-ink first:mt-0"
          >
            {renderInline(text)}
          </h4>,
        );
      }
      index += 1;
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      blocks.push(
        <blockquote
          key={`q-${index}`}
          className="my-3 border-l-2 border-line pl-3 text-[15px] italic text-ink-secondary"
        >
          {renderInline(trimmed.replace(/^>\s?/, ""))}
        </blockquote>,
      );
      index += 1;
      continue;
    }

    if (/^([-*+]|\d+[.)])\s+/.test(trimmed)) {
      const ordered = /^\d+[.)]\s+/.test(trimmed);
      const items: string[] = [];
      while (
        index < lines.length &&
        /^([-*+]|\d+[.)])\s+/.test(lines[index].trim())
      ) {
        items.push(lines[index].trim().replace(/^([-*+]|\d+[.)])\s+/, ""));
        index += 1;
      }
      const listClass =
        "my-2 space-y-1.5 pl-5 text-[15px] leading-relaxed text-ink-secondary";
      blocks.push(
        ordered ? (
          <ol key={`ol-${index}`} className={`${listClass} list-decimal`}>
            {items.map((item, itemIndex) => (
              <li key={itemIndex} className="pl-0.5 marker:text-ink-muted">
                {renderInline(item)}
              </li>
            ))}
          </ol>
        ) : (
          <ul key={`ul-${index}`} className={`${listClass} list-disc`}>
            {items.map((item, itemIndex) => (
              <li key={itemIndex} className="pl-0.5 marker:text-ink-muted">
                {renderInline(item)}
              </li>
            ))}
          </ul>
        ),
      );
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${index}`} className="my-5 border-line" />);
      index += 1;
      continue;
    }

    const paragraph: string[] = [];
    while (
      index < lines.length &&
      lines[index].trim() &&
      !/^(#{1,6}\s|>\s?|```|([-*+]|\d+[.)])\s+)/.test(lines[index].trim())
    ) {
      paragraph.push(lines[index].trim());
      index += 1;
    }
    blocks.push(
      <p
        key={`p-${index}`}
        className="my-2 text-[15px] leading-[1.7] text-ink-secondary"
      >
        {renderInline(paragraph.join(" "))}
      </p>,
    );
  }

  return <div className={className}>{blocks}</div>;
}
