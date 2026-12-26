import { createExtension, createStyleSpec } from "@blocknote/core";
import { InputRule, inputRules } from "@tiptap/pm/inputrules";
import { Fragment, Slice, type MarkType, type Node as PmNode, type Schema } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";

/**
 * Matches `==text==` at the end of typed input (works with or without a leading
 * space so CJK prose like `这是==重点==` triggers naturally, allows single `=`
 * inside like `==a=b==`, while rejecting empty `====`, triple `===`, escaped
 * `\==`, and leading/trailing spaces like `a == b ==`).
 */
export const HIGHLIGHT_INPUT_REGEX = /(^|[^=\\])(==([^\s=](?:[^=]|=(?!=))*?[^\s=\\]|[^\s=\\])==)$/;

const HIGHLIGHT_INLINE_REGEX = /(^|[^=\\])(==([^\s=](?:[^=]|=(?!=))*?[^\s=\\]|[^\s=\\])==)(?!=)/g;

const highlightPasteKey = new PluginKey("quipu-highlight-paste");

function splitHighlightText(text: string): Array<{ text: string; highlight: boolean }> | null {
  HIGHLIGHT_INLINE_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  let lastIndex = 0;
  const parts: Array<{ text: string; highlight: boolean }> = [];
  let matched = false;

  while ((match = HIGHLIGHT_INLINE_REGEX.exec(text)) !== null) {
    const prefix = match[1] ?? "";
    const full = match[2] ?? "";
    const inner = match[3] ?? "";
    if (!inner) continue;
    const markStart = match.index + prefix.length;
    if (markStart > lastIndex) {
      parts.push({ text: text.slice(lastIndex, markStart), highlight: false });
    }
    parts.push({ text: inner, highlight: true });
    lastIndex = markStart + full.length;
    matched = true;
  }

  if (!matched) return null;
  if (lastIndex < text.length) {
    parts.push({ text: text.slice(lastIndex), highlight: false });
  }
  return parts;
}

/**
 * Transforms `==...==` syntax inside inline ProseMirror children, supporting
 * both single-run highlights (`==text==`, `**==text==**`) and cross-mark
 * highlights (`==**text**==`), while skipping inline `code` and existing
 * `highlight` marks.
 */
