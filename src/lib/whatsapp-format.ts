export type WhatsAppInlineToken =
  | { type: "text"; value: string }
  | { type: "bold"; children: WhatsAppInlineToken[] }
  | { type: "italic"; children: WhatsAppInlineToken[] }
  | { type: "strike"; children: WhatsAppInlineToken[] }
  | { type: "code"; value: string }
  | { type: "mono"; value: string };

export type WhatsAppBlock =
  | { type: "paragraph"; lines: WhatsAppInlineToken[][] }
  | { type: "bullet_list"; items: WhatsAppInlineToken[][] }
  | { type: "numbered_list"; start: number; items: WhatsAppInlineToken[][] }
  | { type: "quote"; lines: WhatsAppInlineToken[][] }
  | { type: "mono_block"; value: string };

export type WhatsAppInlineFormatType = "bold" | "italic" | "strike" | "code" | "mono";
export type WhatsAppLinePrefixType = "bullet" | "number" | "quote";

const INLINE_BOUNDARY_BEFORE = /[\s(\[{'"“‘*~_>]/;
const INLINE_BOUNDARY_AFTER = /[\s)\]}'"”’.,!?;:*~_<]/;

function isWordBoundaryBefore(text: string, idx: number): boolean {
  if (idx <= 0) return true;
  return INLINE_BOUNDARY_BEFORE.test(text[idx - 1]);
}

function isWordBoundaryAfter(text: string, idx: number): boolean {
  if (idx >= text.length - 1) return true;
  return INLINE_BOUNDARY_AFTER.test(text[idx + 1]);
}

function findClosingDelimiter(
  text: string,
  fromIdx: number,
  delim: "*" | "_" | "~"
): number {
  let i = fromIdx;
  while (i < text.length) {
    if (text[i] === delim && i > fromIdx) {
      const prevChar = text[i - 1];
      if (!/\s/.test(prevChar) && isWordBoundaryAfter(text, i)) {
        return i;
      }
    }
    i += 1;
  }
  return -1;
}

export function parseWhatsAppInline(
  text: string,
  depth = 0
): WhatsAppInlineToken[] {
  if (!text) return [];
  if (depth > 4) return [{ type: "text", value: text }];

  const tokens: WhatsAppInlineToken[] = [];
  let buffer = "";

  const flushBuffer = () => {
    if (buffer) {
      tokens.push({ type: "text", value: buffer });
      buffer = "";
    }
  };

  let i = 0;
  while (i < text.length) {
    // 1. Inline monospace: ```text```
    if (text.startsWith("```", i)) {
      const closeIdx = text.indexOf("```", i + 3);
      if (closeIdx !== -1 && closeIdx > i + 3) {
        flushBuffer();
        tokens.push({
          type: "mono",
          value: text.slice(i + 3, closeIdx),
        });
        i = closeIdx + 3;
        continue;
      }
    }

    // 2. Inline code: `text`
    if (text[i] === "`" && !text.startsWith("```", i)) {
      const closeIdx = text.indexOf("`", i + 1);
      if (closeIdx !== -1 && closeIdx > i + 1) {
        const inner = text.slice(i + 1, closeIdx);
        if (!inner.includes("\n")) {
          flushBuffer();
          tokens.push({ type: "code", value: inner });
          i = closeIdx + 1;
          continue;
        }
      }
    }

    // 3. Bold *text*, Italic _text_, Strikethrough ~text~
    const ch = text[i];
    if (
      (ch === "*" || ch === "_" || ch === "~") &&
      isWordBoundaryBefore(text, i) &&
      i + 1 < text.length &&
      !/\s/.test(text[i + 1]) &&
      text[i + 1] !== ch
    ) {
      const closeIdx = findClosingDelimiter(text, i + 1, ch);
      if (closeIdx !== -1 && closeIdx > i + 1) {
        const inner = text.slice(i + 1, closeIdx);
        flushBuffer();
        tokens.push({
          type: ch === "*" ? "bold" : ch === "_" ? "italic" : "strike",
          children: parseWhatsAppInline(inner, depth + 1),
        });
        i = closeIdx + 1;
        continue;
      }
    }

    buffer += ch;
    i += 1;
  }

  flushBuffer();
  return tokens;
}

const BULLET_LINE_RE = /^([*•-])\s+(.*)$/;
const NUMBERED_LINE_RE = /^(\d+)\.\s+(.*)$/;
const QUOTE_LINE_RE = /^>\s?(.*)$/;

export function parseWhatsAppBlocks(input: string): WhatsAppBlock[] {
  const normalized = (input || "").replace(/\r\n/g, "\n");
  if (!normalized.trim()) return [];

  const lines = normalized.split("\n");
  const blocks: WhatsAppBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Standalone fenced monospace block: ```...``` across 1 or more lines
    if (line.trimStart().startsWith("```")) {
      const trimmed = line.trim();
      if (trimmed.length > 6 && trimmed.endsWith("```")) {
        blocks.push({
          type: "mono_block",
          value: trimmed.slice(3, -3),
        });
        i += 1;
        continue;
      }
      if (trimmed === "```" || trimmed.startsWith("```")) {
        const codeLines: string[] = [];
        const firstLineRest = line.trimStart().slice(3);
        if (firstLineRest) codeLines.push(firstLineRest);
        let j = i + 1;
        let closed = false;
        while (j < lines.length) {
          const endIdx = lines[j].indexOf("```");
          if (endIdx !== -1) {
            const before = lines[j].slice(0, endIdx);
            if (before) codeLines.push(before);
            closed = true;
            break;
          }
          codeLines.push(lines[j]);
          j += 1;
        }
        if (closed) {
          blocks.push({
            type: "mono_block",
            value: codeLines.join("\n"),
          });
          i = j + 1;
          continue;
        }
      }
    }

    // Blank line separator
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Quote block (> text)
    if (QUOTE_LINE_RE.test(line)) {
      const quoteLines: WhatsAppInlineToken[][] = [];
      while (i < lines.length && QUOTE_LINE_RE.test(lines[i])) {
        const m = lines[i].match(QUOTE_LINE_RE)!;
        quoteLines.push(parseWhatsAppInline(m[1]));
        i += 1;
      }
      blocks.push({ type: "quote", lines: quoteLines });
      continue;
    }

    // Bulleted list (* text or - text)
    if (BULLET_LINE_RE.test(line)) {
      const items: WhatsAppInlineToken[][] = [];
      while (i < lines.length && BULLET_LINE_RE.test(lines[i])) {
        const m = lines[i].match(BULLET_LINE_RE)!;
        items.push(parseWhatsAppInline(m[2]));
        i += 1;
      }
      blocks.push({ type: "bullet_list", items });
      continue;
    }

    // Numbered list (1. text)
    if (NUMBERED_LINE_RE.test(line)) {
      const firstMatch = line.match(NUMBERED_LINE_RE)!;
      const start = Math.max(1, Number(firstMatch[1]) || 1);
      const items: WhatsAppInlineToken[][] = [];
      while (i < lines.length && NUMBERED_LINE_RE.test(lines[i])) {
        const m = lines[i].match(NUMBERED_LINE_RE)!;
        items.push(parseWhatsAppInline(m[2]));
        i += 1;
      }
      blocks.push({ type: "numbered_list", start, items });
      continue;
    }

    // Paragraph (consecutive normal text lines)
    const paraLines: WhatsAppInlineToken[][] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trimStart().startsWith("```") &&
      !QUOTE_LINE_RE.test(lines[i]) &&
      !BULLET_LINE_RE.test(lines[i]) &&
      !NUMBERED_LINE_RE.test(lines[i])
    ) {
      paraLines.push(parseWhatsAppInline(lines[i]));
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ type: "paragraph", lines: paraLines });
    }
  }

  return blocks;
}

