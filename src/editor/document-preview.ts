import { BlockNoteEditor as CoreEditor } from "@blocknote/core";
import { parseMarkdownToBlocks, type MarkdownBlockLike } from "./markdown.js";
import { quipuEditorSchema, type QuipuBlockNoteEditor } from "./schema.js";

const DEFAULT_MARKDOWN_CACHE_LIMIT = 500;
const DEFAULT_SLICE_BUDGET_MS = 8;

export function afterPaint(): Promise<void> {
  return new Promise(resolve => {
    if (
      typeof requestAnimationFrame !== "function"
      || (typeof document !== "undefined" && document.visibilityState === "hidden")
    ) {
      setTimeout(resolve, 0);
    } else {
      requestAnimationFrame(() => setTimeout(resolve, 0));
    }
  });
}

const previewObservers = new Map<string, { observer: IntersectionObserver; listeners: WeakMap<Element, () => void> }>();

export function observePreviewVisibility(
  element: Element,
  onIntersect: () => void,
  rootMargin = "480px",
): () => void {
  if (typeof IntersectionObserver === "undefined") {
    onIntersect();
    return () => {};
  }
  let entry = previewObservers.get(rootMargin);
  if (!entry) {
    const listeners = new WeakMap<Element, () => void>();
    const observer = new IntersectionObserver(
      entries => {
        for (const item of entries) {
          if (!item.isIntersecting) continue;
          const notify = listeners.get(item.target);
          listeners.delete(item.target);
          observer.unobserve(item.target);
          notify?.();
        }
      },
      { rootMargin },
    );
    entry = { observer, listeners };
    previewObservers.set(rootMargin, entry);
  }
  entry.listeners.set(element, onIntersect);
  entry.observer.observe(element);
  return () => {
    entry.listeners.delete(element);
    entry.observer.unobserve(element);
  };
}

export function safePreviewImageUrl(
  src: string,
  resolve?: (src: string) => string | undefined,
): string | undefined {
  const value = resolve ? resolve(src) : src;
  if (!value) return undefined;
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(value)) return value;
  try {
    const url = new URL(value, "https://localhost/");
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "blob:") {
      return value;
    }
  } catch {
    // Reject malformed or unavailable attachment URLs.
  }
  return undefined;
}

export function safePreviewExternalHref(href: string): string | undefined {
  const trimmed = href.trim();
  if (!trimmed) return undefined;
  try {
    const url = new URL(trimmed);
    if (
      url.protocol === "http:"
      || url.protocol === "https:"
      || url.protocol === "mailto:"
      || url.protocol === "tel:"
    ) {
      return url.href;
    }
  } catch {
    // Reject malformed or relative URLs.
  }
  return undefined;
}

function inlinePlainText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  let out = "";
  for (const item of content) {
    if (typeof item === "string") {
      out += item;
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const record = item as { type?: unknown; text?: unknown; content?: unknown; props?: Record<string, unknown> };
    if (record.type === "text" && typeof record.text === "string") {
      out += record.text;
    } else if (record.type === "link" && Array.isArray(record.content)) {
      out += inlinePlainText(record.content);
    } else if (record.type === "reference" && record.props) {
      const alias = typeof record.props.alias === "string" ? record.props.alias.trim() : "";
      const fallback = typeof record.props.fallbackLabel === "string" ? record.props.fallbackLabel : "";
      out += alias || fallback;
    }
  }
  return out;
}

export function extractBlocksPlainText(blocks: readonly MarkdownBlockLike[]): string {
  const lines: string[] = [];
  const walk = (items: readonly MarkdownBlockLike[] | undefined) => {
    if (!items) return;
    for (const block of items) {
      if (!block || typeof block !== "object") continue;
      if (block.type === "table" && block.content && typeof block.content === "object" && "rows" in block.content) {
        const rows = (block.content as { rows?: Array<{ cells?: unknown[] }> }).rows;
        if (Array.isArray(rows)) {
          for (const row of rows) {
            const text = (row.cells ?? [])
              .map(cell =>
                Array.isArray(cell)
                  ? inlinePlainText(cell)
                  : cell && typeof cell === "object" && "content" in cell
                    ? inlinePlainText((cell as { content?: unknown }).content)
                    : "",
              )
              .filter(Boolean)
              .join(" | ");
            if (text) lines.push(text);
          }
        }
      } else {
        const text = inlinePlainText(block.content);
        if (text) lines.push(text);
      }
      if (Array.isArray(block.children) && block.children.length) {
        walk(block.children);
      }
    }
  };
  walk(blocks);
  return lines.join("\n");
}

