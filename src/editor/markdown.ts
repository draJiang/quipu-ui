import { BlockNoteEditor as CoreEditor } from "@blocknote/core";
import { applyHighlightSyntaxToBlocks } from "./highlight-style.js";
import {
  quipuEditorSchema,
  type QuipuBlockNoteEditor,
  type QuipuEditorPartialBlock,
} from "./schema.js";

export interface MarkdownBlockLike {
  type: string;
  props?: Record<string, unknown>;
  content?: unknown;
  children?: readonly MarkdownBlockLike[];
}

const LIST_BLOCK_TYPES = new Set([
  "bulletListItem",
  "numberedListItem",
  "checkListItem",
  "toggleListItem",
]);

let sharedMarkdownParser: QuipuBlockNoteEditor | undefined;

function getMarkdownParser(): QuipuBlockNoteEditor {
  sharedMarkdownParser ??= CoreEditor.create({
    schema: quipuEditorSchema,
    disableExtensions: ["placeholder"],
    _tiptapOptions: { injectCSS: false },
  });
  return sharedMarkdownParser;
}

/**
 * Parse a Markdown string into BlockNote partial blocks using the shared Quipu
 * schema, including inline `==highlight==` syntax.
 */
export function parseMarkdownToBlocks(
  markdown: string,
  parser?: Pick<QuipuBlockNoteEditor, "tryParseMarkdownToBlocks">,
): QuipuEditorPartialBlock[] {
  const normalized = markdown.replace(/\r\n?/g, "\n");
  if (!normalized.trim()) {
    return [{ type: "paragraph", content: [] }];
  }
  if (typeof document === "undefined" && !parser) {
    return normalized.split(/\n{2,}/).map(chunk => ({
      type: "paragraph" as const,
      content: chunk ? [{ type: "text" as const, text: chunk, styles: {} }] : [],
    }));
  }
  const activeParser = parser ?? getMarkdownParser();
  const parsed = activeParser.tryParseMarkdownToBlocks(normalized);
  if (!parsed.length) {
    return [{ type: "paragraph", content: [] }];
  }
  return applyHighlightSyntaxToBlocks(parsed as Array<{ type: string; content?: unknown; children?: unknown }>) as QuipuEditorPartialBlock[];
}

function escapeCodeSpan(text: string): string {
  let maxRun = 0;
  let current = 0;
  for (const ch of text) {
    if (ch === "`") {
      current += 1;
      if (current > maxRun) maxRun = current;
    } else {
      current = 0;
    }
  }
  const fence = "`".repeat(maxRun + 1);
  const needsPad = text.startsWith("`") || text.endsWith("`") || (text.startsWith(" ") && text.endsWith(" ") && text.trim().length > 0);
  return needsPad ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

function wrapStyledText(raw: string, open: string, close = open): string {
  if (!raw) return raw;
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw);
  if (!match || !match[2]) return raw;
  return `${match[1]}${open}${match[2]}${close}${match[3]}`;
}

function serializeStyledText(text: string, styles?: Record<string, unknown>): string {
  if (!text) return "";
  if (!styles) return text;
  if (styles.code) {
    return escapeCodeSpan(text);
  }
  let out = text;
  if (styles.highlight) out = wrapStyledText(out, "==");
  if (styles.strike) out = wrapStyledText(out, "~~");
  if (styles.italic) out = wrapStyledText(out, "*");
  if (styles.bold) out = wrapStyledText(out, "**");
  return out;
}

function serializeInline(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  let result = "";
  for (const raw of content) {
    if (typeof raw === "string") {
      result += raw;
      continue;
    }
    if (!raw || typeof raw !== "object") continue;
    const item = raw as {
      type?: unknown;
      text?: unknown;
      styles?: Record<string, unknown>;
      href?: unknown;
      content?: unknown;
    };
    if (item.type === "text" && typeof item.text === "string") {
      result += serializeStyledText(item.text, item.styles);
    } else if (item.type === "link" && typeof item.href === "string") {
      const label = serializeInline(item.content);
      result += `[${label || item.href}](${item.href})`;
    }
  }
  return result;
}

function serializeCodeText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  let result = "";
  for (const raw of content) {
    if (typeof raw === "string") {
      result += raw;
    } else if (raw && typeof raw === "object" && "text" in raw && typeof (raw as { text?: unknown }).text === "string") {
      result += (raw as { text: string }).text;
    }
  }
  return result;
}

function serializeCell(cell: unknown): string {
  let text = "";
  if (Array.isArray(cell)) {
    text = serializeInline(cell);
  } else if (cell && typeof cell === "object" && "content" in cell) {
    text = serializeInline((cell as { content?: unknown }).content);
  }
  return text.replace(/\n+/g, "<br>").replace(/\|/g, "\\|").trim();
}

