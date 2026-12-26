"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import { en } from "@blocknote/core/locales";
import { BlockNoteViewRaw, useCreateBlockNote } from "@blocknote/react";
import { TextSelection } from "@tiptap/pm/state";
import type { ColorScheme } from "../engine/types.js";
import { BulletCollapseStore } from "./bullet-collapse-store.js";
import { editorBulletCollapse } from "./editor-bullet-collapse.js";
import { editorDivider } from "./editor-divider.js";
import { editorIme } from "./editor-ime.js";
import { editorPlaceholder } from "./editor-placeholder.js";
import { parseMarkdownToBlocks, serializeBlocksToMarkdown } from "./markdown.js";
import { quipuEditorSchema, type QuipuEditorBlock } from "./schema.js";

export const DEFAULT_CARD_EDITOR_PLACEHOLDER = "Enter text";

function safeExternalHref(href: string): string | null {
  const trimmed = href.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:") {
      return parsed.href;
    }
  } catch {
    // Reject malformed or relative URLs.
  }
  return null;
}

export interface QuipuCardEditorProps {
  /** Initial Markdown source to edit. */
  initialMarkdown: string;
  /** Color theme matching the surrounding board/surface. */
  theme?: ColorScheme;
  /** Static placeholder shown on an empty focused paragraph. Defaults to "Enter text". */
  placeholder?: string;
  /** Accessible label for the contenteditable textbox. Defaults to "Card text". */
  ariaLabel?: string;
  /** Focus the editor on mount. Defaults to true. */
  autoFocus?: boolean;
  /** Optional click coordinates to place the caret where the user clicked on the card. */
  initialClientPoint?: { x: number; y: number };
  /** Optional custom bullet collapse store; defaults to an isolated per-editor store. */
  collapseStore?: BulletCollapseStore;
  /** Optional URL resolver for image blocks. */
  resolveImage?: (src: string) => string | undefined;
  /** Optional handler when clicking `#id` reference links. */
  onOpenReference?: (id: string) => void;
  /** Called on every user edit with serialized Markdown. */
  onChange?: (markdown: string, blocks: QuipuEditorBlock[]) => void;
  /** Called when editing ends via blur or Cmd/Ctrl+Enter. */
  onCommit?: (markdown: string, dirty: boolean, reason?: "blur" | "shortcut") => void;
  /** Called when pressing Escape. Includes latest Markdown and whether any edit occurred. */
  onEscape?: (markdown: string, dirty: boolean) => void;
  /** Called whenever the inner block group height changes (for card auto-height). */
  onContentHeightChange?: (contentHeight: number) => void;
  /** Called when IME composition state changes. */
  onCompositionChange?: (composing: boolean) => void;
  /** Extra CSS class name on the editor surface wrapper. */
  className?: string;
}

/**
 * Shared Readspace-grade BlockNote card editor component.
 *
 * Provides live WYSIWYG Markdown editing (headings, lists, checklists, quotes,
 * code blocks, dividers, tables, `==highlight==`, Tab indentation, collapsible
 * bullets, and CJK IME safety) with zero Tailwind or desktop-host coupling.
 */