function transformInlineFragment(fragment: Fragment, schema: Schema, highlightMark: MarkType): Fragment {
  let changed = false;
  const expanded: PmNode[] = [];
  const mark = highlightMark.create();

  // Pass 1: handle `==...==` within individual non-code, non-highlight text nodes.
  for (let i = 0; i < fragment.childCount; i += 1) {
    const child = fragment.child(i);
    if (
      child.isText
      && child.text
      && !child.marks.some(m => m.type.name === "code" || m.type.name === "highlight")
      && child.text.includes("==")
    ) {
      const parts = splitHighlightText(child.text);
      if (parts) {
        changed = true;
        for (const part of parts) {
          const marks = part.highlight ? mark.addToSet(child.marks) : child.marks;
          expanded.push(schema.text(part.text, marks));
        }
        continue;
      }
    }
    expanded.push(child);
  }

  // Pass 2: handle cross-mark `==**bold**==` where `==` and `==` land in separate sibling text nodes.
  const isEligibleText = (node: PmNode) =>
    node.isText && Boolean(node.text) && !node.marks.some(m => m.type.name === "code" || m.type.name === "highlight");

  const merged: PmNode[] = [];
  let idx = 0;
  while (idx < expanded.length) {
    const node = expanded[idx]!;
    if (isEligibleText(node) && node.text!.includes("==")) {
      const openPos = node.text!.lastIndexOf("==");
      const beforeOpen = openPos > 0 ? node.text![openPos - 1] : "";
      const afterOpen = node.text!.slice(openPos + 2);
      const validOpen = beforeOpen !== "=" && beforeOpen !== "\\" && (!afterOpen || !/^\s/.test(afterOpen));
      if (validOpen) {
        let closeIdx = -1;
        let closePos = -1;
        for (let j = idx + 1; j < expanded.length; j += 1) {
          const cand = expanded[j]!;
          if (!cand.isText) break;
          if (cand.marks.some(m => m.type.name === "code" || m.type.name === "highlight")) break;
          const pos = cand.text!.indexOf("==");
          if (pos !== -1) {
            const beforeClose = pos > 0 ? cand.text![pos - 1] : "";
            const afterClose = cand.text![pos + 2] ?? "";
            if (beforeClose !== "\\" && beforeClose !== "=" && afterClose !== "=") {
              closeIdx = j;
              closePos = pos;
              break;
            }
          }
        }
        if (closeIdx !== -1) {
          const firstInner = afterOpen;
          const lastInner = expanded[closeIdx]!.text!.slice(0, closePos);
          let combined = firstInner;
          for (let k = idx + 1; k < closeIdx; k += 1) combined += expanded[k]!.text ?? "";
          combined += lastInner;
          if (combined.length > 0 && !/^\s|\s$/.test(combined)) {
            changed = true;
            const beforeText = node.text!.slice(0, openPos);
            if (beforeText) merged.push(schema.text(beforeText, node.marks));
            if (firstInner) merged.push(schema.text(firstInner, mark.addToSet(node.marks)));
            for (let k = idx + 1; k < closeIdx; k += 1) {
              const mid = expanded[k]!;
              merged.push(schema.text(mid.text!, mark.addToSet(mid.marks)));
            }
            const closeNode = expanded[closeIdx]!;
            if (lastInner) merged.push(schema.text(lastInner, mark.addToSet(closeNode.marks)));
            const tailText = closeNode.text!.slice(closePos + 2);
            if (tailText) {
              expanded[closeIdx] = schema.text(tailText, closeNode.marks);
              idx = closeIdx;
              continue;
            }
            idx = closeIdx + 1;
            continue;
          }
        }
      }
    }
    merged.push(node);
    idx += 1;
  }

  return changed ? Fragment.fromArray(merged) : fragment;
}

function transformHighlightInFragment(fragment: Fragment, schema: Schema, highlightMark: MarkType): Fragment {
  let changed = false;
  const children: PmNode[] = [];
  for (let i = 0; i < fragment.childCount; i += 1) {
    const child = fragment.child(i);
    if (child.type.spec.code) {
      children.push(child);
      continue;
    }
    if (child.isTextblock) {
      const nextContent = transformInlineFragment(child.content, schema, highlightMark);
      if (nextContent !== child.content) {
        changed = true;
        children.push(child.copy(nextContent));
      } else {
        children.push(child);
      }
      continue;
    }
    if (child.content.childCount > 0) {
      const nextContent = transformHighlightInFragment(child.content, schema, highlightMark);
      if (nextContent !== child.content) {
        changed = true;
        children.push(child.copy(nextContent));
      } else {
        children.push(child);
      }
      continue;
    }
    children.push(child);
  }
  return changed ? Fragment.fromArray(children) : fragment;
}

function transformHighlightInSlice(slice: Slice, schema: Schema): Slice {
  const highlightMark = schema.marks.highlight;
  if (!highlightMark) return slice;
  let hasInlineText = false;
  for (let i = 0; i < slice.content.childCount; i += 1) {
    if (slice.content.child(i).isText) {
      hasInlineText = true;
      break;
    }
  }
  const nextContent = hasInlineText
    ? transformInlineFragment(slice.content, schema, highlightMark)
    : transformHighlightInFragment(slice.content, schema, highlightMark);
  return nextContent === slice.content ? slice : new Slice(nextContent, slice.openStart, slice.openEnd);
}

/**
 * Applies `==highlight==` syntax to parsed BlockNote blocks (e.g. when parsing
 * Markdown into card blocks), skipping code blocks and inline code spans.
 */