function serializeTable(content: unknown): string {
  if (!content || typeof content !== "object" || !("rows" in content)) return "";
  const rows = (content as { rows?: Array<{ cells?: unknown[] }> }).rows;
  if (!Array.isArray(rows) || !rows.length) return "";
  const matrix = rows.map(row => (Array.isArray(row.cells) ? row.cells.map(serializeCell) : []));
  const colCount = Math.max(1, ...matrix.map(r => r.length));
  const formatRow = (cells: string[]) => {
    const padded = Array.from({ length: colCount }, (_, idx) => cells[idx] ?? "");
    return `| ${padded.join(" | ")} |`;
  };
  const header = formatRow(matrix[0] ?? []);
  const sep = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`;
  const body = matrix.slice(1).map(formatRow);
  return [header, sep, ...body].join("\n");
}

function serializeCodeFence(code: string, language: string): string {
  let maxBackticks = 2;
  const matches = code.match(/`+/g);
  if (matches) {
    for (const run of matches) {
      if (run.length > maxBackticks) maxBackticks = run.length;
    }
  }
  const fence = "`".repeat(maxBackticks + 1);
  const lang = language.trim();
  const body = code.replace(/\n$/, "");
  return body ? `${fence}${lang}\n${body}\n${fence}` : `${fence}${lang}\n${fence}`;
}

function indentLines(text: string, prefix: string): string {
  return text
    .split("\n")
    .map(line => (line ? `${prefix}${line}` : prefix.trimEnd()))
    .join("\n");
}

function isEmptyParagraph(block: MarkdownBlockLike): boolean {
  if (block.type !== "paragraph") return false;
  if (block.children && block.children.length > 0) return false;
  return serializeInline(block.content).length === 0;
}

export function isBlankBlocks(blocks: readonly MarkdownBlockLike[]): boolean {
  return blocks.every(block => isEmptyParagraph(block));
}

function serializeBlockList(blocks: readonly MarkdownBlockLike[], depth: number): string {
  const rendered: Array<{ type: string; text: string }> = [];
  const indent = "  ".repeat(depth);
  let numberedCounter = 0;

  for (const block of blocks) {
    if (block.type === "numberedListItem") {
      const explicitStart = typeof block.props?.start === "number" && Number.isFinite(block.props.start)
        ? Math.max(1, Math.floor(block.props.start))
        : undefined;
      numberedCounter = numberedCounter === 0 && explicitStart ? explicitStart : numberedCounter + 1;
    } else {
      numberedCounter = 0;
    }

    let head = "";
    switch (block.type) {
      case "heading": {
        const rawLevel = typeof block.props?.level === "number" ? block.props.level : 1;
        const level = Math.max(1, Math.min(6, Math.round(rawLevel)));
        head = `${"#".repeat(level)} ${serializeInline(block.content)}`.trimEnd();
        break;
      }
      case "bulletListItem":
      case "toggleListItem": {
        const inline = serializeInline(block.content);
        head = inline ? `${indent}- ${inline}` : `${indent}-`;
        break;
      }
      case "numberedListItem": {
        const inline = serializeInline(block.content);
        head = inline ? `${indent}${numberedCounter}. ${inline}` : `${indent}${numberedCounter}.`;
        break;
      }
      case "checkListItem": {
        const checked = Boolean(block.props?.checked);
        const inline = serializeInline(block.content);
        head = inline
          ? `${indent}- [${checked ? "x" : " "}] ${inline}`
          : `${indent}- [${checked ? "x" : " "}]`;
        break;
      }
      case "quote": {
        const inline = serializeInline(block.content);
        head = inline
          .split("\n")
          .map(line => (line ? `> ${line}` : ">"))
          .join("\n");
        if (indent) head = indentLines(head, indent);
        break;
      }
      case "codeBlock": {
        const lang = typeof block.props?.language === "string" ? block.props.language : "";
        const code = serializeCodeText(block.content);
        head = serializeCodeFence(code, lang);
        if (indent) head = indentLines(head, indent);
        break;
      }
      case "divider": {
        head = `${indent}---`;
        break;
      }
      case "image": {
        const url = typeof block.props?.url === "string" ? block.props.url.trim() : "";
        const alt = typeof block.props?.caption === "string" && block.props.caption.trim()
          ? block.props.caption.trim()
          : typeof block.props?.name === "string"
            ? block.props.name.trim()
            : "";
        head = url ? `${indent}![${alt}](${url})` : "";
        break;
      }
      case "table": {
        const table = serializeTable(block.content);
        head = indent && table ? indentLines(table, indent) : table;
        break;
      }
      case "paragraph":
      default: {
        const inline = serializeInline(block.content);
        head = indent && inline ? indentLines(inline, indent) : inline;
        break;
      }
    }

    const children = Array.isArray(block.children) && block.children.length > 0
      ? serializeBlockList(block.children, depth + 1)
      : "";
    const combined = children ? (head ? `${head}\n${children}` : children) : head;
    rendered.push({ type: block.type, text: combined });
  }

  let output = "";
  for (let i = 0; i < rendered.length; i += 1) {
    const cur = rendered[i]!;
    if (i === 0) {
      output = cur.text;
      continue;
    }
    const prev = rendered[i - 1]!;
    const bothLists = LIST_BLOCK_TYPES.has(prev.type) && LIST_BLOCK_TYPES.has(cur.type);
    const sep = bothLists ? "\n" : "\n\n";
    output += sep + cur.text;
  }
  return output;
}

/**
 * Serialize BlockNote blocks to clean GFM Markdown, preserving `==highlight==`,
 * checklists, nested lists, headings, quotes, code fences, dividers, images,
 * and tables.
 */
export function serializeBlocksToMarkdown(blocks: readonly MarkdownBlockLike[]): string {
  if (!blocks.length || isBlankBlocks(blocks)) return "";
  return serializeBlockList(blocks, 0).replace(/\n+$/, "");
}
