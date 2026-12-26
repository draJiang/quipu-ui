"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type MutableRefObject,
  type PointerEvent,
} from "react";
import { en } from "@blocknote/core/locales";
import { BlockNoteViewRaw, useCreateBlockNote } from "@blocknote/react";
import { TextSelection } from "@tiptap/pm/state";
import type { ColorScheme } from "../engine/types.js";
import {
  defaultBoardSelectionStore,
  type BoardSelectionStore,
} from "./board-selection.js";
import { bulletCollapseStore, type BulletCollapseStore } from "./bullet-collapse-store.js";
import {
  defaultQuipuHtmlSerializer,
  safePreviewExternalHref,
  type BlockNoteHtmlSerializer,
} from "./document-preview.js";
import { editorBulletCollapse } from "./editor-bullet-collapse.js";
import { editorDivider } from "./editor-divider.js";
import { editorIme } from "./editor-ime.js";
import { editorPlaceholder } from "./editor-placeholder.js";
import { whenEditorImagesReady } from "./image-ready.js";
import { parseMarkdownToBlocks, serializeBlocksToMarkdown } from "./markdown.js";
import {
  quipuEditorSchema,
  type QuipuBlockNoteEditor,
  type QuipuEditorBlock,
} from "./schema.js";

export const DEFAULT_CARD_EDITOR_PLACEHOLDER = "Enter text";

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
  /** Whether blurring outside the editor automatically commits. Defaults to true. */
  commitOnBlur?: boolean;
  /** Optional click coordinates to place the caret where the user clicked on the card. */
  initialClientPoint?: { x: number; y: number };
  /** Optional key for saving/restoring ProseMirror caret selection across unmounts. */
  selectionKey?: string;
  /** Optional custom selection store; defaults to the shared BoardSelectionStore. */
  selectionStore?: BoardSelectionStore;
  /** Optional custom bullet collapse store; defaults to the shared BulletCollapseStore. */
  collapseStore?: BulletCollapseStore;
  /** Optional serializer cache warmed on commit/escape so exiting to preview renders on frame 0. */
  previewSerializer?: BlockNoteHtmlSerializer;
  /** Optional ref populated with the underlying BlockNoteEditor instance. */
  editorRef?: MutableRefObject<QuipuBlockNoteEditor | null>;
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
  /** Called when pressing ArrowUp with a collapsed caret at the very start of the document. */
  onArrowUpAtStart?: () => void;
  /** Called once the editor DOM and inline images are ready for zero-flash reveal. */
  onReady?: () => void;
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
 * bullets, caret persistence, zero-flash readiness signaling, and CJK IME safety)
 * with zero Tailwind or desktop-host coupling.
 */