function tokensToPlainText(tokens: WhatsAppInlineToken[]): string {
  return tokens
    .map((tok) => {
      if (tok.type === "text" || tok.type === "code" || tok.type === "mono") {
        return tok.value;
      }
      return tokensToPlainText(tok.children);
    })
    .join("");
}

export function stripWhatsAppFormatting(input: string): string {
  const blocks = parseWhatsAppBlocks(input);
  if (blocks.length === 0) return (input || "").trim();

  return blocks
    .map((block) => {
      if (block.type === "mono_block") return block.value.replace(/\n+/g, " ");
      if (block.type === "paragraph" || block.type === "quote") {
        return block.lines.map(tokensToPlainText).join(" ");
      }
      if (block.type === "bullet_list") {
        return block.items.map((it) => `• ${tokensToPlainText(it)}`).join(" ");
      }
      return block.items
        .map((it, idx) => `${block.start + idx}. ${tokensToPlainText(it)}`)
        .join(" ");
    })
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

const FORMAT_DELIMITERS: Record<WhatsAppInlineFormatType, string> = {
  bold: "*",
  italic: "_",
  strike: "~",
  code: "`",
  mono: "```",
};

export function applyWhatsAppInlineShortcut(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  format: WhatsAppInlineFormatType
): { nextText: string; nextStart: number; nextEnd: number } {
  const delim = FORMAT_DELIMITERS[format];
  const start = Math.max(0, Math.min(selectionStart, text.length));
  const end = Math.max(start, Math.min(selectionEnd, text.length));

  if (start === end) {
    const placeholder =
      format === "bold"
        ? "bold text"
        : format === "italic"
          ? "italic text"
          : format === "strike"
            ? "strikethrough"
            : format === "code"
              ? "code"
              : "monospace";
    const needLeadingSpace = start > 0 && /\S/.test(text[start - 1]);
    const needTrailingSpace = end < text.length && /\S/.test(text[end]);
    const prefixSpace = needLeadingSpace ? " " : "";
    const suffixSpace = needTrailingSpace ? " " : "";
    const inserted = `${prefixSpace}${delim}${placeholder}${delim}${suffixSpace}`;
    const innerStart = start + prefixSpace.length + delim.length;
    return {
      nextText: text.slice(0, start) + inserted + text.slice(end),
      nextStart: innerStart,
      nextEnd: innerStart + placeholder.length,
    };
  }

  const rawSelected = text.slice(start, end);
  // Preserve outer whitespace (common when double-clicking a word in browsers)
  const leadingSpaces = rawSelected.match(/^\s*/)?.[0] ?? "";
  const trailingSpaces = rawSelected.match(/\s*$/)?.[0] ?? "";
  const trimmedStart = start + leadingSpaces.length;
  const trimmedEnd = end - trailingSpaces.length;

  if (trimmedStart >= trimmedEnd) {
    return { nextText: text, nextStart: start, nextEnd: end };
  }

  const core = text.slice(trimmedStart, trimmedEnd);

  // Toggle off if selection itself is already wrapped
  if (
    core.length > delim.length * 2 &&
    core.startsWith(delim) &&
    core.endsWith(delim)
  ) {
    const unwrapped = core.slice(delim.length, -delim.length);
    return {
      nextText: text.slice(0, trimmedStart) + unwrapped + text.slice(trimmedEnd),
      nextStart: trimmedStart,
      nextEnd: trimmedStart + unwrapped.length,
    };
  }

  // Toggle off if delimiters sit immediately outside the selection
  const beforeSlice = text.slice(Math.max(0, trimmedStart - delim.length), trimmedStart);
  const afterSlice = text.slice(trimmedEnd, trimmedEnd + delim.length);
  if (beforeSlice === delim && afterSlice === delim) {
    const withoutDelims =
      text.slice(0, trimmedStart - delim.length) +
      core +
      text.slice(trimmedEnd + delim.length);
    return {
      nextText: withoutDelims,
      nextStart: trimmedStart - delim.length,
      nextEnd: trimmedEnd - delim.length,
    };
  }

  const wrapped = `${delim}${core}${delim}`;
  return {
    nextText: text.slice(0, trimmedStart) + wrapped + text.slice(trimmedEnd),
    nextStart: trimmedStart + delim.length,
    nextEnd: trimmedStart + delim.length + core.length,
  };
}

export function applyWhatsAppLinePrefix(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  prefixType: WhatsAppLinePrefixType
): { nextText: string; nextStart: number; nextEnd: number } {
  const start = Math.max(0, Math.min(selectionStart, text.length));
  const end = Math.max(start, Math.min(selectionEnd, text.length));

  const blockStart = text.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  const nextNewline = text.indexOf("\n", end);
  const blockEnd = nextNewline === -1 ? text.length : nextNewline;

  const block = text.slice(blockStart, blockEnd);
  const lines = block.split("\n");

  const alreadyAllPrefixed = lines.every((line) => {
    if (!line.trim()) return true;
    if (prefixType === "bullet") return /^[-*]\s+/.test(line);
    if (prefixType === "number") return /^\d+\.\s+/.test(line);
    return /^>\s?/.test(line);
  });

  const transformedLines = lines.map((line, idx) => {
    const cleanLine = line
      .replace(/^[-*]\s+/, "")
      .replace(/^\d+\.\s+/, "")
      .replace(/^>\s?/, "");
    if (alreadyAllPrefixed) return cleanLine;
    if (prefixType === "bullet") return `- ${cleanLine}`;
    if (prefixType === "number") return `${idx + 1}. ${cleanLine}`;
    return `> ${cleanLine}`;
  });

  const replacement = transformedLines.join("\n");
  const nextText = text.slice(0, blockStart) + replacement + text.slice(blockEnd);

  return {
    nextText,
    nextStart: blockStart,
    nextEnd: blockStart + replacement.length,
  };
}