export function applyHighlightSyntaxToBlocks<B extends { type: string; content?: unknown; children?: unknown }>(blocks: B[]): B[] {
  const transformInlineArray = (items: unknown[]): unknown[] => {
    const out: unknown[] = [];
    for (const item of items) {
      if (!item || typeof item !== "object") {
        out.push(item);
        continue;
      }
      const record = item as {
        type?: unknown;
        text?: unknown;
        styles?: Record<string, unknown>;
        content?: unknown;
      };
      if (record.type === "link" && Array.isArray(record.content)) {
        out.push({ ...record, content: transformInlineArray(record.content) });
        continue;
      }
      if (
        record.type === "text"
        && typeof record.text === "string"
        && !record.styles?.code
        && !record.styles?.highlight
        && record.text.includes("==")
      ) {
        const parts = splitHighlightText(record.text);
        if (parts) {
          for (const part of parts) {
            out.push({
              ...record,
              text: part.text,
              styles: part.highlight ? { ...(record.styles ?? {}), highlight: true } : { ...(record.styles ?? {}) },
            });
          }
          continue;
        }
      }
      out.push(item);
    }

    const isPlainInlineText = (item: unknown): item is { type: "text"; text: string; styles?: Record<string, unknown> } =>
      Boolean(
        item
        && typeof item === "object"
        && (item as { type?: unknown }).type === "text"
        && typeof (item as { text?: unknown }).text === "string"
        && !(item as { styles?: Record<string, unknown> }).styles?.code
        && !(item as { styles?: Record<string, unknown> }).styles?.highlight,
      );

    const merged: unknown[] = [];
    let idx = 0;
    while (idx < out.length) {
      const cur = out[idx];
      if (isPlainInlineText(cur) && cur.text.includes("==")) {
        const openPos = cur.text.lastIndexOf("==");
        const beforeOpen = openPos > 0 ? cur.text[openPos - 1] : "";
        const afterOpen = cur.text.slice(openPos + 2);
        if (beforeOpen !== "=" && beforeOpen !== "\\" && (!afterOpen || !/^\s/.test(afterOpen))) {
          let closeIdx = -1;
          let closePos = -1;
          for (let j = idx + 1; j < out.length; j += 1) {
            const cand = out[j];
            if (!isPlainInlineText(cand)) break;
            const pos = cand.text.indexOf("==");
            if (pos !== -1) {
              const beforeClose = pos > 0 ? cand.text[pos - 1] : "";
              const afterClose = cand.text[pos + 2] ?? "";
              if (beforeClose !== "\\" && beforeClose !== "=" && afterClose !== "=") {
                closeIdx = j;
                closePos = pos;
                break;
              }
            }
          }
          if (closeIdx !== -1) {
            const closeItem = out[closeIdx] as { type: "text"; text: string; styles?: Record<string, unknown> };
            const lastInner = closeItem.text.slice(0, closePos);
            let combined = afterOpen;
            for (let k = idx + 1; k < closeIdx; k += 1) combined += (out[k] as { text: string }).text;
            combined += lastInner;
            if (combined.length > 0 && !/^\s|\s$/.test(combined)) {
              const beforeText = cur.text.slice(0, openPos);
              if (beforeText) merged.push({ ...cur, text: beforeText, styles: { ...(cur.styles ?? {}) } });
              if (afterOpen) merged.push({ ...cur, text: afterOpen, styles: { ...(cur.styles ?? {}), highlight: true } });
              for (let k = idx + 1; k < closeIdx; k += 1) {
                const mid = out[k] as { type: "text"; text: string; styles?: Record<string, unknown> };
                merged.push({ ...mid, styles: { ...(mid.styles ?? {}), highlight: true } });
              }
              if (lastInner) merged.push({ ...closeItem, text: lastInner, styles: { ...(closeItem.styles ?? {}), highlight: true } });
              const tail = closeItem.text.slice(closePos + 2);
              if (tail) {
                out[closeIdx] = { ...closeItem, text: tail, styles: { ...(closeItem.styles ?? {}) } };
                idx = closeIdx;
                continue;
              }
              idx = closeIdx + 1;
              continue;
            }
          }
        }
      }
      merged.push(cur);
      idx += 1;
    }
    return merged;
  };

  const walk = (items: B[]): B[] =>
    items.map((block) => {
      const nextChildren = Array.isArray(block.children) && block.children.length
        ? walk(block.children as B[])
        : block.children;
      if (block.type === "codeBlock") {
        return nextChildren === block.children ? block : { ...block, children: nextChildren };
      }
      if (Array.isArray(block.content)) {
        return { ...block, content: transformInlineArray(block.content), children: nextChildren };
      }
      if (block.type === "table" && block.content && typeof block.content === "object" && "rows" in block.content) {
        const table = block.content as { type: "tableContent"; rows: Array<{ cells: unknown[] }> };
        return {
          ...block,
          content: {
            ...table,
            rows: table.rows.map((row) => ({
              ...row,
              cells: row.cells.map((cell) => {
                if (Array.isArray(cell)) return transformInlineArray(cell);
                if (cell && typeof cell === "object" && "content" in cell && Array.isArray((cell as { content: unknown }).content)) {
                  const tc = cell as { content: unknown[] };
                  return { ...tc, content: transformInlineArray(tc.content) };
                }
                return cell;
              }),
            })),
          },
          children: nextChildren,
        };
      }
      return nextChildren === block.children ? block : { ...block, children: nextChildren };
    });

  return walk(blocks);
}

