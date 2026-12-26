"use client";

import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
} from "react";
import type { ColorScheme } from "../engine/types.js";
import { whenBoardRests } from "./board-gesture.js";
import { applyCollapsedBulletsToDom } from "./bullet-collapse-html.js";
import { bulletCollapseStore, type BulletCollapseStore } from "./bullet-collapse-store.js";
import {
  defaultQuipuHtmlSerializer,
  extractBlocksPlainText,
  observePreviewVisibility,
  prepareDefaultPreviewHtml,
  safePreviewExternalHref,
  type BlockNoteHtmlSerializer,
  type PreviewHtmlResult,
} from "./document-preview.js";
import type { MarkdownBlockLike } from "./markdown.js";

const DEFAULT_LIVE_UPDATE_DEBOUNCE_MS = 200;
const DEFAULT_REST_ROOT_SELECTOR = ".q-board, .space-canvas";

export interface QuipuDocumentPreviewProps {
  /** Markdown source string. Ignored when `blocks` is provided. */
  content?: string;
  /** Pre-parsed BlockNote blocks (e.g. from a host NoteDocument). */
  blocks?: readonly MarkdownBlockLike[];
  /** Optional object identity for WeakMap caching when rendering `blocks`. */
  cacheKey?: object;
  /** Color theme matching the surrounding board or surface. */
  theme?: ColorScheme;
  /** Optional custom BlockNote HTML serializer (e.g. for hosts with custom schemas). */
  serializer?: BlockNoteHtmlSerializer;
  /** Optional bullet collapse store shared with live editors. */
  collapseStore?: BulletCollapseStore;
  /** Optional URL resolver for image blocks when using the default HTML transform. */
  resolveImage?: (src: string) => string | undefined;
  /** Optional handler when clicking `#id` reference links. */
  onOpenReference?: (id: string) => void;
  /** Optional plain-text fallback displayed before lazy BlockNote serialization finishes. */
  fallbackText?: string;
  /** Optional selector for the ancestor board container whose active gestures defer serialization. */
  restRootSelector?: string;
  /** Debounce delay (ms) when re-serializing an already-rendered preview after live edits. Defaults to 200. */
  liveUpdateDebounceMs?: number;
  /** Optional IntersectionObserver rootMargin. Defaults to "480px". */
  rootMargin?: string;
  /** Optional host HTML post-processor (overrides default image/link transform when provided). */
  transformHtml?: (rawHtml: string) => PreviewHtmlResult;
  /** Optional layout effect hook invoked synchronously after preview HTML mounts (e.g. reference label hydration). */
  onDomLayout?: (element: HTMLDivElement, meta: PreviewHtmlResult) => void;
  /** Optional effect hook invoked after preview HTML mounts, with optional cleanup (e.g. blob URL lifecycle). */
  onDomMounted?: (element: HTMLDivElement, meta: PreviewHtmlResult) => (() => void) | void;
  /** Optional link/chip activation handler. Return true to indicate the event was handled. */
  onLinkClick?: (
    event: ReactMouseEvent<HTMLDivElement> | ReactKeyboardEvent<HTMLDivElement>,
    target: HTMLElement,
  ) => boolean | void;
  /** Called after preview HTML renders or bullet collapse state updates. */
  onRendered?: () => void;
  /** Root container classes. Defaults to `"bn-root bn-container"`. */
  rootClassName?: string;
  /** Inner editor classes. Defaults to `"ProseMirror bn-editor bn-default-styles highlight-preview"`. */
  editorClassName?: string;
  /** Optional extra `data-*` attributes applied to the inner `.bn-editor` element. */
  editorDataAttributes?: Record<string, string | undefined>;
}

interface RawMarkupState {
  sourceKey: object | string;
  rawHtml: string;
}

/**
 * Shared isomorphic BlockNote document preview.
 *
 * Uses a single detached `BlockNoteEditor` serializer (`blocksToFullHTML`) with
 * `IntersectionObserver` lazy scheduling, `whenBoardRests` gesture deferral,
 * `afterPaint()` frame slicing, `BulletCollapseStore` sync, and synchronous
 * cache-hit peeking so inactive cards match live `QuipuCardEditor` layout 1:1.
 */