export function QuipuCardEditor({
  initialMarkdown,
  theme = "light",
  placeholder = DEFAULT_CARD_EDITOR_PLACEHOLDER,
  ariaLabel = "Card text",
  autoFocus = true,
  initialClientPoint,
  collapseStore,
  resolveImage,
  onOpenReference,
  onChange,
  onCommit,
  onEscape,
  onContentHeightChange,
  onCompositionChange,
  className = "",
}: QuipuCardEditorProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  const dirtyRef = useRef(false);
  const finishedRef = useRef(false);
  const initialMarkdownRef = useRef(initialMarkdown);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;
  const onHeightRef = useRef(onContentHeightChange);
  onHeightRef.current = onContentHeightChange;
  const onCompositionRef = useRef(onCompositionChange);
  onCompositionRef.current = onCompositionChange;
  const resolveImageRef = useRef(resolveImage);
  resolveImageRef.current = resolveImage;
  const onOpenReferenceRef = useRef(onOpenReference);
  onOpenReferenceRef.current = onOpenReference;

  const localCollapseStore = useMemo(
    () => collapseStore ?? new BulletCollapseStore({ storage: undefined }),
    [collapseStore],
  );

  const initialBlocks = useMemo(
    () => parseMarkdownToBlocks(initialMarkdownRef.current),
    [],
  );

  const editor = useCreateBlockNote({
    schema: quipuEditorSchema,
    initialContent: initialBlocks.length ? initialBlocks : undefined,
    dictionary: {
      ...en,
      placeholders: {
        ...en.placeholders,
        default: placeholder,
      },
    },
    domAttributes: {
      editor: {
        role: "textbox",
        "aria-multiline": "true",
        ...(ariaLabel ? { "aria-label": ariaLabel } : {}),
      },
    },
    links: {
      isValidLink: href => {
        const trimmed = href.trim();
        return trimmed.startsWith("#") || Boolean(safeExternalHref(trimmed));
      },
      onClick: event => {
        if (event.defaultPrevented || event.button !== 0 || !(event.target instanceof Element)) return false;
        const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
        if (!anchor) return false;
        const href = anchor.getAttribute("href") ?? "";
        if (href.startsWith("#") && onOpenReferenceRef.current) {
          event.preventDefault();
          event.stopPropagation();
          onOpenReferenceRef.current(href.slice(1));
          return true;
        }
        const safe = safeExternalHref(href);
        if (safe) {
          event.preventDefault();
          event.stopPropagation();
          window.open(safe, "_blank", "noopener,noreferrer");
          return true;
        }
        return false;
      },
    },
    resolveFileUrl: async url => {
      const resolver = resolveImageRef.current;
      return resolver ? (resolver(url) ?? "") : url;
    },
    _tiptapOptions: { injectCSS: false },
    tabBehavior: "prefer-indent",
    disableExtensions: ["sideMenu", "placeholder"],
    extensions: [
      editorPlaceholder({ defaultText: placeholder }),
      editorDivider({}),
      editorBulletCollapse({
        store: localCollapseStore,
        onCollapseChange: () => {
          const group = rootRef.current?.querySelector<HTMLElement>(".bn-block-group");
          if (group) onHeightRef.current?.(group.offsetHeight);
        },
      }),
      editorIme({
        onCompositionChange: active => {
          composingRef.current = active;
          onCompositionRef.current?.(active);
        },
      }),
    ],
  });

  const measureContentHeight = () => {
    const group = rootRef.current?.querySelector<HTMLElement>(".bn-block-group");
    if (group) onHeightRef.current?.(group.offsetHeight);
  };

  const currentMarkdown = () =>
    dirtyRef.current
      ? serializeBlocksToMarkdown(editor.document)
      : initialMarkdownRef.current;

  const finishCommit = (reason: "blur" | "shortcut") => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    if (dirtyRef.current) measureContentHeight();
    onCommitRef.current?.(currentMarkdown(), dirtyRef.current, reason);
  };

  const finishEscape = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    if (dirtyRef.current) measureContentHeight();
    const md = currentMarkdown();
    if (onEscapeRef.current) {
      onEscapeRef.current(md, dirtyRef.current);
    } else {
      onCommitRef.current?.(md, dirtyRef.current, "shortcut");
    }
  };

  // Focus editor on mount and place caret near the click coordinates when provided.
  const initialPointRef = useRef(initialClientPoint);
  useEffect(() => {
    if (!autoFocus) return;
    let cancelled = false;
    const focusNow = () => {
      if (cancelled || editor._tiptapEditor?.isDestroyed || editor.headless) return;
      try {
        const view = editor.prosemirrorView;
        const point = initialPointRef.current;
        if (point) {
          const hit = view.posAtCoords({ left: point.x, top: point.y });
          if (hit && typeof hit.pos === "number") {
            const clamped = Math.max(0, Math.min(view.state.doc.content.size, hit.pos));
            const selection = TextSelection.near(view.state.doc.resolve(clamped));
            view.dispatch(view.state.tr.setSelection(selection).setMeta("addToHistory", false));
          }
        } else {
          const endPos = Math.max(0, view.state.doc.content.size);
          const selection = TextSelection.near(view.state.doc.resolve(endPos), -1);
          view.dispatch(view.state.tr.setSelection(selection).setMeta("addToHistory", false));
        }
        view.focus();
      } catch {
        try {
          editor.focus();
        } catch {
          // Editor may have unmounted mid-frame.
        }
      }
    };
    const frame = requestAnimationFrame(focusNow);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [autoFocus, editor]);

  // Observe inner block group height for live auto-height growth while typing.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    let observer: ResizeObserver | null = null;
    let observed: HTMLElement | null = null;
    let frame = 0;

    const measure = () => {
      const group = root.querySelector<HTMLElement>(".bn-block-group");
      if (group) onHeightRef.current?.(group.offsetHeight);
    };

    const attach = () => {
      const group = root.querySelector<HTMLElement>(".bn-block-group");
      if (group === observed) return;
      observer?.disconnect();
      observer = null;
      observed = group;
      if (group) {
        observer = new ResizeObserver(() => {
          if (frame) return;
          frame = requestAnimationFrame(() => {
            frame = 0;
            measure();
          });
        });
        observer.observe(group);
        measure();
      }
    };

    attach();
    const mutation = typeof MutationObserver !== "undefined"
      ? new MutationObserver(() => attach())
      : null;
    mutation?.observe(root, { childList: true, subtree: true });

    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer?.disconnect();
      mutation?.disconnect();
    };
  }, []);

  const handleKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    const native = event.nativeEvent;
    if (composingRef.current || native.isComposing || native.keyCode === 229) {
      event.stopPropagation();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      finishEscape();
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      finishCommit("shortcut");
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
  };

  const handleBlurCapture = (event: FocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget as Node | null;
    if (nextTarget && rootRef.current?.contains(nextTarget)) return;
    if (composingRef.current) return;
    finishCommit("blur");
  };

  const stopEvent = (event: PointerEvent<HTMLDivElement> | MouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
  };

  return (
    <div
      ref={rootRef}
      data-card-editor=""
      data-theme={theme}
      className={`q-ui q-card-editor-surface board-editor-surface nodrag nopan nowheel ${className}`.trim()}
      onPointerDown={stopEvent}
      onDoubleClick={stopEvent}
      onKeyDownCapture={handleKeyDownCapture}
      onKeyDown={handleKeyDown}
      onBlurCapture={handleBlurCapture}
    >
      <BlockNoteViewRaw
        editor={editor}
        theme={theme}
        sideMenu={false}
        slashMenu={false}
        formattingToolbar={false}
        linkToolbar={false}
        filePanel={false}
        tableHandles={false}
        emojiPicker={false}
        comments={false}
        onChange={() => {
          dirtyRef.current = true;
          measureContentHeight();
          const blocks = editor.document;
          onChangeRef.current?.(serializeBlocksToMarkdown(blocks), blocks);
        }}
      />
    </div>
  );
}