const highlightRule = new InputRule(
  HIGHLIGHT_INPUT_REGEX,
  (state, match, start, end) => {
    const prefix = match[1] ?? "";
    const inner = match[3];
    if (!inner) return null;
    const markType = state.schema.marks.highlight;
    if (!markType) return null;

    const markStart = start + prefix.length;
    const contentStart = markStart + 2;
    const contentEnd = contentStart + inner.length;
    const { tr } = state;

    if (contentEnd <= end) {
      tr.delete(contentEnd, end);
      tr.addMark(contentStart, contentEnd, markType.create());
      tr.delete(markStart, contentStart);
    } else {
      const baseMarks = state.storedMarks ?? state.selection.$from.marks();
      tr.replaceWith(markStart, end, state.schema.text(inner, markType.create().addToSet(baseMarks)));
    }
    tr.removeStoredMark(markType);
    return tr;
  },
  { inCode: false, inCodeMark: false },
);

const highlightExtension = createExtension({
  key: "readspace-highlight",
  keyboardShortcuts: {
    "Mod-Shift-h": ({ editor }) => {
      if (!editor.isEditable) return false;
      const selection = editor.getSelection();
      let blocks = selection?.blocks ?? [];
      if (!blocks.length) {
        try {
          blocks = [editor.getTextCursorPosition().block];
        } catch {
          return false;
        }
      }
      const supportsInline = blocks.some((block) => {
        const spec = editor.schema.blockSchema[block.type as keyof typeof editor.schema.blockSchema];
        return spec?.content === "inline" || spec?.content === "table";
      });
      if (!supportsInline) return false;
      editor.toggleStyles({ highlight: true } as never);
      return true;
    },
  },
  prosemirrorPlugins: [
    inputRules({ rules: [highlightRule] }),
    new Plugin({
      key: highlightPasteKey,
      props: {
        transformPasted(slice, view) {
          if (view.state.selection.$from.parent.type.spec.code) return slice;
          return transformHighlightInSlice(slice, view.state.schema);
        },
      },
    }),
  ],
});

export const highlightStyleSpec = createStyleSpec(
  {
    type: "highlight",
    propSchema: "boolean",
  },
  {
    render: () => {
      const mark = document.createElement("mark");
      return { dom: mark, contentDOM: mark };
    },
    toExternalHTML: () => {
      const mark = document.createElement("mark");
      return { dom: mark, contentDOM: mark };
    },
    parse: (element) => (element.tagName === "MARK" ? true : undefined),
  },
  [highlightExtension],
);