export const QuipuDocumentPreview = memo(function QuipuDocumentPreview({
  content = "",
  blocks,
  cacheKey,
  theme = "light",
  serializer = defaultQuipuHtmlSerializer,
  collapseStore = bulletCollapseStore,
  resolveImage,
  onOpenReference,
  fallbackText,
  restRootSelector = DEFAULT_REST_ROOT_SELECTOR,
  liveUpdateDebounceMs = DEFAULT_LIVE_UPDATE_DEBOUNCE_MS,
  rootMargin = "480px",
  transformHtml,
  onDomLayout,
  onDomMounted,
  onLinkClick,
  onRendered,
  rootClassName = "bn-root bn-container",
  editorClassName = "ProseMirror bn-editor bn-default-styles highlight-preview",
  editorDataAttributes,
}: QuipuDocumentPreviewProps): ReactElement {
  const sourceKey: object | string = blocks ? (cacheKey ?? blocks) : content;

  const peekCached = (): RawMarkupState | undefined => {
    const cached = blocks
      ? serializer.peekBlocks(cacheKey ?? blocks)
      : serializer.peekMarkdown(content);
    return cached !== undefined ? { sourceKey, rawHtml: cached } : undefined;
  };

  const [rawState, setRawState] = useState<RawMarkupState | undefined>(peekCached);
  const [visible, setVisible] = useState(() => rawState !== undefined);
  const elementRef = useRef<HTMLDivElement>(null);

  const hasMarkupRef = useRef(false);
  hasMarkupRef.current = rawState !== undefined;
  const renderedRef = useRef(onRendered);
  renderedRef.current = onRendered;
  const onDomLayoutRef = useRef(onDomLayout);
  onDomLayoutRef.current = onDomLayout;
  const onDomMountedRef = useRef(onDomMounted);
  onDomMountedRef.current = onDomMounted;
  const onLinkClickRef = useRef(onLinkClick);
  onLinkClickRef.current = onLinkClick;
  const onOpenReferenceRef = useRef(onOpenReference);
  onOpenReferenceRef.current = onOpenReference;

  // Synchronous cache hit when source changes (e.g. exiting live editor back to cached content).
  const effectiveRaw = useMemo<RawMarkupState | undefined>(() => {
    if (rawState?.sourceKey === sourceKey) return rawState;
    const cached = blocks
      ? serializer.peekBlocks(cacheKey ?? blocks)
      : serializer.peekMarkdown(content);
    if (cached !== undefined) return { sourceKey, rawHtml: cached };
    return rawState;
  }, [blocks, cacheKey, content, rawState, serializer, sourceKey]);

  const prepared = useMemo<PreviewHtmlResult | undefined>(() => {
    if (!effectiveRaw) return undefined;
    if (transformHtml) return transformHtml(effectiveRaw.rawHtml);
    return prepareDefaultPreviewHtml(effectiveRaw.rawHtml, resolveImage);
  }, [effectiveRaw, resolveImage, transformHtml]);

  const collapsedBulletIds = useSyncExternalStore(
    collapseStore.subscribe,
    collapseStore.getCollapsedSet,
    collapseStore.getCollapsedSet,
  );

  const fallback = useMemo(() => {
    if (prepared) return "";
    if (fallbackText !== undefined) return fallbackText;
    return blocks ? extractBlocksPlainText(blocks) : content;
  }, [blocks, content, fallbackText, prepared]);

  useEffect(() => {
    const target = elementRef.current;
    if (!target || visible) return;
    return observePreviewVisibility(target, () => setVisible(true), rootMargin);
  }, [rootMargin, visible]);

  useEffect(() => {
    if (!visible) return;
    const cached = blocks
      ? serializer.peekBlocks(cacheKey ?? blocks)
      : serializer.peekMarkdown(content);
    if (cached !== undefined) {
      setRawState(prev =>
        prev?.sourceKey === sourceKey && prev.rawHtml === cached
          ? prev
          : { sourceKey, rawHtml: cached },
      );
      return;
    }

    let alive = true;
    let stop: (() => void) | undefined;
    const run = () => {
      const restRoot = restRootSelector ? elementRef.current?.closest(restRootSelector) ?? null : null;
      stop = whenBoardRests(restRoot, () => {
        if (!alive || !elementRef.current?.isConnected) return;
        const job = blocks
          ? serializer.serializeBlocks(blocks, cacheKey ?? blocks)
          : serializer.serializeMarkdown(content);
        void job
          .then(rawHtml => {
            if (alive) {
              setRawState({ sourceKey, rawHtml });
            }
          })
          .catch(() => {
            if (alive) setRawState(undefined);
          });
      });
    };

    const timer = hasMarkupRef.current && liveUpdateDebounceMs > 0
      ? setTimeout(run, liveUpdateDebounceMs)
      : undefined;
    if (timer === undefined) run();
    return () => {
      alive = false;
      if (timer !== undefined) clearTimeout(timer);
      stop?.();
    };
  }, [blocks, cacheKey, content, liveUpdateDebounceMs, restRootSelector, serializer, sourceKey, visible]);

  useLayoutEffect(() => {
    if (!prepared || !elementRef.current) return;
    onDomLayoutRef.current?.(elementRef.current, prepared);
  }, [prepared, onDomLayout]);

  useEffect(() => {
    if (!prepared || !elementRef.current) return;
    return onDomMountedRef.current?.(elementRef.current, prepared);
  }, [prepared, onDomMounted]);

  useLayoutEffect(() => {
    if (!prepared || !elementRef.current) return;
    if (applyCollapsedBulletsToDom(elementRef.current, collapsedBulletIds)) {
      renderedRef.current?.();
    }
  }, [prepared, collapsedBulletIds]);

  useLayoutEffect(() => {
    renderedRef.current?.();
  }, [prepared]);

  const handleLinkEvent = (
    event: ReactMouseEvent<HTMLDivElement> | ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    const target =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>("[data-reference-id], [data-reference-href], a[href]")
        : null;
    if (!target) return;
    if (event.type === "keydown" && !["Enter", " "].includes((event as ReactKeyboardEvent).key)) {
      return;
    }
    if (onLinkClickRef.current?.(event, target) === true) return;

    const refHref = target.dataset.referenceHref;
    const href = target.getAttribute("href") ?? "";
    if (refHref !== undefined || href.startsWith("#")) {
      event.preventDefault();
      event.stopPropagation();
      const id = refHref ?? href.slice(1);
      onOpenReferenceRef.current?.(id);
      return;
    }
    if (!safePreviewExternalHref(href)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  return (
    <div className={rootClassName} data-color-scheme={theme}>
      <div
        ref={elementRef}
        className={editorClassName}
        onClick={handleLinkEvent}
        onKeyDown={handleLinkEvent}
        {...editorDataAttributes}
        {...(prepared ? { dangerouslySetInnerHTML: { __html: prepared.html } } : { children: fallback })}
      />
    </div>
  );
});