export interface PreviewHtmlResult {
  html: string;
  hasRefs?: boolean;
  hasAssets?: boolean;
}

export function prepareDefaultPreviewHtml(
  rawHtml: string,
  resolveImage?: (src: string) => string | undefined,
): PreviewHtmlResult {
  const maybeHasImg = rawHtml.includes("<img");
  const maybeHasLink = rawHtml.includes("<a");
  if ((!maybeHasImg && !maybeHasLink) || typeof DOMParser === "undefined") {
    return { html: rawHtml, hasRefs: false, hasAssets: false };
  }
  try {
    const parser = new DOMParser();
    const parsed = parser.parseFromString(`<div>${rawHtml}</div>`, "text/html");
    const wrapper = parsed.body.firstElementChild;
    if (!wrapper) return { html: rawHtml, hasRefs: false, hasAssets: false };

    let hasRefs = false;
    let hasAssets = false;
    let mutated = false;

    if (maybeHasLink) {
      for (const anchor of wrapper.querySelectorAll<HTMLAnchorElement>("a[href]")) {
        const href = anchor.getAttribute("href")?.trim() ?? "";
        if (href.startsWith("#")) {
          const refId = href.slice(1);
          anchor.classList.add("quipu-reference-chip");
          anchor.dataset.referenceHref = refId;
          anchor.setAttribute("role", "link");
          anchor.setAttribute("tabindex", "0");
          hasRefs = true;
          mutated = true;
        } else {
          const safe = safePreviewExternalHref(href);
          if (safe) {
            anchor.setAttribute("href", safe);
            anchor.setAttribute("target", "_blank");
            anchor.setAttribute("rel", "noopener noreferrer");
            mutated = true;
          } else {
            anchor.removeAttribute("href");
            mutated = true;
          }
        }
      }
    }

    if (maybeHasImg) {
      for (const img of wrapper.querySelectorAll<HTMLImageElement>("img[src]")) {
        const rawSrc = img.getAttribute("src")?.trim() ?? "";
        const safeUrl = safePreviewImageUrl(rawSrc, resolveImage);
        hasAssets = true;
        mutated = true;
        if (safeUrl) {
          img.setAttribute("src", safeUrl);
          img.setAttribute("loading", "lazy");
          img.setAttribute("draggable", "false");
        } else {
          img.removeAttribute("src");
          img.dataset.missingAsset = "true";
        }
      }
    }

    return { html: mutated ? wrapper.innerHTML : rawHtml, hasRefs, hasAssets };
  } catch {
    return { html: rawHtml, hasRefs: false, hasAssets: false };
  }
}

export interface BlockNoteHtmlSerializerOptions<TSchema = typeof quipuEditorSchema> {
  schema?: TSchema;
  isValidLink?: (href: string) => boolean;
  /** Maximum number of Markdown strings cached in memory (LRU). Defaults to 500. */
  cacheLimit?: number;
  /** Maximum synchronous work per frame batch before yielding via afterPaint(). Defaults to 8ms. */
  sliceBudgetMs?: number;
}

export interface BlockNoteHtmlSerializer {
  serializeBlocks(blocks: readonly unknown[], cacheKey?: object): Promise<string>;
  serializeMarkdown(markdown: string): Promise<string>;
  peekBlocks(cacheKey: object): string | undefined;
  peekMarkdown(markdown: string): string | undefined;
  warmBlocks(cacheKey: object, html: string): void;
  warmMarkdown(markdown: string, html: string): void;
}

/**
 * Creates a single detached BlockNote serializer per schema, mirroring
 * Readspace's `DocumentPreview` pipeline:
 * - Lazy detached `BlockNoteEditor` (`blocksToFullHTML`)
 * - Serialized async queue with `afterPaint()` frame yielding
 * - WeakMap cache for block/document objects + bounded LRU cache for Markdown strings
 * - Synchronous `peek*` helpers so preview ↔ live editor swaps render on frame 0 without flash
 */