export function QuipuCardEditor({
  initialMarkdown,
  theme = "light",
  placeholder = DEFAULT_CARD_EDITOR_PLACEHOLDER,
  ariaLabel = "Card text",
  autoFocus = true,
  commitOnBlur = true,
  initialClientPoint,
  selectionKey,
  selectionStore = defaultBoardSelectionStore,
  collapseStore = bulletCollapseStore,
  previewSerializer = defaultQuipuHtmlSerializer,
  editorRef,
  resolveImage,
  onOpenReference,
  onChange,
  onCommit,
  onEscape,
  onArrowUpAtStart,
  onReady,
  onContentHeightChange,
  onCompositionChange,
  className = "",
}: QuipuCardEditorProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const composingRef = useRef(false);
  const dirtyRef = useRef(false);
  const finishedRef = useRef(false);
  const selectionReadyRef = useRef(false);
  const initialMarkdownRef = useRef(initialMarkdown);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;
  const onArrowUpAtStartRef = useRef(onArrowUpAtStart);
  onArrowUpAtStartRef.current = onArrowUpAtStart;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onHeightRef = useRef(onContentHeightChange);
  onHeightRef.current = onContentHeightChange;
  const onCompositionRef = useRef(onCompositionChange);
  onCompositionRef.current = onCompositionChange;
  const resolveImageRef = useRef(resolveImage);
  resolveImageRef.current = resolveImage;
  const onOpenReferenceRef = useRef(onOpenReference);
  onOpenReferenceRef.current = onOpenReference;
  const selectionKeyRef = useRef(selectionKey);
  selectionKeyRef.current = selectionKey;
  const selectionStoreRef = useRef(selectionStore);
  selectionStoreRef.current = selectionStore;
  const previewSerializerRef = useRef(previewSerializer);
  previewSerializerRef.current = previewSerializer;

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
        return trimmed.startsWith("#") || Boolean(safePreviewExternalHref(trimmed));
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
        const safe = safePreviewExternalHref(href);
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
        store: collapseStore,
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

  useEffect(() => {
    if (!editorRef) return;
    editorRef.current = editor;
    return () => {
      if (editorRef.current === editor) editorRef.current = null;
    };
  }, [editor, editorRef]);

  const saveCurrentSelection = () => {
    const key = selectionKeyRef.current;
    if (!key || !selectionReadyRef.current) return;
    const tiptap = editor._tiptapEditor;
    if (!tiptap || tiptap.isDestroyed) return;
    const { anchor, head } = tiptap.state.selection;
    selectionStoreRef.current.set(key, { anchor, head });
  };

  useEffect(() => {
    const tiptap = editor._tiptapEditor;
    const onSelectionUpdate = () => saveCurrentSelection();
    tiptap?.on("selectionUpdate", onSelectionUpdate);
    tiptap?.on("update", onSelectionUpdate);
    return () => {
      saveCurrentSelection();
      tiptap?.off("selectionUpdate", onSelectionUpdate);
      tiptap?.off("update", onSelectionUpdate);
    };
  }, [editor]);

  const measureContentHeight = () => {
    const group = rootRef.current?.querySelector<HTMLElement>(".bn-block-group");
    if (group) onHeightRef.current?.(group.offsetHeight);
  };

  const currentMarkdown = () =>
    dirtyRef.current
      ? serializeBlocksToMarkdown(editor.document)
      : initialMarkdownRef.current;

  const warmPreviewCache = (markdown: string) => {
    try {
      const html = editor.blocksToFullHTML(editor.document);
      if (html) {
        previewSerializerRef.current.warmMarkdown(markdown, html);
      }
    } catch {
      // Non-fatal if editor is already torn down.
    }
  };

  const finishCommit = (reason: "blur" | "shortcut") => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    saveCurrentSelection();
    if (dirtyRef.current) measureContentHeight();
    const md = currentMarkdown();
    warmPreviewCache(md);
    onCommitRef.current?.(md, dirtyRef.current, reason);
  };

  const finishEscape = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    saveCurrentSelection();
    if (dirtyRef.current) measureContentHeight();
    const md = currentMarkdown();
    warmPreviewCache(md);
    if (onEscapeRef.current) {
      onEscapeRef.current(md, dirtyRef.current);
    } else {
      onCommitRef.current?.(md, dirtyRef.current, "shortcut");
    }
  };

  // Focus editor on mount and place caret at click coordinates, saved selection, or end.
  const initialPointRef = useRef(initialClientPoint);
  useEffect(() => {
    if (!autoFocus) {
      selectionReadyRef.current = true;
      return;
    }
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
          const key = selectionKeyRef.current;
          const saved = key ? selectionStoreRef.current.get(key) : undefined;
          if (saved) {
            const max = view.state.doc.content.size;
            const anchor = Math.max(0, Math.min(max, saved.anchor));
            const head = Math.max(0, Math.min(max, saved.head));
            const selection = TextSelection.between(
              view.state.doc.resolve(anchor),
              view.state.doc.resolve(head),
            );
            view.dispatch(view.state.tr.setSelection(selection).setMeta("addToHistory", false));
          } else {
            const endPos = Math.max(0, view.state.doc.content.size);
            const selection = TextSelection.near(view.state.doc.resolve(endPos), -1);
            view.dispatch(view.state.tr.setSelection(selection).setMeta("addToHistory", false));
          }
        }
        selectionReadyRef.current = true;
        view.focus();
      } catch {
        selectionReadyRef.current = true;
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

  // Signal zero-flash readiness once DOM & any inline BlockNote images have settled.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    return whenEditorImagesReady(root, () => {
      onReadyRef.current?.();
    });
  }, []);

  // Observe inner block group height for live auto-height growth while typing.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || typeof ResizeObserver === "undefined") return;
    let observer: ResizeObserver | null = null;
    let observed: HTMLElement | null = null;
    let frame = 0;

    const measure = () => {
      if (!dirtyRef.current) return;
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
          if (!dirtyRef.current || frame) return;
          frame = requestAnimationFrame(() => {
            frame = 0;
            measure();
          });
        });
        observer.observe(group);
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
      return;
    }
    if (
      event.key === "ArrowUp"
      && !event.shiftKey
      && !event.metaKey
      && !event.ctrlKey
      && !event.altKey
      && onArrowUpAtStartRef.current
    ) {
      try {
        const view = editor.prosemirrorView;
        const { selection } = view.state;
        if (selection.empty) {
          const atStart = view.endOfTextblock("up") && selection.$from.pos <= 3;
          if (atStart) {
            event.preventDefault();
            event.stopPropagation();
            onArrowUpAtStartRef.current();
          }
        }
      } catch {
        // Ignore if ProseMirror view is unavailable.
      }
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
  };

  const handleBlurCapture = (event: FocusEvent<HTMLDivElement>) => {
    if (!commitOnBlur) return;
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
