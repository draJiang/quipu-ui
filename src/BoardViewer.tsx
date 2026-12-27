"use client";

import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from "react";
import {
  BoardContextMenu,
  EdgeFloatingToolbar,
  EdgeLabelEditor,
  GroupMenuButton,
  GroupRenameEditor,
  MultiSelectionBar,
  computeEdgeLabelEditorPosition,
  computeEdgeToolbarPosition,
  type BoardContextMenuSession,
} from "./chrome/index.js";
import {
  computeEdgeAutoPanDelta,
  createAutoPanArmState,
  updateAutoPanArmState,
  type AutoPanArmState,
} from "./engine/auto-pan.js";
import { oppositeLinkSide } from "./engine/bezier.js";
import { partitionGroupSelection } from "./engine/board-group-geometry.js";
import {
  applyWheelCamera,
  centerWorldRect,
  clampCameraCoordinate,
  fitWorldBounds,
  panByScreenDelta,
  revealWorldRect,
  screenToWorld,
  visibleWorldRect,
  worldToScreen,
  zoomAtScreenPoint,
} from "./engine/camera.js";
import { normalizeCardColor, type CardColor } from "./engine/card-colors.js";
import { DRAG_THRESHOLD_PX, DragResolver } from "./engine/drag.js";
import { cursorForResizeHandle, resolvePointerHover } from "./engine/link-dot.js";
import {
  GROUP_MENU_GAP_PX,
  measureGroupLabelScreenMetrics,
  resizeCardRect,
  resizeGroupFrame,
} from "./engine/scene-store.js";
import { rectsIntersect } from "./engine/spatial-grid.js";
import {
  boardThemeTokens,
  type BoardCameraState,
  type LinkArrow,
  type Point,
  type Rect,
  type ResizeHandle,
  type Size,
} from "./engine/types.js";
import { createStore, linkPreview, paint, syncStoreScene, type LinkStart } from "./board-runtime.js";
import { CardFrame, hasCardTitleBar } from "./DocumentView.js";
import {
  BoardScrollStore,
  BoardSelectionStore,
  BulletCollapseStore,
  DEFAULT_CARD_EDITOR_PLACEHOLDER,
  QuipuCardEditor,
  QuipuNoteTitle,
  normalizeSubmittedNoteTitle,
  setBoardRootGesturing,
  type QuipuBlockNoteEditor,
} from "./editor/index.js";
import { applyBoardEdit, computeGroupFrame, nextGroupName } from "./scene.js";
import type { BoardEdit, BoardFocusOptions, BoardProps, BoardScene, Card, Edge, Side } from "./types.js";

const SIDES: readonly Side[] = ["top", "right", "bottom", "left"];
const DEFAULT_TEXT_CARD_SIZE = { width: 320, height: 96 };
const DEFAULT_HIGHLIGHT_NOTE_PLACEHOLDER = "Write your thoughts…";
const CARD_AUTO_HEIGHT_MAX = 800;
const DUPLICATE_OFFSET_WORLD = 28;

function isInlineEditableCard(card: Pick<Card, "kind"> | undefined): boolean {
  return card?.kind === "text" || card?.kind === "note" || card?.kind === "highlight";
}

function resolveInlineEditEntry(
  card: Card,
  surfaceEl: HTMLElement | null,
  clientX: number,
  clientY: number,
): { focusTitle: boolean; clickPoint: { x: number; y: number } | undefined } {
  const cardEl = surfaceEl?.querySelector<HTMLElement>(
    `[data-quipu-card="${CSS.escape(card.id)}"]`,
  );
  if (card.kind === "highlight") {
    const headerRect = cardEl
      ?.querySelector<HTMLElement>("[data-highlight-header]")
      ?.getBoundingClientRect();
    const clickedHeader = Boolean(
      headerRect
      && clientX >= headerRect.left
      && clientX <= headerRect.right
      && clientY >= headerRect.top
      && clientY <= headerRect.bottom,
    );
    return {
      focusTitle: false,
      clickPoint: clickedHeader ? undefined : { x: clientX, y: clientY },
    };
  }
  const titleRect = cardEl
    ?.querySelector<HTMLElement>("[data-note-title-bar]")
    ?.getBoundingClientRect();
  const clickedTitle = Boolean(
    titleRect
    && clientX >= titleRect.left
    && clientX <= titleRect.right
    && clientY >= titleRect.top
    && clientY <= titleRect.bottom,
  );
  return {
    focusTitle: clickedTitle,
    clickPoint: clickedTitle ? undefined : { x: clientX, y: clientY },
  };
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const normalizeRect = (a: Point, b: Point): Rect => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(b.x - a.x),
  height: Math.abs(b.y - a.y),
});

interface Modifiers {
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

type GestureCommon = {
  camera: BoardCameraState;
  currentCamera: BoardCameraState;
  scene: BoardProps["scene"];
  dragged: boolean;
  modifiers: Modifiers;
  arm?: AutoPanArmState;
};

type Gesture =
  | (GestureCommon & { kind: "pinch"; start: Point; distance: number })
  | (GestureCommon & { kind: "pan"; id: number; start: Point })
  | (GestureCommon & {
      kind: "card";
      id: number;
      start: Point;
      startWorld: Point;
      card: Card;
      clone: boolean;
      shiftKey: boolean;
      origins: Map<string, Point>;
      coDragOrigins: Map<string, Point>;
      groupOrigins: Map<string, Rect>;
    })
  | (GestureCommon & {
      kind: "resize-card";
      id: number;
      start: Point;
      startWorld: Point;
      cardId: string;
      handle: ResizeHandle;
      originRect: Rect;
      minWidth: number;
      minHeight: number;
      keepAspectRatio: boolean;
    })
  | (GestureCommon & {
      kind: "group";
      id: number;
      start: Point;
      startWorld: Point;
      groupId: string;
      originFrame: Rect;
      memberOrigins: Map<string, Point>;
      nestedGroupOrigins: Map<string, Rect>;
      selectionCards?: Map<string, Point>;
      selectionGroups?: Map<string, Rect>;
    })
  | (GestureCommon & {
      kind: "resize-group";
      id: number;
      start: Point;
      startWorld: Point;
      groupId: string;
      handle: ResizeHandle;
      originFrame: Rect;
    })
  | (GestureCommon & {
      kind: "link";
      id: number;
      start: Point;
      from: LinkStart;
      reconnectEdgeId?: string;
      movingEnd?: "source" | "target";
    })
  | (GestureCommon & {
      kind: "marquee";
      id: number;
      start: Point;
      startWorld: Point;
    });

interface LiveTransform {
  cardRects?: ReadonlyMap<string, Rect>;
  cloneGhosts?: readonly { source: Card; x: number; y: number }[];
}

function nextId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable
    || Boolean(target.closest("input, textarea, select, [contenteditable='true']"))
  );
}

const Body = memo(function Body({
  card,
  renderCard,
  theme,
  resolveImage,
  onOpenReference,
  collapseStore,
  scrollStore,
  editable,
}: Pick<BoardProps, "renderCard" | "resolveImage" | "onOpenReference"> & {
  card: Card;
  theme: "light" | "dark";
  collapseStore: BulletCollapseStore;
  scrollStore: BoardScrollStore;
  editable: boolean;
}) {
  const frameRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const node = frameRef.current;
    if (!node) return;
    return scrollStore.bind(card.id, node);
  }, [card.id, scrollStore]);
  const syncScroll = useCallback(() => {
    const node = frameRef.current;
    if (node) scrollStore.apply(card.id, node);
  }, [card.id, scrollStore]);

  const custom = renderCard?.(card);
  const emptyTextPlaceholder =
    custom === undefined && editable && card.kind === "text" && !(card.content ?? "").trim() ? (
      <div className="q-text-placeholder">{DEFAULT_CARD_EDITOR_PLACEHOLDER}</div>
    ) : undefined;
  return (
    <CardFrame
      card={card}
      theme={theme}
      resolveImage={resolveImage}
      onOpenReference={onOpenReference}
      collapseStore={collapseStore}
      onRendered={syncScroll}
      frameRef={frameRef}
    >
      {custom ?? emptyTextPlaceholder}
    </CardFrame>
  );
});

interface CardEditCommitPayload {
  content: string;
  title?: string;
  dirty: boolean;
}

function CardTextEditor({
  card,
  theme,
  initialClientPoint,
  focusTitle = false,
  collapseStore,
  scrollStore,
  selectionStore,
  resolveImage,
  onOpenReference,
  onReady,
  onCommit,
  onEscape,
  onHeightChange,
  registerFlush,
}: {
  card: Card;
  theme: "light" | "dark";
  initialClientPoint?: { x: number; y: number };
  focusTitle?: boolean;
  collapseStore: BulletCollapseStore;
  scrollStore: BoardScrollStore;
  selectionStore: BoardSelectionStore;
  resolveImage?: BoardProps["resolveImage"];
  onOpenReference?: BoardProps["onOpenReference"];
  onReady?: () => void;
  onCommit: (payload: CardEditCommitPayload, reason?: "blur" | "shortcut") => void;
  onEscape: (payload: CardEditCommitPayload) => void;
  onHeightChange: (nextHeight: number) => void;
  registerFlush: (flush: (() => void) | null) => void;
}) {
  const isHighlight = card.kind === "highlight";
  const hasEditableTitle = hasCardTitleBar(card);
  const frameRef = useRef<HTMLElement>(null);
  const titleInputRef = useRef<HTMLTextAreaElement | null>(null);
  const bodyEditorRef = useRef<QuipuBlockNoteEditor | null>(null);

  const [draftTitle, setDraftTitle] = useState(card.title ?? "");
  const initialTitleRef = useRef(card.title ?? "");
  const latestTitleRef = useRef(card.title ?? "");
  const latestMarkdownRef = useRef(card.content ?? "");
  const dirtyBodyRef = useRef(false);
  const dirtyTitleRef = useRef(false);
  const bodyComposingRef = useRef(false);
  const titleComposingRef = useRef(false);
  const finishedRef = useRef(false);

  useLayoutEffect(() => {
    const node = frameRef.current;
    if (!node) return;
    return scrollStore.bind(card.id, node);
  }, [card.id, scrollStore]);

  const buildPayload = (overrideMarkdown?: string, overrideBodyDirty?: boolean, overrideTitle?: string): CardEditCommitPayload => {
    const content = overrideMarkdown ?? latestMarkdownRef.current;
    const rawTitle = overrideTitle ?? latestTitleRef.current;
    const titleEdited = hasEditableTitle && (dirtyTitleRef.current || overrideTitle !== undefined);
    const normalizedTitle = titleEdited ? normalizeSubmittedNoteTitle(rawTitle) : undefined;
    const titleDirty = Boolean(titleEdited && normalizedTitle !== initialTitleRef.current);
    const bodyDirty = overrideBodyDirty ?? dirtyBodyRef.current;
    return {
      content,
      ...(titleDirty ? { title: normalizedTitle } : {}),
      dirty: Boolean(bodyDirty || titleDirty),
    };
  };

  const handleCommit = useCallback(
    (payload: CardEditCommitPayload, reason?: "blur" | "shortcut") => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      onCommit(payload, reason);
    },
    [onCommit],
  );

  const handleEscape = useCallback(
    (payload: CardEditCommitPayload) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      onEscape(payload);
    },
    [onEscape],
  );

  useEffect(() => {
    registerFlush(() => handleCommit(buildPayload()));
    return () => registerFlush(null);
  }, [handleCommit, registerFlush]);

  const focusBodyStart = useCallback(() => {
    const tiptap = bodyEditorRef.current?._tiptapEditor;
    if (!tiptap || tiptap.isDestroyed) return;
    tiptap.commands.focus("start");
  }, []);

  const focusTitleEnd = useCallback(() => {
    const el = titleInputRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);

  const handleContainerBlurCapture = (event: React.FocusEvent<HTMLDivElement>) => {
    const nextTarget = event.relatedTarget as Node | null;
    if (nextTarget && frameRef.current?.contains(nextTarget)) return;
    if (bodyComposingRef.current || titleComposingRef.current) return;
    handleCommit(buildPayload(), "blur");
  };

  return (
    <div style={{ width: "100%", height: "100%" }} onBlurCapture={handleContainerBlurCapture}>
      <CardFrame
        card={card}
        theme={theme}
        resolveImage={resolveImage}
        onOpenReference={onOpenReference}
        collapseStore={collapseStore}
        frameRef={frameRef}
      >
        {isHighlight && (card.title || card.quote) ? (
          <div className="q-highlight-header" data-highlight-header="">
            {card.title ? <div className="q-source">{card.title}</div> : null}
            {card.quote ? <blockquote className="quipu-highlight-quote">{card.quote}</blockquote> : null}
          </div>
        ) : hasEditableTitle ? (
          <QuipuNoteTitle
            value={draftTitle}
            variant="card"
            autoSelect={focusTitle}
            inputRef={titleInputRef}
            onChange={nextTitle => {
              dirtyTitleRef.current = true;
              latestTitleRef.current = nextTitle;
              setDraftTitle(nextTitle);
            }}
            onCommit={normalizedTitle => {
              if (normalizedTitle !== initialTitleRef.current) {
                dirtyTitleRef.current = true;
              }
              latestTitleRef.current = normalizedTitle;
              setDraftTitle(normalizedTitle);
            }}
            onCommitShortcut={normalizedTitle => {
              latestTitleRef.current = normalizedTitle;
              setDraftTitle(normalizedTitle);
              handleCommit(buildPayload(undefined, undefined, normalizedTitle), "shortcut");
            }}
            onEscape={normalizedTitle => {
              latestTitleRef.current = normalizedTitle;
              setDraftTitle(normalizedTitle);
              handleEscape(buildPayload(undefined, undefined, normalizedTitle));
            }}
            onFocusBody={focusBodyStart}
            onCompositionChange={composing => {
              titleComposingRef.current = composing;
            }}
          />
        ) : null}
        <QuipuCardEditor
          initialMarkdown={card.content ?? ""}
          theme={theme}
          ariaLabel={isHighlight ? "Highlight note" : "Card text"}
          placeholder={isHighlight ? DEFAULT_HIGHLIGHT_NOTE_PLACEHOLDER : DEFAULT_CARD_EDITOR_PLACEHOLDER}
          autoFocus={!focusTitle}
          commitOnBlur={false}
          initialClientPoint={focusTitle ? undefined : initialClientPoint}
          selectionKey={card.id}
          selectionStore={selectionStore}
          collapseStore={collapseStore}
          editorRef={bodyEditorRef}
          resolveImage={resolveImage}
          onOpenReference={onOpenReference}
          onReady={() => {
            if (frameRef.current) scrollStore.apply(card.id, frameRef.current);
            onReady?.();
          }}
          onArrowUpAtStart={hasEditableTitle ? focusTitleEnd : undefined}
          onCompositionChange={composing => {
            bodyComposingRef.current = composing;
          }}
          onChange={markdown => {
            dirtyBodyRef.current = true;
            latestMarkdownRef.current = markdown;
          }}
          onCommit={(markdown, dirty, reason) =>
            handleCommit(buildPayload(markdown, dirty), reason)
          }
          onEscape={(markdown, dirty) =>
            handleEscape(buildPayload(markdown, dirty))
          }
          onContentHeightChange={contentHeight => {
            const headerEl = frameRef.current?.querySelector<HTMLElement>(
              isHighlight ? "[data-highlight-header]" : "[data-note-title-bar]",
            );
            const headerExtra = headerEl ? headerEl.offsetHeight : 0;
            // 32px vertical frame padding (1rem top + 1rem bottom) + 2px border.
            const desired = Math.ceil(contentHeight + headerExtra + 34);
            const clamped = Math.max(card.height, Math.min(CARD_AUTO_HEIGHT_MAX, desired));
            if (clamped > card.height) {
              onHeightChange(clamped);
            }
          }}
        />
      </CardFrame>
    </div>
  );
}