export function createBlockNoteHtmlSerializer<TSchema = typeof quipuEditorSchema>(
  options: BlockNoteHtmlSerializerOptions<TSchema> = {},
): BlockNoteHtmlSerializer {
  const schema = (options.schema ?? quipuEditorSchema) as typeof quipuEditorSchema;
  const isValidLink = options.isValidLink;
  const cacheLimit = options.cacheLimit ?? DEFAULT_MARKDOWN_CACHE_LIMIT;
  const sliceBudgetMs = options.sliceBudgetMs ?? DEFAULT_SLICE_BUDGET_MS;

  let detached: QuipuBlockNoteEditor | undefined;
  const blockPromises = new WeakMap<object, Promise<string>>();
  const blockResolved = new WeakMap<object, string>();
  const markdownPromises = new Map<string, Promise<string>>();
  const markdownResolved = new Map<string, string>();

  let queue: Promise<unknown> = Promise.resolve();
  let sliceStart = 0;

  const ensureEditor = (): QuipuBlockNoteEditor => {
    detached ??= CoreEditor.create({
      schema,
      disableExtensions: ["placeholder"],
      ...(isValidLink ? { links: { isValidLink } } : {}),
      _tiptapOptions: { injectCSS: false },
    }) as QuipuBlockNoteEditor;
    return detached;
  };

  const enqueue = <T,>(work: (editor: QuipuBlockNoteEditor) => T): Promise<T> => {
    const task = queue.catch(() => undefined).then(async () => {
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      if (sliceStart === 0 || now - sliceStart >= sliceBudgetMs) {
        await afterPaint();
        sliceStart = typeof performance !== "undefined" ? performance.now() : Date.now();
      }
      return work(ensureEditor());
    });
    queue = task.finally(() => {
      if (queue === task) {
        sliceStart = 0;
      }
    });
    return task;
  };

  const rememberMarkdown = (markdown: string, promise: Promise<string>) => {
    if (markdownPromises.size >= cacheLimit) {
      const oldest = markdownPromises.keys().next().value;
      if (oldest !== undefined) {
        markdownPromises.delete(oldest);
        markdownResolved.delete(oldest);
      }
    }
    markdownPromises.set(markdown, promise);
  };

  return {
    serializeBlocks(blocks: readonly unknown[], cacheKey?: object): Promise<string> {
      const key = cacheKey ?? (blocks as object);
      const existing = blockPromises.get(key);
      if (existing) return existing;
      const resolved = blockResolved.get(key);
      if (resolved !== undefined) {
        const p = Promise.resolve(resolved);
        blockPromises.set(key, p);
        return p;
      }
      const promise = enqueue(editor => editor.blocksToFullHTML(blocks as never)).then(html => {
        blockResolved.set(key, html);
        return html;
      });
      void promise.catch(() => {
        blockPromises.delete(key);
      });
      blockPromises.set(key, promise);
      return promise;
    },

    serializeMarkdown(markdown: string): Promise<string> {
      const existing = markdownPromises.get(markdown);
      if (existing) {
        // Refresh LRU position.
        markdownPromises.delete(markdown);
        markdownPromises.set(markdown, existing);
        return existing;
      }
      const resolved = markdownResolved.get(markdown);
      if (resolved !== undefined) {
        const p = Promise.resolve(resolved);
        rememberMarkdown(markdown, p);
        return p;
      }
      const promise = enqueue(editor => {
        const blocks = parseMarkdownToBlocks(markdown, editor);
        return editor.blocksToFullHTML(blocks as never);
      }).then(html => {
        markdownResolved.set(markdown, html);
        return html;
      });
      void promise.catch(() => {
        markdownPromises.delete(markdown);
      });
      rememberMarkdown(markdown, promise);
      return promise;
    },

    peekBlocks(cacheKey: object): string | undefined {
      return blockResolved.get(cacheKey);
    },

    peekMarkdown(markdown: string): string | undefined {
      return markdownResolved.get(markdown);
    },

    warmBlocks(cacheKey: object, html: string): void {
      blockResolved.set(cacheKey, html);
      blockPromises.set(cacheKey, Promise.resolve(html));
    },

    warmMarkdown(markdown: string, html: string): void {
      markdownResolved.set(markdown, html);
      rememberMarkdown(markdown, Promise.resolve(html));
    },
  };
}

export const defaultQuipuHtmlSerializer = createBlockNoteHtmlSerializer({
  schema: quipuEditorSchema,
  isValidLink: href => {
    const trimmed = href.trim();
    return trimmed.startsWith("#") || Boolean(safePreviewExternalHref(trimmed));
  },
});