/**
 * Controlled interactive board viewer/editor.
 * Omit `onChange` for browse-only mode.
 */
export function BoardViewer({
  scene,
  onChange,
  features,
  creationTool = "select",
  onCreationToolChange,
  theme = "light",
  renderCard,
  resolveImage,
  onOpenReference,
  collapseStore: externalCollapseStore,
  onFocusCard,
  onZoomChange,
  ref,
  className = "",
  label = "Board",
}: BoardProps) {
  const surface = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const top = useRef<HTMLCanvasElement>(null);
  const selectionBarRef = useRef<HTMLDivElement>(null);
  const edgeMenuRef = useRef<HTMLDivElement>(null);
  const edgeEditRef = useRef<HTMLDivElement>(null);
  const groupChromeRef = useRef<HTMLDivElement>(null);

  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture | null>(null);
  const panFrame = useRef<number | null>(null);
  const paintFrame = useRef<number | null>(null);
  const cameraAnimRafRef = useRef<number | null>(null);
  const cameraAnimGenRef = useRef(0);
  const enterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cardMotionTokenRef = useRef(0);
  const wheelGestureTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const spaceHeldRef = useRef(false);
  const menuKeyRef = useRef(0);
  const pendingSelectGroupIdRef = useRef<string | null>(null);
  const pendingEditGroupIdRef = useRef<string | null>(null);
  const pendingEditCardIdRef = useRef<string | null>(null);
  const editClickPointRef = useRef<Point | undefined>(undefined);
  const editFocusTitleRef = useRef(false);
  const activeEditorFlushRef = useRef<(() => void) | null>(null);
  const editingCardHeightRef = useRef<{ id: string; height: number } | null>(null);
  const pendingSelectRef = useRef<{ id: string; enter?: boolean } | null>(null);
  const pendingFocusRef = useRef<{ id: string; options?: BoardFocusOptions } | null>(null);

  const [internalCollapseStore] = useState(() => new BulletCollapseStore({ storage: undefined }));
  const collapseStore = externalCollapseStore ?? internalCollapseStore;
  const [scrollStore] = useState(() => new BoardScrollStore());
  const [selectionStore] = useState(() => new BoardSelectionStore());

  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<BoardCameraState | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [enteringCardId, setEnteringCardId] = useState<string | null>(null);
  const [revealingCard, setRevealingCard] = useState<{ id: string; token: number } | null>(null);
  const [readerCardId, setReaderCardId] = useState<string | null>(null);
  const [coarsePointer, setCoarsePointer] = useState(false);
  const [liveTransform, setLiveTransform] = useState<LiveTransform | null>(null);
  const [armed, setArmed] = useState<LinkStart | null>(null);
  const [pair, setPair] = useState<{ source?: string } | null>(null);
  const [editingEdgeId, setEditingEdgeId] = useState<string | null>(null);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [editingReadyCardId, setEditingReadyCardId] = useState<string | null>(null);
  const [editingCardHeight, setEditingCardHeight] = useState<{ id: string; height: number } | null>(null);
  editingCardHeightRef.current = editingCardHeight;
  const [contextMenu, setContextMenu] = useState<BoardContextMenuSession | null>(null);
  const [cursor, setCursor] = useState<string>("default");

  const [store] = useState(() => createStore(scene));
  const resolver = useMemo(() => new DragResolver(store), [store]);
  const cards = useMemo(() => new Map(scene.cards.map(c => [c.id, c])), [scene.cards]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(pointer: coarse)");
    const update = () => setCoarsePointer(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);

  const editable = Boolean(onChange);
  const canMove = editable && features?.move !== false;
  const canConnect = editable && features?.connect !== false;
  const canSnap = editable && features?.snap !== false;
  const canClone = canMove && features?.clone !== false;
  const canAutoPan = editable && features?.autoPan !== false;
  const canResize = editable && features?.resize !== false;
  const canGroups = editable && features?.groups !== false;
  const canEditEdges = editable && features?.editEdges !== false;
  const canEditText = editable && features?.editText !== false;
  const canCreateText = editable && features?.createText !== false;
  const canDelete = editable && features?.delete !== false;
  const canRecolor = editable && features?.recolor !== false;
  const canMarquee = editable && features?.marquee !== false;
  const canContextMenu = editable && features?.contextMenu !== false;

  const isPlacingText = creationTool === "text" && canCreateText;
  const narrow = size.width > 0 && size.width < 640;
  const reader = narrow && readerCardId && !editingCardId ? cards.get(readerCardId) : undefined;

  const contentBounds = useMemo(() => {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const card of scene.cards) {
      minX = Math.min(minX, card.x);
      minY = Math.min(minY, card.y);
      maxX = Math.max(maxX, card.x + card.width);
      maxY = Math.max(maxY, card.y + card.height);
    }
    for (const group of scene.groups) {
      minX = Math.min(minX, group.x);
      minY = Math.min(minY, group.y);
      maxX = Math.max(maxX, group.x + group.width);
      maxY = Math.max(maxY, group.y + group.height);
    }
    if (!Number.isFinite(minX)) return null;
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
  }, [scene.cards, scene.groups]);

  const fit = useMemo(
    () => (size.width ? fitWorldBounds(contentBounds, size, 0.1, 1) : { x: 0, y: 0, zoom: 1 }),
    [contentBounds, size],
  );
  const camera = view ?? fit;
  const bounds: Rect = useMemo(() => ({ x: 0, y: 0, ...size }), [size]);

  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const sceneRef = useRef(scene);
  sceneRef.current = scene;

  const chrome = useSyncExternalStore(
    cb => store.subscribeChrome(cb),
    () => store.getChromeSnapshot(),
    () => store.getChromeSnapshot(),
  );

  const selectedSingleEdgeId =
    canEditEdges && chrome.selectedEdgeIds.size === 1
      ? [...chrome.selectedEdgeIds][0] ?? null
      : null;

  const selectedEdge = useMemo(
    () => (selectedSingleEdgeId ? scene.edges.find(e => e.id === selectedSingleEdgeId) ?? null : null),
    [scene.edges, selectedSingleEdgeId],
  );
  const edgeForMenu = !isPlacingText && !editingEdgeId && !contextMenu ? selectedEdge : null;
  const edgeForEdit =
    !isPlacingText && editingEdgeId ? scene.edges.find(e => e.id === editingEdgeId) ?? null : null;

  const selectionPartition = useMemo(
    () => partitionGroupSelection(scene.groups, chrome.selectedCardIds, chrome.selectedGroupIds),
    [scene.groups, chrome.selectedCardIds, chrome.selectedGroupIds],
  );
  const multiSelection =
    !isPlacingText && canGroups && selectionPartition.topLevelCount > 1
      ? { cardIds: [...chrome.selectedCardIds], groupIds: [...chrome.selectedGroupIds] }
      : null;

  const groupIdForChrome =
    !isPlacingText && canGroups
      ? editingGroupId ?? chrome.selectedGroupId ?? chrome.hoveredGroupId
      : null;
  const groupForChrome = useMemo(
    () => (groupIdForChrome ? scene.groups.find(g => g.id === groupIdForChrome) ?? null : null),
    [scene.groups, groupIdForChrome],
  );

  const schedulePaint = useCallback(() => {
    if (paintFrame.current !== null) return;
    paintFrame.current = requestAnimationFrame(() => {
      paintFrame.current = null;
      if (!base.current || !top.current) return;
      paint(base.current, top.current, store, cameraRef.current, sizeRef.current, themeRef.current);
    });
  }, [store]);

  const paintNow = useCallback(() => {
    if (paintFrame.current !== null) {
      cancelAnimationFrame(paintFrame.current);
      paintFrame.current = null;
    }
    if (!base.current || !top.current) return;
    paint(base.current, top.current, store, cameraRef.current, sizeRef.current, themeRef.current);
  }, [store]);

  const focus = useCallback(
    (id: string | null) => {
      setActive(prev => {
        if (prev !== id) onFocusCard?.(id);
        return id;
      });
      if (!id) setReaderCardId(null);
      store.setActiveCard(id);
    },
    [onFocusCard, store],
  );

  const cancelCameraAnimation = useCallback(() => {
    cameraAnimGenRef.current += 1;
    if (cameraAnimRafRef.current !== null) {
      cancelAnimationFrame(cameraAnimRafRef.current);
      cameraAnimRafRef.current = null;
    }
  }, []);

  const triggerCardEnter = useCallback((id: string) => {
    if (enterTimerRef.current !== null) {
      clearTimeout(enterTimerRef.current);
      enterTimerRef.current = null;
    }
    setRevealingCard(prev => (prev?.id === id ? null : prev));
    setEnteringCardId(id);
    const reduced =
      typeof window !== "undefined"
      && typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    enterTimerRef.current = setTimeout(() => {
      enterTimerRef.current = null;
      setEnteringCardId(prev => (prev === id ? null : prev));
    }, reduced ? 180 : 280);
  }, []);

  const triggerCardReveal = useCallback((id: string) => {
    if (revealTimerRef.current !== null) {
      clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
    const token = ++cardMotionTokenRef.current;
    setRevealingCard({ id, token });
    revealTimerRef.current = setTimeout(() => {
      revealTimerRef.current = null;
      setRevealingCard(prev => (prev?.token === token ? null : prev));
    }, 540);
  }, []);

  const animateCameraTo = useCallback(
    (
      target: BoardCameraState,
      options?: { animate?: boolean; animateMs?: number; onComplete?: () => void },
    ) => {
      cancelCameraAnimation();
      const from = cameraRef.current;
      const dist = Math.hypot(target.x - from.x, target.y - from.y);
      const zoomDiff = Math.abs(target.zoom - from.zoom);
      if (dist < 0.5 && zoomDiff < 1e-4) {
        if (target.x !== from.x || target.y !== from.y || target.zoom !== from.zoom) {
          cameraRef.current = target;
          setView(target);
        }
        options?.onComplete?.();
        return;
      }

      const prefersReducedMotion =
        typeof window !== "undefined"
        && typeof window.matchMedia === "function"
        && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const defaultMs = Math.round(Math.min(360, Math.max(220, 200 + dist * 0.06)));
      const duration =
        options?.animate === false || prefersReducedMotion
          ? 0
          : (options?.animateMs ?? defaultMs);

      if (duration <= 0 || typeof requestAnimationFrame !== "function") {
        cameraRef.current = target;
        setView(target);
        options?.onComplete?.();
        return;
      }

      const gen = cameraAnimGenRef.current;
      const startTime = performance.now();
      const step = (now: number) => {
        if (cameraAnimGenRef.current !== gen) return;
        const rawT = Math.min(1, Math.max(0, (now - startTime) / duration));
        const eased = 1 - (1 - rawT) ** 3;
        const next: BoardCameraState = rawT >= 1
          ? target
          : {
              x: from.x + (target.x - from.x) * eased,
              y: from.y + (target.y - from.y) * eased,
              zoom: from.zoom + (target.zoom - from.zoom) * eased,
            };
        cameraRef.current = next;
        setView(next);
        if (rawT >= 1) {
          cameraAnimRafRef.current = null;
          options?.onComplete?.();
        } else if (cameraAnimGenRef.current === gen) {
          cameraAnimRafRef.current = requestAnimationFrame(step);
        }
      };
      cameraAnimRafRef.current = requestAnimationFrame(step);
    },
    [cancelCameraAnimation],
  );

  const applyFocusCard = useCallback(
    (id: string, card: Card, currentSize: Size, options?: BoardFocusOptions) => {
      store.setSelectedCards([id]);
      focus(id);
      const mode = options?.mode ?? "fit";
      const margin = options?.margin ?? 32;
      const currentCamera = cameraRef.current;
      let target: BoardCameraState;
      if (mode === "center") {
        target = centerWorldRect(currentCamera, card, currentSize, margin);
      } else if (mode === "reveal") {
        const revealed = revealWorldRect(currentCamera, card, currentSize, margin);
        target =
          revealed === currentCamera
            ? currentCamera
            : centerWorldRect(currentCamera, card, currentSize, margin);
      } else {
        target = fitWorldBounds(card, currentSize, 0.1, 1.4);
      }
      animateCameraTo(target, {
        animate: options?.animate,
        animateMs: options?.animateMs,
      });
      if (options?.enter) triggerCardEnter(id);
      else triggerCardReveal(id);
      surface.current?.focus({ preventScroll: true });
      paintNow();
    },
    [animateCameraTo, focus, paintNow, store, triggerCardEnter, triggerCardReveal],
  );

  const stopAutoPan = useCallback(() => {
    if (panFrame.current !== null) {
      cancelAnimationFrame(panFrame.current);
      panFrame.current = null;
    }
  }, []);

  const cancel = useCallback(() => {
    stopAutoPan();
    cancelCameraAnimation();
    const el = surface.current;
    for (const id of pointers.current.keys()) {
      if (el?.hasPointerCapture(id)) el.releasePointerCapture(id);
    }
    pointers.current.clear();
    const hadGesture = gesture.current !== null;
    gesture.current = null;
    setLiveTransform(null);
    setArmed(null);
    setPair(null);
    if (hadGesture) {
      syncStoreScene(store, sceneRef.current);
    }
    store.setOverlay({
      gesturing: false,
      linkPreview: null,
      alignmentGuides: null,
      marqueeScreen: null,
    });
    paintNow();
  }, [cancelCameraAnimation, paintNow, stopAutoPan, store]);

  const commit = useCallback(
    (edit: BoardEdit): BoardScene => {
      const next = applyBoardEdit(sceneRef.current, edit);
      if (next !== sceneRef.current) onChange?.(next, edit);
      else syncStoreScene(store, sceneRef.current);
      return next;
    },
    [onChange, store],
  );

  const createTextCardAt = useCallback(
    (worldPt: Point, placement: "center" | "top-left" = "center") => {
      if (!canCreateText) return;
      const id = nextId();
      const x = clampCameraCoordinate(
        placement === "center" ? worldPt.x - DEFAULT_TEXT_CARD_SIZE.width / 2 : worldPt.x,
      );
      const y = clampCameraCoordinate(
        placement === "center" ? worldPt.y - DEFAULT_TEXT_CARD_SIZE.height / 2 : worldPt.y,
      );
      const card: Card = {
        id,
        kind: "text",
        x,
        y,
        width: DEFAULT_TEXT_CARD_SIZE.width,
        height: DEFAULT_TEXT_CARD_SIZE.height,
        content: "",
      };
      setContextMenu(null);
      setEditingEdgeId(null);
      setEditingGroupId(null);
      pendingEditCardIdRef.current = id;
      commit({ type: "create-card", card });
      onCreationToolChange?.("select");
    },
    [canCreateText, commit, onCreationToolChange],
  );

  // Sync scene into the persistent BoardSceneStore and apply pending selection/edit intents.
  useLayoutEffect(() => {
    syncStoreScene(store, scene);
    const pendingGroupId = pendingSelectGroupIdRef.current;
    if (pendingGroupId && scene.groups.some(g => g.id === pendingGroupId)) {
      pendingSelectGroupIdRef.current = null;
      store.setSelectedGroup(pendingGroupId);
    }
    const pendingEditGroupId = pendingEditGroupIdRef.current;
    if (pendingEditGroupId && scene.groups.some(g => g.id === pendingEditGroupId)) {
      pendingEditGroupIdRef.current = null;
      setEditingGroupId(pendingEditGroupId);
    }
    const pendingEditCardId = pendingEditCardIdRef.current;
    if (pendingEditCardId && scene.cards.some(c => c.id === pendingEditCardId)) {
      pendingEditCardIdRef.current = null;
      editClickPointRef.current = undefined;
      editFocusTitleRef.current = false;
      setEditingCardHeight(null);
      setEditingReadyCardId(null);
      store.setSelectedCards([pendingEditCardId]);
      focus(pendingEditCardId);
      setEditingCardId(pendingEditCardId);
    }
    const pendingSelect = pendingSelectRef.current;
    if (pendingSelect && scene.cards.some(c => c.id === pendingSelect.id)) {
      pendingSelectRef.current = null;
      store.setSelectedCards([pendingSelect.id]);
      focus(pendingSelect.id);
      if (pendingSelect.enter) triggerCardEnter(pendingSelect.id);
      surface.current?.focus({ preventScroll: true });
    }
    setActive(id => (id && cards.has(id) ? id : null));
    setReaderCardId(id => (id && cards.has(id) ? id : null));
    setEditingCardId(id => (id && cards.has(id) ? id : null));
    setEditingReadyCardId(id => (id && cards.has(id) ? id : null));
    setEditingCardHeight(prev => (prev && cards.has(prev.id) ? prev : null));
    setEditingEdgeId(id => (id && scene.edges.some(e => e.id === id) ? id : null));
    setEditingGroupId(id => (id && scene.groups.some(g => g.id === id) ? id : null));
    scrollStore.prune(id => cards.has(id));
    selectionStore.prune(id => cards.has(id));
    paintNow();
  }, [scene, cards, focus, paintNow, scrollStore, selectionStore, store, triggerCardEnter]);

  useLayoutEffect(() => {
    const pendingFocus = pendingFocusRef.current;
    if (!pendingFocus || size.width <= 0 || size.height <= 0) return;
    const card = cards.get(pendingFocus.id);
    if (!card) return;
    pendingFocusRef.current = null;
    applyFocusCard(pendingFocus.id, card, size, pendingFocus.options);
  }, [applyFocusCard, cards, size]);

  useLayoutEffect(() => {
    store.setEditingGroup(editingGroupId);
    paintNow();
    return () => {
      store.setEditingGroup(null);
    };
  }, [editingGroupId, paintNow, store]);

  useLayoutEffect(() => {
    store.setEditingEdge(editingEdgeId);
    paintNow();
    return () => {
      store.setEditingEdge(null);
    };
  }, [editingEdgeId, paintNow, store]);

  // Repaint on camera, size, theme, or store updates.
  useLayoutEffect(() => {
    paintNow();
  }, [camera, size, theme, paintNow]);

  useEffect(() => {
    const unsubStatic = store.subscribeStatic(schedulePaint);
    const unsubOverlay = store.subscribeOverlay(() => {
      setBoardRootGesturing(surface.current, store.getOverlay().gesturing);
      schedulePaint();
    });
    return () => {
      unsubStatic();
      unsubOverlay();
      setBoardRootGesturing(surface.current, false);
      if (paintFrame.current !== null) {
        cancelAnimationFrame(paintFrame.current);
        paintFrame.current = null;
      }
    };
  }, [schedulePaint, store]);

  // Imperatively reposition floating Layer 4 chrome without React re-renders during pan/zoom/drag.
  useLayoutEffect(() => {
    const syncChrome = () => {
      const cam = cameraRef.current;
      const vp = sizeRef.current;
      const overlay = store.getOverlay();
      const hideWhileGesturing = overlay.gesturing;

      const bar = selectionBarRef.current;
      if (bar && multiSelection) {
        bar.hidden = hideWhileGesturing || Boolean(overlay.marqueeScreen) || Boolean(overlay.linkPreview);
        if (!bar.hidden) {
          let x = Infinity;
          let y = Infinity;
          for (const id of multiSelection.cardIds) {
            const card = store.getCard(id);
            if (!card) continue;
            x = Math.min(x, card.x);
            y = Math.min(y, card.y);
          }
          for (const id of multiSelection.groupIds) {
            const group = store.getGroup(id);
            if (!group) continue;
            x = Math.min(x, group.x);
            y = Math.min(y, group.y);
          }
          if (Number.isFinite(x) && Number.isFinite(y)) {
            const topLeft = worldToScreen(cam, { x, y });
            bar.style.left = `${Math.round(Math.max(4, Math.min(topLeft.x, vp.width - bar.offsetWidth - 4)))}px`;
            bar.style.top = `${Math.round(Math.max(4, Math.min(topLeft.y - bar.offsetHeight - 8, vp.height - bar.offsetHeight - 4)))}px`;
          }
        }
      }

      const menu = edgeMenuRef.current;
      if (menu && edgeForMenu) {
        const hideMenu = hideWhileGesturing || Boolean(overlay.linkPreview);
        menu.style.display = hideMenu ? "none" : "";
        if (!hideMenu) {
          const pos = computeEdgeToolbarPosition(
            store,
            edgeForMenu,
            cam,
            vp,
            { width: menu.offsetWidth, height: menu.offsetHeight },
          );
          if (pos) {
            menu.style.left = `${pos.left}px`;
            menu.style.top = `${pos.top}px`;
          }
        }
      }

      const edgeEdit = edgeEditRef.current;
      if (edgeEdit && edgeForEdit) {
        const pos = computeEdgeLabelEditorPosition(store, edgeForEdit.id, cam);
        if (pos) {
          edgeEdit.style.left = `${pos.left}px`;
          edgeEdit.style.top = `${pos.top}px`;
          edgeEdit.style.transform = pos.transform;
        }
      }

      const groupChrome = groupChromeRef.current;
      if (groupChrome && groupForChrome) {
        const hideGroupChrome = hideWhileGesturing && editingGroupId !== groupForChrome.id;
        groupChrome.style.display = hideGroupChrome ? "none" : "";
        const liveGroup = store.getGroup(groupForChrome.id) ?? groupForChrome;
        const topLeft = worldToScreen(cam, { x: liveGroup.x, y: liveGroup.y });
        const metrics = measureGroupLabelScreenMetrics(liveGroup.name, liveGroup.width, cam.zoom);
        const isEditing = editingGroupId === liveGroup.id;
        const left = isEditing
          ? topLeft.x
          : topLeft.x + metrics.endOffsetScreen + GROUP_MENU_GAP_PX;
        const centerY = isEditing
          ? Math.min(topLeft.y - 16, topLeft.y + metrics.centerYOffsetScreen)
          : topLeft.y + metrics.centerYOffsetScreen;
        groupChrome.style.left = `${Math.round(left)}px`;
        groupChrome.style.top = `${Math.round(centerY)}px`;
      }
    };

    syncChrome();
    const unsubStatic = store.subscribeStatic(syncChrome);
    const unsubOverlay = store.subscribeOverlay(syncChrome);
    return () => {
      unsubStatic();
      unsubOverlay();
    };
  }, [store, camera, size, multiSelection, edgeForMenu, edgeForEdit, groupForChrome, editingGroupId]);

  useLayoutEffect(() => {
    const el = surface.current!;
    const resize = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    resize.observe(el);
    const onBlur = () => {
      spaceHeldRef.current = false;
      cancel();
    };
    window.addEventListener("blur", onBlur);
    return () => {
      stopAutoPan();
      cancelCameraAnimation();
      if (enterTimerRef.current !== null) {
        clearTimeout(enterTimerRef.current);
        enterTimerRef.current = null;
      }
      if (revealTimerRef.current !== null) {
        clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
      resize.disconnect();
      window.removeEventListener("blur", onBlur);
    };
  }, [cancel, cancelCameraAnimation, stopAutoPan]);

  useLayoutEffect(() => {
    const el = surface.current!;
    function wheel(e: WheelEvent) {
      if (reader || !el.contains(document.activeElement)) return;
      if (!e.ctrlKey && !e.metaKey && (e.target as Element).closest(".q-active .q-frame")) return;
      e.preventDefault();
      if (gesture.current) return;
      cancelCameraAnimation();
      setBoardRootGesturing(el, true);
      if (wheelGestureTimerRef.current !== null) clearTimeout(wheelGestureTimerRef.current);
      wheelGestureTimerRef.current = setTimeout(() => {
        wheelGestureTimerRef.current = null;
        if (!store.getOverlay().gesturing) {
          setBoardRootGesturing(el, false);
        }
      }, 160);
      const rect = el.getBoundingClientRect();
      const anchor = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      setView(prev =>
        applyWheelCamera(prev ?? fit, {
          deltaX: e.deltaX,
          deltaY: e.deltaY,
          deltaMode: e.deltaMode,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          shiftKey: e.shiftKey,
          anchor,
        }),
      );
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", wheel);
      if (wheelGestureTimerRef.current !== null) {
        clearTimeout(wheelGestureTimerRef.current);
        wheelGestureTimerRef.current = null;
      }
      setBoardRootGesturing(el, false);
    };
  }, [cancelCameraAnimation, fit, reader, store]);

  useEffect(() => {
    if (size.width) onZoomChange?.(camera.zoom);
  }, [camera.zoom, size.width, onZoomChange]);

  useImperativeHandle(
    ref,
    () => ({
      fit(options) {
        pendingSelectRef.current = null;
        pendingFocusRef.current = null;
        cancel();
        focus(null);
        store.clearSelection();
        if (options?.animate && sizeRef.current.width > 0) {
          animateCameraTo(fit, {
            animate: true,
            animateMs: options.animateMs,
            onComplete: () => setView(null),
          });
        } else {
          setView(null);
        }
      },
      focusCard(id, options) {
        pendingSelectRef.current = null;
        cancel();
        const card = sceneRef.current.cards.find(c => c.id === id);
        const currentSize = sizeRef.current;
        if (!card || currentSize.width <= 0 || currentSize.height <= 0) {
          // Freeze the pre-insertion camera when layout is already known so adding
          // a card does not trigger an intermediate auto-fit jump before animating.
          if (currentSize.width > 0 && currentSize.height > 0 && (options?.mode === "reveal" || options?.mode === "center")) {
            setView(prev => prev ?? cameraRef.current);
          }
          pendingFocusRef.current = { id, options };
          return;
        }
        pendingFocusRef.current = null;
        applyFocusCard(id, card, currentSize, options);
      },
      selectCard(id, options) {
        pendingFocusRef.current = null;
        cancel();
        setView(prev => prev ?? cameraRef.current);
        if (sceneRef.current.cards.some(c => c.id === id)) {
          pendingSelectRef.current = null;
          store.setSelectedCards([id]);
          focus(id);
          if (options?.enter) triggerCardEnter(id);
          surface.current?.focus({ preventScroll: true });
          paintNow();
        } else {
          pendingSelectRef.current = { id, enter: options?.enter };
        }
      },
      getViewport() {
        const currentSize = sizeRef.current;
        if (currentSize.width <= 0 || currentSize.height <= 0) return null;
        const currentCamera = cameraRef.current;
        const rect = visibleWorldRect(currentCamera, currentSize);
        return {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
          center: {
            x: rect.x + rect.width / 2,
            y: rect.y + rect.height / 2,
          },
          zoom: currentCamera.zoom,
        };
      },
      zoomBy(factor) {
        if (!Number.isFinite(factor) || factor <= 0) return;
        pendingFocusRef.current = null;
        cancel();
        setView(prev => {
          const current = prev ?? fit;
          return zoomAtScreenPoint(current, { x: size.width / 2, y: size.height / 2 }, current.zoom * factor);
        });
      },
      createTextCard(atWorld) {
        if (!canCreateText) return;
        const target =
          atWorld ?? screenToWorld(cameraRef.current, { x: sizeRef.current.width / 2, y: sizeRef.current.height / 2 });
        createTextCardAt(target, "center");
      },
    }),
    [animateCameraTo, applyFocusCard, canCreateText, cancel, createTextCardAt, fit, focus, paintNow, size, store, triggerCardEnter],
  );

  function local(e: { clientX: number; clientY: number }): Point {
    const rect = surface.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  function modifiers({ shiftKey, ctrlKey, metaKey }: Modifiers): Modifiers {
    return { shiftKey, ctrlKey, metaKey };
  }

  function groupCards(
    selectedIds: readonly string[],
    selectedGroupIds: readonly string[] = [],
  ): boolean {
    if (!canGroups) return false;
    const validCardIds = [...new Set(selectedIds.filter(id => cards.has(id)))];
    const partition = partitionGroupSelection(
      sceneRef.current.groups,
      validCardIds,
      selectedGroupIds,
    );
    if (partition.rootGroupIds.length === 1 && partition.directCardIds.length === 0) {
      const only = sceneRef.current.groups.find(g => g.id === partition.rootGroupIds[0]);
      if (!only) return false;
      focus(null);
      store.setSelectedGroup(only.id);
      return true;
    }
    if (!partition.directCardIds.length && !partition.rootGroupIds.length) return false;
    if (partition.rootGroupIds.length === 0) {
      const exact = sceneRef.current.groups.find(
        g =>
          g.nodeIds.length === partition.directCardIds.length
          && g.nodeIds.every(id => partition.directCardIds.includes(id)),
      );
      if (exact) {
        focus(null);
        store.setSelectedGroup(exact.id);
        return true;
      }
    }
    const frame = computeGroupFrame(
      sceneRef.current.cards,
      [...new Set([...partition.directCardIds, ...partition.protectedCardIds])],
      sceneRef.current.groups,
      partition.protectedGroupIds,
    );
    if (!frame) return false;
    const groupId = nextId();
    const name = nextGroupName(sceneRef.current.groups);
    focus(null);
    setEditingEdgeId(null);
    setEditingCardId(null);
    setEditingReadyCardId(null);
    pendingSelectGroupIdRef.current = groupId;
    pendingEditGroupIdRef.current = groupId;
    commit({
      type: "create-group",
      group: { id: groupId, name, nodeIds: partition.directCardIds, ...frame },
    });
    return true;
  }

  function duplicateCards(ids: readonly string[]) {
    if (!canClone || !ids.length) return;
    const items = ids.flatMap(id => {
      const card = cards.get(id);
      if (!card) return [];
      return [
        {
          id,
          newId: nextId(),
          x: clampCameraCoordinate(card.x + DUPLICATE_OFFSET_WORLD),
          y: clampCameraCoordinate(card.y + DUPLICATE_OFFSET_WORLD),
        },
      ];
    });
    if (!items.length) return;
    if (items.length === 1) {
      const only = items[0]!;
      commit({ type: "clone", id: only.id, newId: only.newId, x: only.x, y: only.y });
    } else {
      commit({ type: "clone-cards", items });
    }
    focus(null);
    store.setSelectedCards(items.map(item => item.newId));
  }

  function addGroupDragOrigin(groupId: string, groupOrigins: Map<string, Rect>, cardOrigins: Map<string, Point>) {
    if (groupOrigins.has(groupId)) return;
    const group = store.getGroup(groupId);
    if (!group) return;
    groupOrigins.set(groupId, { x: group.x, y: group.y, width: group.width, height: group.height });
    const addCards = (ids: readonly string[]) => {
      for (const id of ids) {
        if (cardOrigins.has(id)) continue;
        const card = store.getCard(id);
        if (card) cardOrigins.set(id, { x: card.x, y: card.y });
      }
    };
    addCards(group.nodeIds);
    for (const child of store.getNestedGroups(groupId)) {
      if (!groupOrigins.has(child.id)) {
        groupOrigins.set(child.id, { x: child.x, y: child.y, width: child.width, height: child.height });
      }
      addCards(child.nodeIds);
    }
  }

  function cardPressDragSets(cardId: string, altKey: boolean) {
    const snap = store.getChromeSnapshot();
    const inSelection = snap.selectedCardIds.has(cardId);
    const dragIds = inSelection ? [...snap.selectedCardIds] : [cardId];
    const origins = new Map<string, Point>();
    for (const id of dragIds) {
      const c = store.getCard(id);
      if (c) origins.set(id, { x: c.x, y: c.y });
    }
    const coDragOrigins = new Map(origins);
    const groupOrigins = new Map<string, Rect>();
    if (!altKey && inSelection && snap.selectedGroupIds.size > 0) {
      for (const groupId of snap.selectedGroupIds) {
        addGroupDragOrigin(groupId, groupOrigins, coDragOrigins);
      }
    }
    return { origins, coDragOrigins, groupOrigins };
  }

  function captureGroupDrag(groupId: string) {
    const group = store.getGroup(groupId);
    if (!group) return null;
    const memberOrigins = new Map<string, Point>();
    const addMembers = (ids: readonly string[]) => {
      for (const id of ids) {
        if (memberOrigins.has(id)) continue;
        const card = store.getCard(id);
        if (card) memberOrigins.set(id, { x: card.x, y: card.y });
      }
    };
    addMembers(group.nodeIds);
    const nestedGroupOrigins = new Map<string, Rect>();
    for (const child of store.getNestedGroups(groupId)) {
      nestedGroupOrigins.set(child.id, { x: child.x, y: child.y, width: child.width, height: child.height });
      addMembers(child.nodeIds);
    }
    return {
      originFrame: { x: group.x, y: group.y, width: group.width, height: group.height },
      memberOrigins,
      nestedGroupOrigins,
    };
  }

  function applyCardDrag(g: Extract<Gesture, { kind: "card" }>, screen: Point) {
    const moveOrigins = g.clone ? g.origins : g.coDragOrigins;
    const moveGroups = g.clone ? new Map<string, Rect>() : g.groupOrigins;
    const { dx, dy, guides } = resolver.resolveCardDragDelta(
      {
        startWorld: g.startWorld,
        origins: moveOrigins,
        groupOrigins: moveGroups,
        altClone: g.clone,
      },
      { screen, ...g.modifiers },
      g.currentCamera,
      canSnap,
    );

    if (g.clone) {
      const ghosts: { source: Card; x: number; y: number }[] = [];
      for (const [id, origin] of g.origins) {
        const source = cards.get(id);
        if (!source) continue;
        ghosts.push({
          source,
          x: clampCameraCoordinate(origin.x + dx),
          y: clampCameraCoordinate(origin.y + dy),
        });
      }
      setLiveTransform({ cloneGhosts: ghosts });
      store.setOverlay({ gesturing: true, alignmentGuides: guides });
      return { dx, dy, cardPositions: new Map<string, Point>(), groupFrames: new Map<string, Rect>() };
    }

    const cardPositions = new Map<string, Point>();
    const cardRects = new Map<string, Rect>();
    for (const [id, origin] of moveOrigins) {
      const c = cards.get(id);
      if (!c) continue;
      const x = clampCameraCoordinate(origin.x + dx);
      const y = clampCameraCoordinate(origin.y + dy);
      cardPositions.set(id, { x, y });
      cardRects.set(id, { x, y, width: c.width, height: c.height });
    }
    const groupFrames = new Map<string, Rect>();
    for (const [id, frame] of moveGroups) {
      groupFrames.set(id, {
        ...frame,
        x: clampCameraCoordinate(frame.x + dx),
        y: clampCameraCoordinate(frame.y + dy),
      });
    }
    store.translateSelection(cardPositions, groupFrames);
    store.setOverlay({ gesturing: true, alignmentGuides: guides });
    setLiveTransform({ cardRects });
    return { dx, dy, cardPositions, groupFrames };
  }

  function applyGroupDrag(g: Extract<Gesture, { kind: "group" }>, screen: Point) {
    if (g.selectionGroups && g.selectionGroups.size > 0) {
      const selCards = g.selectionCards ?? new Map<string, Point>();
      const { dx, dy, guides } = resolver.resolveCardDragDelta(
        {
          startWorld: g.startWorld,
          origins: selCards,
          groupOrigins: g.selectionGroups,
          altClone: false,
        },
        { screen, ...g.modifiers },
        g.currentCamera,
        canSnap,
      );
      const cardPositions = new Map<string, Point>();
      const cardRects = new Map<string, Rect>();
      for (const [id, origin] of selCards) {
        const c = cards.get(id);
        if (!c) continue;
        const x = clampCameraCoordinate(origin.x + dx);
        const y = clampCameraCoordinate(origin.y + dy);
        cardPositions.set(id, { x, y });
        cardRects.set(id, { x, y, width: c.width, height: c.height });
      }
      const groupFrames = new Map<string, Rect>();
      for (const [id, frame] of g.selectionGroups) {
        groupFrames.set(id, {
          ...frame,
          x: clampCameraCoordinate(frame.x + dx),
          y: clampCameraCoordinate(frame.y + dy),
        });
      }
      store.translateSelection(cardPositions, groupFrames);
      store.setOverlay({ gesturing: true, alignmentGuides: guides });
      setLiveTransform({ cardRects });
      return { cardPositions, groupFrames };
    }

    const { dx, dy, guides } = canSnap
      ? resolver.resolveGroupDragDelta(
          {
            startWorld: g.startWorld,
            originFrame: g.originFrame,
            groupId: g.groupId,
            memberOrigins: g.memberOrigins,
            nestedGroupOrigins: g.nestedGroupOrigins,
          },
          { screen, ...g.modifiers },
          g.currentCamera,
        )
      : (() => {
          const w = screenToWorld(g.currentCamera, screen);
          return { dx: w.x - g.startWorld.x, dy: w.y - g.startWorld.y, guides: null };
        })();

    const frame: Rect = {
      ...g.originFrame,
      x: clampCameraCoordinate(g.originFrame.x + dx),
      y: clampCameraCoordinate(g.originFrame.y + dy),
    };
    const cardPositions = new Map<string, Point>();
    const cardRects = new Map<string, Rect>();
    for (const [id, origin] of g.memberOrigins) {
      const c = cards.get(id);
      if (!c) continue;
      const x = clampCameraCoordinate(origin.x + dx);
      const y = clampCameraCoordinate(origin.y + dy);
      cardPositions.set(id, { x, y });
      cardRects.set(id, { x, y, width: c.width, height: c.height });
    }
    const nestedFrames = new Map<string, Rect>();
    for (const [id, rect] of g.nestedGroupOrigins) {
      nestedFrames.set(id, {
        ...rect,
        x: clampCameraCoordinate(rect.x + dx),
        y: clampCameraCoordinate(rect.y + dy),
      });
    }
    store.translateGroup(g.groupId, frame, cardPositions, nestedFrames);
    store.setOverlay({ gesturing: true, alignmentGuides: guides });
    setLiveTransform({ cardRects });
    const groupFrames = new Map<string, Rect>([[g.groupId, frame], ...nestedFrames]);
    return { cardPositions, groupFrames };
  }

  function applyResizeCard(g: Extract<Gesture, { kind: "resize-card" }>, screen: Point): Rect {
    const world = screenToWorld(g.currentCamera, screen);
    const next = resizeCardRect(
      g.originRect,
      g.handle,
      world.x - g.startWorld.x,
      world.y - g.startWorld.y,
      g.minWidth,
      g.minHeight,
      g.keepAspectRatio,
    );
    store.setCardRect(g.cardId, next);
    store.setOverlay({ gesturing: true });
    setLiveTransform({ cardRects: new Map([[g.cardId, next]]) });
    return next;
  }

  function applyResizeGroup(g: Extract<Gesture, { kind: "resize-group" }>, screen: Point): Rect {
    const world = screenToWorld(g.currentCamera, screen);
    const next = resizeGroupFrame(
      g.originFrame,
      g.handle,
      world.x - g.startWorld.x,
      world.y - g.startWorld.y,
    );
    store.setGroupFrame(g.groupId, next);
    store.setOverlay({ gesturing: true });
    return next;
  }

  function applyMarquee(g: Extract<Gesture, { kind: "marquee" }>, screen: Point) {
    const startScreen = worldToScreen(g.currentCamera, g.startWorld);
    const rectScreen = normalizeRect(startScreen, screen);
    const worldRect = normalizeRect(g.startWorld, screenToWorld(g.currentCamera, screen));
    const hitCards = store.queryCardsInWorldRect(worldRect);
    const hitGroups = canGroups ? store.queryGroupsInWorldRect(worldRect) : [];
    store.setMarqueeSelection(
      hitCards.map(c => c.id),
      hitGroups.map(group => group.id),
    );
    store.setOverlay({ gesturing: true, marqueeScreen: rectScreen });
  }

  function updateDrag(
    g: Extract<Gesture, { kind: "link" | "card" | "group" | "marquee" }>,
    screen: Point,
  ) {
    if (g.kind === "link") {
      const nextPreview = linkPreview(store, g.from, screen, g.currentCamera, {
        allowGroups: canGroups,
        reconnectEdgeId: g.reconnectEdgeId,
        movingEnd: g.movingEnd,
      });
      store.setOverlay({ gesturing: true, linkPreview: nextPreview });
    } else if (g.kind === "card") {
      applyCardDrag(g, screen);
    } else if (g.kind === "group") {
      applyGroupDrag(g, screen);
    } else if (g.kind === "marquee") {
      applyMarquee(g, screen);
    }
  }

  function autoPan(
    g: Extract<Gesture, { kind: "link" | "card" | "group" | "marquee" }>,
    screen: Point,
  ) {
    if (!canAutoPan) return;
    g.arm = updateAutoPanArmState(g.arm ?? createAutoPanArmState(g.start, bounds), screen, bounds);
    if (panFrame.current !== null) return;
    let previous = performance.now();
    function step(now: number) {
      panFrame.current = null;
      const pointer = pointers.current.get(g.id);
      if (gesture.current !== g || !pointer) return;
      const delta = computeEdgeAutoPanDelta(pointer, bounds, Math.max(1, now - previous), g.arm);
      if (!delta.x && !delta.y) return;
      previous = now;
      g.currentCamera = panByScreenDelta(g.currentCamera, delta.x, delta.y);
      setView(g.currentCamera);
      updateDrag(g, pointer);
      panFrame.current = requestAnimationFrame(step);
    }
    panFrame.current = requestAnimationFrame(step);
  }

  function updateHoverAt(screen: Point) {
    if (isPlacingText) {
      store.setHover(null, null, null);
      setCursor("crosshair");
      return;
    }
    if (!editable) {
      store.setHover(null, null, null);
      setCursor("grab");
      return;
    }
    const hover = resolvePointerHover(store, screen, cameraRef.current, {
      spaceHeld: spaceHeldRef.current,
      allowLinkHover: canConnect,
      allowResize: canResize,
      allowGroupHover: canGroups,
      allowEdgeSelect: canEditEdges,
      allowMove: canMove,
    });
    store.setHover(hover.cardId, hover.groupId, hover.linkHover);
    setCursor(hover.cursor);
  }

  function modifiersChanged(e: KeyboardEvent) {
    const g = gesture.current;
    if (!g || (g.kind !== "card" && g.kind !== "group") || !g.dragged || !canMove) return;
    const point = pointers.current.get(g.id);
    if (!point || !["Shift", "Control", "Meta"].includes(e.key)) return;
    g.modifiers = modifiers(e);
    updateDrag(g, point);
  }

  function down(e: PointerEvent<HTMLDivElement>) {
    if (reader || (e.button !== 0 && e.button !== 1)) return;
    const target = e.target as HTMLElement;
    if (target.closest(".q-connect-tool, [data-board-layer='chrome'], [data-board-context-menu]")) return;
    if (target.closest("[data-card-editor]")) return;

    cancelCameraAnimation();
    if (contextMenu) setContextMenu(null);
    if (pointers.current.size >= 2) return;

    const start = local(e);
    const id = e.pointerId;
    const startWorld = screenToWorld(camera, start);

    // Placement mode for creating a Text card on click.
    if (isPlacingText && e.button === 0) {
      e.preventDefault();
      createTextCardAt(startWorld, "center");
      return;
    }

    const common: GestureCommon = {
      camera,
      currentCamera: camera,
      scene,
      dragged: false,
      modifiers: modifiers(e),
    };

    // Pinch starts as soon as a second pointer touches the board.
    if (pointers.current.size === 1) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(id);
      pointers.current.set(id, start);
      stopAutoPan();
      const first = pointers.current.values().next().value!;
      setLiveTransform(null);
      setArmed(null);
      store.setOverlay({ gesturing: true, linkPreview: null, alignmentGuides: null, marqueeScreen: null });
      gesture.current = {
        ...common,
        kind: "pinch",
        start: midpoint(first, start),
        distance: Math.max(1, distance(first, start)),
      };
      return;
    }

    // Middle-mouse or Space+Left pan takes precedence over everything else.
    if (e.button === 1 || (e.button === 0 && spaceHeldRef.current)) {
      e.preventDefault();
      e.currentTarget.focus({ preventScroll: true });
      e.currentTarget.setPointerCapture(id);
      pointers.current.set(id, start);
      store.setOverlay({ gesturing: true });
      setCursor("grabbing");
      gesture.current = { ...common, kind: "pan", id, start };
      return;
    }

    if (e.button !== 0) return;

    // Browse-only mode: preserve simple click-to-read and drag-to-pan.
    if (!editable) {
      if (target.closest(".q-active .q-frame")) return;
      e.preventDefault();
      e.currentTarget.focus({ preventScroll: true });
      e.currentTarget.setPointerCapture(id);
      pointers.current.set(id, start);
      const item = target.closest<HTMLElement>("[data-quipu-card]");
      const card = cards.get(item?.dataset.quipuCard ?? "");
      gesture.current = card
        ? {
            ...common,
            kind: "card",
            id,
            start,
            startWorld,
            card,
            clone: false,
            shiftKey: false,
            origins: new Map([[card.id, { x: card.x, y: card.y }]]),
            coDragOrigins: new Map([[card.id, { x: card.x, y: card.y }]]),
            groupOrigins: new Map(),
          }
        : { ...common, kind: "pan", id, start };
      return;
    }

    const hit = store.hitTestPoint(start, camera);

    // If pointer hits inside an editing card's body (or a read-only active card / link inside an active preview),
    // let ProseMirror editing / text selection / link clicks / scrolling work natively.
    if (
      hit.kind === "card"
      && (active === hit.cardId || editingCardId === hit.cardId)
      && target.closest(".q-active .q-frame, .q-editing .q-frame")
      && !target.closest(".q-grip")
      && !e.shiftKey
      && !armed
      && !pair
    ) {
      const hitCard = cards.get(hit.cardId);
      const canActivateInlineEditor =
        canEditText
        && editingCardId !== hit.cardId
        && isInlineEditableCard(hitCard)
        && !target.closest("a[href], [data-reference-href], button");
      if (!canActivateInlineEditor) {
        return;
      }
    }

    // Commit and dismiss any active inline card editor when interacting outside it
    // (including grabbing the card's drag grip, resize border, link dot, or blank canvas).
    if (editingCardId) {
      activeEditorFlushRef.current?.();
      (document.activeElement as HTMLElement | null)?.blur?.();
    }

    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(id);
    pointers.current.set(id, start);

    // Armed click-to-connect: clicking a card or link dot completes the connection.
    if (armed && canConnect) {
      if (hit.kind === "link-dot" || hit.kind === "card" || (hit.kind === "group-title" && canGroups)) {
        gesture.current = { ...common, kind: "link", id, start, from: armed };
        const preview = linkPreview(store, armed, start, camera, { allowGroups: canGroups });
        store.setOverlay({ gesturing: true, linkPreview: preview });
        setCursor("crosshair");
        return;
      }
      setArmed(null);
    }

    switch (hit.kind) {
      case "edge-reconnect": {
        if (!canConnect || !canEditEdges) break;
        const preview = linkPreview(store, hit.fixed, start, camera, {
          allowGroups: canGroups,
          reconnectEdgeId: hit.edgeId,
          movingEnd: hit.end,
        });
        if (!preview) break;
        setEditingEdgeId(null);
        setEditingGroupId(null);
        gesture.current = {
          ...common,
          kind: "link",
          id,
          start,
          from: hit.fixed,
          reconnectEdgeId: hit.edgeId,
          movingEnd: hit.end,
        };
        store.setOverlay({ gesturing: true, linkPreview: preview });
        setCursor("crosshair");
        return;
      }

      case "link-dot": {
        if (!canConnect || (!canGroups && hit.isGroup)) break;
        const from: LinkStart = { nodeId: hit.nodeId, side: hit.side };
        const preview = linkPreview(store, from, start, camera, { allowGroups: canGroups });
        if (!preview) break;
        setEditingEdgeId(null);
        setEditingGroupId(null);
        gesture.current = { ...common, kind: "link", id, start, from };
        store.setOverlay({ gesturing: true, linkPreview: preview });
        setCursor("crosshair");
        return;
      }

      case "card-resize": {
        if (!canResize) break;
        const card = store.getCard(hit.cardId);
        if (!card) break;
        setEditingEdgeId(null);
        setEditingGroupId(null);
        gesture.current = {
          ...common,
          kind: "resize-card",
          id,
          start,
          startWorld,
          cardId: card.id,
          handle: hit.handle,
          originRect: { x: card.x, y: card.y, width: card.width, height: card.height },
          minWidth: card.minWidth,
          minHeight: card.minHeight,
          keepAspectRatio: Boolean(card.keepAspectRatio),
        };
        store.setOverlay({ gesturing: true });
        setCursor(cursorForResizeHandle(hit.handle));
        return;
      }

      case "group-resize": {
        if (!canResize || !canGroups) break;
        const group = store.getGroup(hit.groupId);
        if (!group) break;
        focus(null);
        setEditingEdgeId(null);
        setEditingGroupId(null);
        store.setSelectedGroup(group.id);
        gesture.current = {
          ...common,
          kind: "resize-group",
          id,
          start,
          startWorld,
          groupId: group.id,
          handle: hit.handle,
          originFrame: { x: group.x, y: group.y, width: group.width, height: group.height },
        };
        store.setOverlay({ gesturing: true });
        setCursor(cursorForResizeHandle(hit.handle));
        return;
      }

      case "edge": {
        if (!canEditEdges) break;
        focus(null);
        setEditingGroupId(null);
        setEditingEdgeId(null);
        store.setSelectedEdges([hit.edgeId]);
        pointers.current.delete(id);
        if (e.currentTarget.hasPointerCapture(id)) e.currentTarget.releasePointerCapture(id);
        return;
      }

      case "group-title": {
        if (!canGroups) break;
        const group = store.getGroup(hit.groupId);
        if (!group) break;
        focus(null);
        setEditingEdgeId(null);
        setEditingGroupId(null);
        const snap = store.getChromeSnapshot();
        const dragMulti =
          snap.selectedGroupIds.has(group.id)
          && (snap.selectedGroupIds.size > 1 || snap.selectedCardIds.size > 0);
        if (!dragMulti) store.setSelectedGroup(group.id);
        const captured = captureGroupDrag(group.id);
        if (!captured || !canMove) {
          pointers.current.delete(id);
          if (e.currentTarget.hasPointerCapture(id)) e.currentTarget.releasePointerCapture(id);
          return;
        }
        let selectionCards: Map<string, Point> | undefined;
        let selectionGroups: Map<string, Rect> | undefined;
        if (dragMulti) {
          selectionCards = new Map<string, Point>();
          selectionGroups = new Map<string, Rect>();
          for (const cid of snap.selectedCardIds) {
            const c = store.getCard(cid);
            if (c) selectionCards.set(cid, { x: c.x, y: c.y });
          }
          for (const gid of snap.selectedGroupIds) {
            addGroupDragOrigin(gid, selectionGroups, selectionCards);
          }
        }
        gesture.current = {
          ...common,
          kind: "group",
          id,
          start,
          startWorld,
          groupId: group.id,
          ...captured,
          selectionCards,
          selectionGroups,
        };
        setCursor("grabbing");
        return;
      }

      case "card": {
        const card = cards.get(hit.cardId);
        if (!card) break;
        setEditingEdgeId(null);
        setEditingGroupId(null);
        const clone = e.altKey && canClone;
        const drag = cardPressDragSets(card.id, clone);
        gesture.current = {
          ...common,
          kind: "card",
          id,
          start,
          startWorld,
          card,
          clone,
          shiftKey: e.shiftKey,
          ...drag,
        };
        setCursor(canMove ? "grabbing" : "pointer");
        return;
      }

      case "canvas": {
        setEditingEdgeId(null);
        setEditingGroupId(null);
        focus(null);
        store.clearSelection();
        if (e.pointerType === "touch" || !canMarquee) {
          gesture.current = { ...common, kind: "pan", id, start };
          setCursor("grabbing");
        } else {
          gesture.current = { ...common, kind: "marquee", id, start, startWorld };
        }
        return;
      }
    }

    // Fallback: pan
    gesture.current = { ...common, kind: "pan", id, start };
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const end = local(e);
    const g = gesture.current;
    if (!g) {
      if (e.pointerType !== "touch") updateHoverAt(end);
      return;
    }
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, end);

    if (g.kind === "pinch") {
      const [a, b] = pointers.current.values();
      if (!a || !b) return;
      const center = midpoint(a, b);
      const next = zoomAtScreenPoint(g.camera, g.start, (g.camera.zoom * distance(a, b)) / g.distance);
      setView(panByScreenDelta(next, center.x - g.start.x, center.y - g.start.y));
      return;
    }

    if (g.id !== e.pointerId) return;

    if (g.kind === "resize-card") {
      g.dragged = true;
      applyResizeCard(g, end);
      return;
    }
    if (g.kind === "resize-group") {
      g.dragged = true;
      applyResizeGroup(g, end);
      return;
    }

    const threshold = g.kind === "marquee" ? 2 : DRAG_THRESHOLD_PX;
    if (!g.dragged) {
      if (distance(g.start, end) <= threshold) return;
      if (g.kind === "card" && e.altKey && canClone) g.clone = true;
      g.dragged = true;
    }

    g.modifiers = modifiers(e);

    if (g.kind === "link" || g.kind === "marquee" || g.kind === "group" || (g.kind === "card" && canMove)) {
      setView(g.currentCamera);
      updateDrag(g, end);
      autoPan(g, end);
    } else {
      setView(panByScreenDelta(g.camera, end.x - g.start.x, end.y - g.start.y));
    }
  }

  function up(e: PointerEvent<HTMLDivElement>) {
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    const end = local(e);
    const dragged = g.dragged || distance(g.start, end) > (g.kind === "marquee" ? 2 : DRAG_THRESHOLD_PX);

    // Clear pointer/gesture bookkeeping without wiping optimistic store yet if we're committing.
    stopAutoPan();
    const el = surface.current;
    for (const pid of pointers.current.keys()) {
      if (el?.hasPointerCapture(pid)) el.releasePointerCapture(pid);
    }
    pointers.current.clear();
    gesture.current = null;

    if (g.kind === "pinch" || g.scene !== scene || e.pointerId !== g.id) {
      setLiveTransform(null);
      store.setOverlay({ gesturing: false, linkPreview: null, alignmentGuides: null, marqueeScreen: null });
      return;
    }

    if (g.kind === "link" && canConnect) {
      const preview = linkPreview(store, g.from, end, g.currentCamera, {
        allowGroups: canGroups,
        reconnectEdgeId: g.reconnectEdgeId,
        movingEnd: g.movingEnd,
      });
      const to = preview?.target;
      store.setOverlay({ gesturing: false, linkPreview: null, alignmentGuides: null, marqueeScreen: null });
      if (g.reconnectEdgeId) {
        setArmed(null);
        if (to) {
          const source = g.movingEnd === "source" ? to : g.from;
          const target = g.movingEnd === "source" ? g.from : to;
          store.reconnectEdge(g.reconnectEdgeId, source, target);
          commit({
            type: "reconnect-edge",
            id: g.reconnectEdgeId,
            source: source.nodeId,
            sourceSide: source.side,
            target: target.nodeId,
            targetSide: target.side,
          });
        }
      } else if (!dragged && !armed) {
        setArmed(g.from);
      } else {
        setArmed(null);
        if (to) {
          const edge: Edge = {
            id: nextId(),
            source: g.from.nodeId,
            sourceSide: g.from.side,
            target: to.nodeId,
            targetSide: to.side,
            arrow: "target",
          };
          commit({ type: "connect", edge });
        }
      }
      updateHoverAt(end);
      return;
    }

    if (g.kind === "resize-card") {
      setLiveTransform(null);
      store.setOverlay({ gesturing: false });
      const next = applyResizeCard(g, end);
      setLiveTransform(null);
      commit({
        type: "resize-card",
        id: g.cardId,
        x: next.x,
        y: next.y,
        width: next.width,
        height: next.height,
      });
      updateHoverAt(end);
      return;
    }

    if (g.kind === "resize-group") {
      store.setOverlay({ gesturing: false });
      const next = applyResizeGroup(g, end);
      commit({
        type: "resize-group",
        id: g.groupId,
        x: next.x,
        y: next.y,
        width: next.width,
        height: next.height,
      });
      updateHoverAt(end);
      return;
    }

    if (g.kind === "group") {
      setLiveTransform(null);
      store.setOverlay({ gesturing: false, alignmentGuides: null });
      if (dragged && canMove) {
        g.modifiers = modifiers(e);
        setView(g.currentCamera);
        const { cardPositions, groupFrames } = applyGroupDrag(g, end);
        setLiveTransform(null);
        store.setOverlay({ gesturing: false, alignmentGuides: null });
        commit({
          type: "move-selection",
          cards: [...cardPositions.entries()].map(([id, pos]) => ({ id, x: pos.x, y: pos.y })),
          groups: [...groupFrames.entries()].map(([id, frame]) => ({ id, ...frame })),
          settleGroups: true,
        });
      }
      updateHoverAt(end);
      return;
    }

    if (g.kind === "marquee") {
      store.setOverlay({ gesturing: false, marqueeScreen: null });
      updateHoverAt(end);
      return;
    }

    if (g.kind === "card") {
      setLiveTransform(null);
      store.setOverlay({ gesturing: false, alignmentGuides: null });
      if (!dragged && pair && canConnect) {
        const source = pair.source && cards.get(pair.source);
        if (!source || source === g.card) {
          setPair({ source: g.card.id });
          return;
        }
        const dx = g.card.x + g.card.width / 2 - source.x - source.width / 2;
        const dy = g.card.y + g.card.height / 2 - source.y - source.height / 2;
        const side: Side =
          Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "bottom" : "top";
        commit({
          type: "connect",
          edge: {
            id: nextId(),
            source: source.id,
            sourceSide: side,
            target: g.card.id,
            targetSide: oppositeLinkSide(side),
            arrow: "target",
          },
        });
        setPair(null);
      } else if (!dragged) {
        if (editable && g.shiftKey) {
          const next = new Set(store.getChromeSnapshot().selectedCardIds);
          if (next.has(g.card.id)) next.delete(g.card.id);
          else next.add(g.card.id);
          focus(null);
          setEditingCardId(null);
          setEditingReadyCardId(null);
          setEditingCardHeight(null);
          store.setSelectedCards(next);
        } else {
          store.setSelectedCards([g.card.id]);
          focus(g.card.id);
          if (narrow && coarsePointer && e.pointerType === "touch") {
            setReaderCardId(g.card.id);
          } else if (canEditText && isInlineEditableCard(g.card)) {
            setEditingEdgeId(null);
            setEditingGroupId(null);
            const entry = resolveInlineEditEntry(g.card, surface.current, e.clientX, e.clientY);
            editFocusTitleRef.current = entry.focusTitle;
            editClickPointRef.current = entry.clickPoint;
            setEditingCardHeight(null);
            setEditingReadyCardId(null);
            setEditingCardId(g.card.id);
          }
        }
      } else if (canMove) {
        g.modifiers = modifiers(e);
        setView(g.currentCamera);
        const { dx, dy, cardPositions, groupFrames } = applyCardDrag(g, end);
        setLiveTransform(null);
        store.setOverlay({ gesturing: false, alignmentGuides: null });
        if (g.clone) {
          if (g.origins.size === 1) {
            const first = g.origins.entries().next().value;
            if (first) {
              const [sourceId, origin] = first;
              commit({
                type: "clone",
                id: sourceId,
                newId: nextId(),
                x: clampCameraCoordinate(origin.x + dx),
                y: clampCameraCoordinate(origin.y + dy),
              });
            }
          } else {
            const items = [...g.origins.entries()].map(([sourceId, origin]) => ({
              id: sourceId,
              newId: nextId(),
              x: clampCameraCoordinate(origin.x + dx),
              y: clampCameraCoordinate(origin.y + dy),
            }));
            commit({ type: "clone-cards", items });
            store.setSelectedCards(items.map(i => i.newId));
          }
        } else if (
          cardPositions.size === 1
          && groupFrames.size === 0
          && scene.groups.length === 0
        ) {
          const first = cardPositions.entries().next().value;
          if (first) {
            const [id, pos] = first;
            commit({ type: "move", id, x: pos.x, y: pos.y });
          }
        } else {
          commit({
            type: "move-selection",
            cards: [...cardPositions.entries()].map(([id, pos]) => ({ id, x: pos.x, y: pos.y })),
            ...(groupFrames.size > 0
              ? { groups: [...groupFrames.entries()].map(([id, frame]) => ({ id, ...frame })) }
              : {}),
            settleGroups: true,
          });
        }
      }
      updateHoverAt(end);
      return;
    }

    // Pan
    store.setOverlay({ gesturing: false });
    if (!dragged) {
      focus(null);
      store.clearSelection();
    }
    updateHoverAt(end);
  }

  function handleContextMenu(e: MouseEvent<HTMLDivElement>) {
    if (!canContextMenu || reader) return;
    const target = e.target as HTMLElement;
    if (target.closest("[data-card-editor], [data-connection-label], [data-group-name]")) return;
    if (target.closest(".q-active .q-frame")) {
      const sel = window.getSelection();
      if (sel && sel.toString().trim().length > 0) return;
    }

    const screen = local(e);
    const world = screenToWorld(camera, screen);
    const hit = store.hitTestPoint(screen, camera);

    if (hit.kind === "edge") {
      if (!canEditEdges) return;
      e.preventDefault();
      setContextMenu(null);
      setEditingEdgeId(null);
      setEditingGroupId(null);
      focus(null);
      store.setSelectedEdges([hit.edgeId]);
      return;
    }

    if (hit.kind === "card") {
      e.preventDefault();
      setEditingEdgeId(null);
      setEditingGroupId(null);
      const snap = store.getChromeSnapshot();
      const keep =
        snap.selectedCardIds.has(hit.cardId)
        && (snap.selectedCardIds.size > 1 || snap.selectedGroupIds.size > 0);
      const targetIds = keep ? [...snap.selectedCardIds] : [hit.cardId];
      focus(null);
      if (!keep) store.setSelectedCards(targetIds);
      const colors = targetIds.map(id => normalizeCardColor(cards.get(id)?.color));
      const uniformColor: CardColor | "" =
        colors.length > 0 && colors.every(c => c === colors[0]) ? colors[0]! : "";
      const canGroup =
        canGroups
        && partitionGroupSelection(scene.groups, targetIds, keep ? snap.selectedGroupIds : []).topLevelCount > 1;
      menuKeyRef.current += 1;
      setContextMenu({
        key: menuKeyRef.current,
        label: targetIds.length > 1 ? "Selected cards menu" : "Card menu",
        anchor: { x: e.clientX, y: e.clientY, align: "start" },
        target: {
          kind: "cards",
          cardIds: targetIds,
          uniformColor,
          canRecolor,
          canGroup,
          canDuplicate: canClone,
          canDelete,
        },
      });
      return;
    }

    if ((hit.kind === "group-title" || hit.kind === "group-resize") && canGroups) {
      const group = scene.groups.find(g => g.id === hit.groupId);
      if (!group) return;
      e.preventDefault();
      focus(null);
      setEditingEdgeId(null);
      setEditingGroupId(null);
      store.setSelectedGroup(group.id);
      menuKeyRef.current += 1;
      setContextMenu({
        key: menuKeyRef.current,
        label: "Group menu",
        anchor: { x: e.clientX, y: e.clientY, align: "start" },
        target: {
          kind: "group",
          groupId: group.id,
          color: normalizeCardColor(group.color),
          canRecolor,
          canRename: true,
          canUngroup: true,
        },
      });
      return;
    }

    if (hit.kind === "canvas" && canCreateText) {
      e.preventDefault();
      focus(null);
      setEditingEdgeId(null);
      setEditingGroupId(null);
      store.clearSelection();
      menuKeyRef.current += 1;
      setContextMenu({
        key: menuKeyRef.current,
        label: "Board menu",
        anchor: { x: e.clientX, y: e.clientY, align: "start" },
        target: {
          kind: "canvas",
          worldX: world.x,
          worldY: world.y,
          canCreateText: true,
        },
      });
    }
  }

  function key(e: KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing || e.key === "Process") return;

    if (e.key === "Escape") {
      if (contextMenu) {
        e.preventDefault();
        setContextMenu(null);
        return;
      }
      if (editingCardId || editingEdgeId || editingGroupId) {
        e.preventDefault();
        if (editingCardId) activeEditorFlushRef.current?.();
        setEditingCardId(null);
        setEditingReadyCardId(null);
        setEditingCardHeight(null);
        setEditingEdgeId(null);
        setEditingGroupId(null);
        focus(null);
        surface.current?.focus({ preventScroll: true });
        return;
      }
      if (isPlacingText) {
        e.preventDefault();
        onCreationToolChange?.("select");
        return;
      }
      if (gesture.current || armed || pair) {
        e.preventDefault();
        cancel();
        return;
      }
      if (active) {
        e.preventDefault();
        focus(null);
        surface.current?.focus({ preventScroll: true });
        return;
      }
      const snap = store.getChromeSnapshot();
      if (snap.selectedCardIds.size || snap.selectedEdgeIds.size || snap.selectedGroupIds.size) {
        e.preventDefault();
        store.clearSelection();
        surface.current?.focus({ preventScroll: true });
      }
      return;
    }

    modifiersChanged(e);
    if (reader || isEditableTarget(e.target)) return;

    // Spacebar hold for canvas panning (skip when focused on a button/port so keyboard Space activation works).
    const targetEl = e.target as HTMLElement;
    if (
      (e.key === " " || e.code === "Space")
      && !e.metaKey
      && !e.ctrlKey
      && !e.altKey
      && !targetEl.closest("button, [data-port], [role='menu'], [role='menuitem']")
    ) {
      e.preventDefault();
      if (!spaceHeldRef.current) {
        spaceHeldRef.current = true;
        store.setHover(null, null, null);
        setCursor("grab");
      }
      return;
    }

    // Cmd/Ctrl+G to group selected cards.
    if (
      canGroups
      && (e.metaKey || e.ctrlKey)
      && !e.altKey
      && !e.shiftKey
      && e.key.toLowerCase() === "g"
    ) {
      const snap = store.getChromeSnapshot();
      const selectedCards = [...snap.selectedCardIds];
      const selectedGroups = [...snap.selectedGroupIds];
      if ((selectedCards.length > 0 || selectedGroups.length > 0) && groupCards(selectedCards, selectedGroups)) {
        e.preventDefault();
      }
      return;
    }

    if (gesture.current || e.altKey || e.metaKey || e.ctrlKey) return;

    // Backspace / Delete: delete selected edges and cards; ungroup selected groups (keep member cards).
    if ((e.key === "Backspace" || e.key === "Delete") && canDelete && !contextMenu) {
      const snap = store.getChromeSnapshot();
      const edgeIds = [...snap.selectedEdgeIds];
      const cardIds = [...snap.selectedCardIds];
      const groupIds = [...snap.selectedGroupIds];
      if (edgeIds.length || cardIds.length || groupIds.length) {
        e.preventDefault();
        focus(null);
        setEditingEdgeId(null);
        setEditingGroupId(null);
        store.clearSelection();
        if (edgeIds.length && !cardIds.length && !groupIds.length) {
          commit({ type: "delete-edges", ids: edgeIds });
        } else if (cardIds.length && !edgeIds.length && !groupIds.length) {
          commit({ type: "delete-cards", ids: cardIds });
        } else if (groupIds.length && !cardIds.length && !edgeIds.length) {
          commit({ type: "ungroup", ids: groupIds });
        } else {
          commit({ type: "delete-selection", cardIds, edgeIds, groupIds });
        }
        return;
      }
    }

    // Creation tool hotkeys (V = Select, T = Text).
    if (!e.shiftKey && onCreationToolChange && !targetEl.closest("button, [data-quipu-card]")) {
      const lower = e.key.toLowerCase();
      if (lower === "v") {
        onCreationToolChange("select");
        return;
      }
      if (lower === "t" && canCreateText) {
        onCreationToolChange(creationTool === "text" ? "select" : "text");
        return;
      }
    }

    // Keyboard card focus, nudge, and port connection fallback.
    const id = targetEl.closest<HTMLElement>("[data-quipu-card]")?.dataset.quipuCard;
    if (!id || targetEl.closest(".q-frame")) return;
    const card = cards.get(id);
    if (!card) return;
    const side = targetEl.dataset.port as Side | undefined;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (canConnect && armed) {
        commit({
          type: "connect",
          edge: {
            id: nextId(),
            source: armed.nodeId,
            sourceSide: armed.side,
            target: id,
            targetSide: side ?? "left",
            arrow: "target",
          },
        });
        setArmed(null);
      } else if (canConnect && side) {
        setArmed({ nodeId: id, side });
      } else {
        store.setSelectedCards([id]);
        focus(id);
      }
    } else if (canMove && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
      e.preventDefault();
      const d = e.shiftKey ? 10 : 1;
      const dx = e.key === "ArrowLeft" ? -d : e.key === "ArrowRight" ? d : 0;
      const dy = e.key === "ArrowUp" ? -d : e.key === "ArrowDown" ? d : 0;
      setView(camera);
      const selected = store.getChromeSnapshot().selectedCardIds;
      if (selected.has(id) && selected.size > 1) {
        commit({
          type: "move-selection",
          cards: [...selected].flatMap(cid => {
            const c = cards.get(cid);
            return c ? [{ id: cid, x: c.x + dx, y: c.y + dy }] : [];
          }),
          settleGroups: true,
        });
      } else {
        commit({ type: "move", id, x: card.x + dx, y: card.y + dy });
      }
    }
  }

  function keyUp(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === " " || e.code === "Space") {
      if (spaceHeldRef.current) {
        spaceHeldRef.current = false;
        setCursor(isPlacingText ? "crosshair" : "default");
      }
    }
    modifiersChanged(e);
  }

  const visibleCards = useMemo(() => {
    if (!size.width || !size.height) return scene.cards;
    const marginWorld = 96 / Math.max(camera.zoom, 0.1);
    const vw = visibleWorldRect(camera, size);
    const expanded: Rect = {
      x: vw.x - marginWorld,
      y: vw.y - marginWorld,
      width: vw.width + marginWorld * 2,
      height: vw.height + marginWorld * 2,
    };
    return scene.cards.filter(card => {
      const rect = liveTransform?.cardRects?.get(card.id) ?? card;
      return rectsIntersect(rect, expanded) || card.id === editingCardId;
    });
  }, [camera, editingCardId, liveTransform?.cardRects, scene.cards, size]);

  const tokens = boardThemeTokens(theme);
  const effectiveCursor = isPlacingText ? "crosshair" : cursor;

  function handleDoubleClick(e: MouseEvent<HTMLDivElement>) {
    if (!editable || reader || isPlacingText) return;
    const target = e.target as HTMLElement;
    if (
      target.closest(
        "[data-card-editor], [data-connection-label], [data-group-name], [data-board-layer='chrome'], [data-board-context-menu], .q-connect-tool, a, button",
      )
    ) {
      return;
    }
    const screen = local(e);
    const world = screenToWorld(camera, screen);
    const hit = store.hitTestPoint(screen, camera);

    if (hit.kind === "edge" && canEditEdges) {
      e.preventDefault();
      focus(null);
      setEditingGroupId(null);
      store.setSelectedEdges([hit.edgeId]);
      setEditingEdgeId(hit.edgeId);
      return;
    }

    if (hit.kind === "group-title" && canGroups) {
      e.preventDefault();
      focus(null);
      setEditingEdgeId(null);
      store.setSelectedGroup(hit.groupId);
      setEditingGroupId(hit.groupId);
      return;
    }

    if (hit.kind === "card" && canEditText) {
      const card = cards.get(hit.cardId);
      if (card && isInlineEditableCard(card) && editingCardId !== card.id) {
        e.preventDefault();
        setEditingEdgeId(null);
        setEditingGroupId(null);
        const entry = resolveInlineEditEntry(card, surface.current, e.clientX, e.clientY);
        editFocusTitleRef.current = entry.focusTitle;
        editClickPointRef.current = entry.clickPoint;
        setEditingCardHeight(null);
        setEditingReadyCardId(null);
        store.setSelectedCards([card.id]);
        focus(card.id);
        setEditingCardId(card.id);
      }
      return;
    }

    if (hit.kind === "canvas" && canCreateText) {
      e.preventDefault();
      createTextCardAt(world, "center");
    }
  }

  return (
    <div
      ref={surface}
      role="region"
      aria-label={label}
      tabIndex={0}
      className={`q-ui q-board ${className}`}
      data-theme={theme}
      data-editable={editable ? "true" : undefined}
      data-connecting={armed || store.getOverlay().linkPreview || pair ? "true" : undefined}
      style={
        {
          "--q-accent": tokens.selection,
          cursor: effectiveCursor,
        } as CSSProperties
      }
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onDoubleClick={handleDoubleClick}
      onPointerLeave={() => {
        if (!gesture.current) {
          store.setHover(null, null, null);
        }
      }}
      onContextMenu={handleContextMenu}
      onKeyDown={key}
      onKeyUp={keyUp}
      onPointerCancel={cancel}
      onLostPointerCapture={e => {
        if (pointers.current.has(e.pointerId)) cancel();
      }}
    >
      <canvas ref={base} data-board-layer="static" aria-hidden="true" />
      <div
        className="q-world"
        inert={Boolean(reader)}
        style={
          {
            transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`,
            "--q-inverse": 1 / camera.zoom,
          } as CSSProperties
        }
      >
        {visibleCards.map(card => {
          const live = liveTransform?.cardRects?.get(card.id);
          const left = live?.x ?? card.x;
          const topPos = live?.y ?? card.y;
          const width = live?.width ?? card.width;
          const isEditing = editingCardId === card.id;
          const editorReady = isEditing && editingReadyCardId === card.id;
          const height =
            live?.height
            ?? (isEditing && editingCardHeight?.id === card.id ? editingCardHeight.height : card.height);
          const isActive = active === card.id;
          const isSelected = chrome.selectedCardIds.has(card.id);
          const isArmed = armed?.nodeId === card.id || pair?.source === card.id;
          const isEntering = enteringCardId === card.id;
          const revealClass =
            !isEntering && revealingCard?.id === card.id
              ? revealingCard.token % 2 === 0
                ? "q-revealing-a"
                : "q-revealing-b"
              : "";
          const name = card.title || card.alt || card.id;
          const nodeClass = [
            "q-node",
            isSelected ? "q-selected" : "",
            isActive ? "q-active" : "",
            isEditing ? "q-editing" : "",
            isArmed ? "q-armed" : "",
            isEntering ? "q-entering" : "",
            revealClass,
          ]
            .filter(Boolean)
            .join(" ");

          const finishCardEdit = (payload: CardEditCommitPayload, restoreBoardFocus: boolean) => {
            const grownHeight =
              editingCardHeightRef.current?.id === card.id
              && editingCardHeightRef.current.height > card.height
                ? editingCardHeightRef.current.height
                : undefined;
            setEditingCardId(null);
            setEditingReadyCardId(null);
            setEditingCardHeight(null);
            if (payload.dirty) {
              const contentChanged = payload.content !== (card.content ?? "");
              const titleChanged = payload.title !== undefined && payload.title !== (card.title ?? "");
              if (contentChanged || titleChanged || grownHeight !== undefined) {
                commit({
                  type: "update-card-content",
                  id: card.id,
                  content: payload.content,
                  ...(titleChanged ? { title: payload.title } : {}),
                  ...(grownHeight !== undefined ? { height: grownHeight } : {}),
                });
              }
            }
            if (restoreBoardFocus) {
              focus(null);
              surface.current?.focus({ preventScroll: true });
            } else {
              queueMicrotask(() => {
                if (!document.activeElement || document.activeElement === document.body) {
                  surface.current?.focus({ preventScroll: true });
                }
              });
            }
          };

          return (
            <div
              key={card.id}
              data-quipu-card={card.id}
              data-card-state={isActive ? "active" : isSelected ? "selected" : undefined}
              tabIndex={0}
              aria-label={name}
              role="group"
              className={nodeClass}
              style={{ left, top: topPos, width, height }}
            >
              <div className="q-content" inert={!isActive && !isEditing}>
                {(!isEditing || !editorReady) && (
                  <Body
                    card={card}
                    renderCard={renderCard}
                    theme={theme}
                    resolveImage={resolveImage}
                    onOpenReference={onOpenReference}
                    collapseStore={collapseStore}
                    scrollStore={scrollStore}
                    editable={canEditText}
                  />
                )}
                {isEditing && (
                  <div
                    className="q-editor-handoff"
                    data-handoff-ready={editorReady ? "true" : "false"}
                  >
                    <CardTextEditor
                      key={card.id}
                      card={card}
                      theme={theme}
                      initialClientPoint={editClickPointRef.current}
                      focusTitle={editFocusTitleRef.current}
                      collapseStore={collapseStore}
                      scrollStore={scrollStore}
                      selectionStore={selectionStore}
                      resolveImage={resolveImage}
                      onOpenReference={onOpenReference}
                      onReady={() => {
                        setEditingReadyCardId(prev => (prev === card.id ? prev : card.id));
                      }}
                      registerFlush={flush => {
                        activeEditorFlushRef.current = flush;
                      }}
                      onHeightChange={nextHeight => {
                        const next = { id: card.id, height: nextHeight };
                        editingCardHeightRef.current = next;
                        setEditingCardHeight(prev =>
                          prev && prev.id === card.id && prev.height === nextHeight ? prev : next,
                        );
                      }}
                      onCommit={(payload, reason) => finishCardEdit(payload, reason === "shortcut")}
                      onEscape={payload => finishCardEdit(payload, true)}
                    />
                  </div>
                )}
              </div>
              {(isActive || isEditing) && canMove && <div className="q-grip" title="Drag to move" />}
              {canConnect && !pair && SIDES.map(side => (
                <button
                  type="button"
                  key={side}
                  aria-label={`Connect ${name} at ${side}`}
                  data-port={side}
                  className="q-port"
                />
              ))}
            </div>
          );
        })}

        {liveTransform?.cloneGhosts?.map(ghost => (
          <div
            key={`ghost-${ghost.source.id}`}
            className="q-node q-ghost"
            inert
            aria-hidden="true"
            style={{
              left: ghost.x,
              top: ghost.y,
              width: ghost.source.width,
              height: ghost.source.height,
            }}
          >
            <Body
              card={ghost.source}
              renderCard={renderCard}
              theme={theme}
              resolveImage={resolveImage}
              onOpenReference={onOpenReference}
              collapseStore={collapseStore}
              scrollStore={scrollStore}
              editable={false}
            />
          </div>
        ))}
      </div>

      <canvas ref={top} data-board-layer="overlay" aria-hidden="true" />

      {/* Layer 4 shared floating chrome */}
      {editable && !reader && (
        <div
          data-board-layer="chrome"
          className="q-chrome-layer"
        >
          {multiSelection && (
            <MultiSelectionBar
              ref={selectionBarRef}
              theme={theme}
              className="q-chrome-abs"
              onGroup={() => groupCards(multiSelection.cardIds, multiSelection.groupIds)}
            />
          )}

          {edgeForMenu && (
            <EdgeFloatingToolbar
              ref={edgeMenuRef}
              edgeId={edgeForMenu.id}
              color={edgeForMenu.color}
              arrow={edgeForMenu.arrow}
              theme={theme}
              className="q-chrome-edge-menu"
              onRecolor={(edgeId, color) => {
                if (canRecolor) commit({ type: "update-edge", id: edgeId, patch: { color } });
              }}
              onEditLabel={edgeId => setEditingEdgeId(edgeId)}
              onCycleArrow={(edgeId, nextArrow: LinkArrow) =>
                commit({ type: "update-edge", id: edgeId, patch: { arrow: nextArrow } })
              }
              onDelete={edgeId => {
                if (!canDelete) return;
                store.setSelectedEdges([]);
                commit({ type: "delete-edges", ids: [edgeId] });
              }}
            />
          )}

          {edgeForEdit && (
            <div
              ref={edgeEditRef}
              className="q-chrome-edge-edit nodrag nopan nowheel"
              onPointerDown={event => event.stopPropagation()}
            >
              <EdgeLabelEditor
                key={edgeForEdit.id}
                initialValue={edgeForEdit.label ?? ""}
                theme={theme}
                color={edgeForEdit.color}
                onCommit={value => {
                  setEditingEdgeId(null);
                  if (value !== (edgeForEdit.label ?? "")) {
                    commit({ type: "update-edge", id: edgeForEdit.id, patch: { label: value } });
                  }
                }}
                onCancel={() => setEditingEdgeId(null)}
              />
            </div>
          )}

          {groupForChrome && (
            <div
              ref={groupChromeRef}
              className="q-chrome-group nodrag nopan nowheel"
              onPointerDown={event => event.stopPropagation()}
            >
              {editingGroupId === groupForChrome.id ? (
                <GroupRenameEditor
                  key={groupForChrome.id}
                  initialName={groupForChrome.name}
                  theme={theme}
                  onCommit={name => {
                    setEditingGroupId(null);
                    commit({ type: "rename-group", id: groupForChrome.id, name });
                  }}
                  onCancel={() => setEditingGroupId(null)}
                />
              ) : (
                <GroupMenuButton
                  theme={theme}
                  expanded={
                    contextMenu?.target.kind === "group"
                    && contextMenu.target.groupId === groupForChrome.id
                  }
                  onOpen={rect => {
                    store.setSelectedGroup(groupForChrome.id);
                    if (
                      contextMenu?.target.kind === "group"
                      && contextMenu.target.groupId === groupForChrome.id
                    ) {
                      setContextMenu(null);
                      return;
                    }
                    menuKeyRef.current += 1;
                    setContextMenu({
                      key: menuKeyRef.current,
                      label: "Group menu",
                      anchor: {
                        x: rect.left,
                        y: rect.bottom,
                        width: rect.width,
                        height: rect.height,
                        align: "end",
                      },
                      target: {
                        kind: "group",
                        groupId: groupForChrome.id,
                        color: normalizeCardColor(groupForChrome.color),
                        canRecolor,
                        canRename: true,
                        canUngroup: true,
                      },
                    });
                  }}
                />
              )}
            </div>
          )}
        </div>
      )}

      {canContextMenu && (
        <BoardContextMenu
          session={contextMenu}
          theme={theme}
          onClose={() => setContextMenu(null)}
          onRecolorCards={(ids, color) => commit({ type: "recolor-cards", ids, color })}
          onGroupCards={ids => {
            groupCards(ids, [...store.getChromeSnapshot().selectedGroupIds]);
          }}
          onDuplicateCards={ids => duplicateCards(ids)}
          onDeleteCards={ids => {
            focus(null);
            store.clearSelection();
            commit({ type: "delete-cards", ids });
          }}
          onRecolorGroup={(groupId, color) => commit({ type: "recolor-group", id: groupId, color })}
          onRenameGroup={groupId => {
            store.setSelectedGroup(groupId);
            setEditingGroupId(groupId);
          }}
          onUngroup={groupId => {
            store.setSelectedGroup(null);
            commit({ type: "ungroup", ids: [groupId] });
          }}
          onCreateTextCard={(worldX, worldY) => createTextCardAt({ x: worldX, y: worldY }, "top-left")}
        />
      )}

      {narrow && coarsePointer && !reader && canConnect && (
        <button
          type="button"
          className="q-connect-tool"
          aria-pressed={Boolean(pair)}
          onClick={() => {
            cancel();
            focus(null);
            setPair(pair ? null : {});
          }}
        >
          {pair ? (pair.source ? "Tap another card · Cancel" : "Tap a card · Cancel") : "Connect cards"}
        </button>
      )}

      {reader && (
        <div className="q-reader">
          <button
            type="button"
            onClick={() => {
              setReaderCardId(null);
              focus(null);
              surface.current?.focus();
            }}
          >
            ← Back to board
          </button>
          <Body
            card={reader}
            renderCard={renderCard}
            theme={theme}
            resolveImage={resolveImage}
            onOpenReference={onOpenReference}
            collapseStore={collapseStore}
            scrollStore={scrollStore}
            editable={false}
          />
        </div>
      )}
    </div>
  );
}
