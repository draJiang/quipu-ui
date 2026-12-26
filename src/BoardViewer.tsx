"use client";

import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactElement } from "react";
import { applyWheelCamera, clampCameraCoordinate, screenToWorld, fitWorldBounds, panByScreenDelta, zoomAtScreenPoint }
  from "./engine/camera.js";
import { oppositeLinkSide } from "./engine/bezier.js";
import { boardThemeTokens, type BoardCameraState, type Point } from "./engine/types.js";
import { createStore, linkPreview, paint, type LinkStart } from "./board-runtime.js";
import { DragResolver, DRAG_THRESHOLD_PX } from "./engine/drag.js";
import type { AlignmentGuideState } from "./engine/alignment-guides.js";
import { computeEdgeAutoPanDelta, createAutoPanArmState, updateAutoPanArmState,
  type AutoPanArmState } from "./engine/auto-pan.js";
import { CardFrame } from "./DocumentView.js";
import { applyBoardEdit } from "./scene.js";
import type { BoardEdit, BoardProps, Card, CardFrameProps, Edge, Side } from "./types.js";

type Modifiers = Pick<PointerEvent, "shiftKey" | "ctrlKey" | "metaKey">;
type Moving = Point & { id: string; clone: boolean; guides: AlignmentGuideState | null };

type Gesture = {
  currentCamera: BoardCameraState;
  modifiers: Modifiers;
  arm?: AutoPanArmState;
  start: Point;
  camera: BoardCameraState;
  scene: BoardProps["scene"];
  dragged: boolean;
} & (
  | { kind: "pan"; id: number }
  | { kind: "card"; id: number; card: Card; clone: boolean }
  | { kind: "link"; id: number; from: LinkStart }
  | { kind: "pinch"; distance: number }
);

const sides: Side[] = ["left", "top", "right", "bottom"];
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function nextId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, "0")).join("");
}

function connection(from: LinkStart, to: LinkStart): Edge {
  return { id: nextId(), source: from.nodeId, sourceSide: from.side,
    target: to.nodeId, targetSide: to.side, arrow: "target" };
}

const Body = memo(function Body({ renderCard, ...props }: CardFrameProps & Pick<BoardProps, "renderCard">) {
  return <CardFrame {...props}>{renderCard?.(props.card)}</CardFrame>;
});

/** Changes are controlled by the host. The source scene never sees a partially
 * dragged position, a cancelled link, or navigation-only updates. */
export function BoardViewer({
  scene, onChange, features, onFocusCard, onZoomChange, renderCard, resolveImage,
  onOpenReference, theme = "light", className = "", label = "Whiteboard", ref,
}: BoardProps): ReactElement {
  const surface = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const top = useRef<HTMLCanvasElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [view, setView] = useState<BoardCameraState | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [armed, setArmed] = useState<LinkStart | null>(null);
  const [pair, setPair] = useState<{ source?: string } | null>(null);
  const [preview, setPreview] = useState<ReturnType<typeof linkPreview>>(null);
  const [moving, setMoving] = useState<Moving | null>(null);
  const panFrame = useRef<number | null>(null);
  const canMove = !!onChange && features?.move !== false;
  const canConnect = !!onChange && features?.connect !== false;

  const cards = useMemo(() => new Map(scene.cards.map(c => [c.id, c])), [scene]);
  const store = useMemo(() => createStore(scene), [scene]);
  const bounds = useMemo(() => ({ x: 0, y: 0, ...size }), [size]);
  const resolver = useMemo(() => new DragResolver(store, () => bounds), [store, bounds]);
  const fit = useMemo(() => fitWorldBounds(store.getContentBounds(), size, .085), [store, size]);
  const camera = view ?? fit;
  const narrow = size.width > 0 && size.width < 600;
  const reader = narrow && active ? cards.get(active) : null;
  const focus = useCallback((id: string | null) => {
    setActive(id);
    onFocusCard?.(id);
  }, [onFocusCard]);

  const stopAutoPan = useCallback(() => {
    if (panFrame.current !== null) cancelAnimationFrame(panFrame.current);
    panFrame.current = null;
  }, []);
  const cancel = useCallback(() => {
    stopAutoPan();
    gesture.current = null;
    pointers.current.clear();
    setMoving(null);
    setPreview(null);
    setArmed(null);
    setPair(null);
  }, [stopAutoPan]);

  useLayoutEffect(() => {
    const el = surface.current!;
    const resize = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    resize.observe(el);
    window.addEventListener("blur", cancel);
    return () => {
      stopAutoPan();
      resize.disconnect();
      window.removeEventListener("blur", cancel);
    };
  }, [cancel, stopAutoPan]);

  useLayoutEffect(() => {
    cancel();
    setActive(id => id && cards.has(id) ? id : null);
  }, [cards, canMove, canConnect, cancel]);

  useLayoutEffect(() => {
    const el = surface.current!;
    function wheel(e: WheelEvent) {
      if (reader || !el.contains(document.activeElement)) return;
      if (!e.ctrlKey && !e.metaKey && (e.target as Element).closest(".q-active .q-frame")) return;
      e.preventDefault();
      if (gesture.current) return;
      const rect = el.getBoundingClientRect();
      const anchor = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      setView(prev => applyWheelCamera(prev ?? fit, {
        deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode,
        ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, anchor,
      }));
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [fit, reader]);

  useEffect(() => { if (size.width) onZoomChange?.(camera.zoom); }, [camera.zoom, size.width, onZoomChange]);

  useImperativeHandle(ref, () => ({
    fit() { cancel(); focus(null); setView(null); },
    focusCard(id) {
      const card = cards.get(id);
      if (!card) return;
      cancel();
      focus(id);
      setView(fitWorldBounds(card, size, .1, 1.4));
      surface.current?.focus({ preventScroll: true });
    },
    zoomBy(factor) {
      if (!Number.isFinite(factor) || factor <= 0) return;
      cancel();
      setView(prev => {
        const current = prev ?? fit;
        return zoomAtScreenPoint(current, { x: size.width / 2, y: size.height / 2 }, current.zoom * factor);
      });
    },
  }), [cards, fit, size, cancel, focus]);

  // The same store and painters as the desktop. A move only invalidates the
  // dragged geometry; an effect cleanup restores it even on Escape/cancel.
  useLayoutEffect(() => {
    const original = moving && !moving.clone && cards.get(moving.id);
    if (moving && original) store.translateCards(new Map([[moving.id, moving]]));
    store.setOverlay({ linkPreview: preview, alignmentGuides: moving?.guides ?? null });
    paint(base.current!, top.current!, store, camera, size, theme);
    return () => {
      if (original) store.translateCards(new Map([[original.id, original]]));
    };
  }, [camera, size, theme, moving, preview, store, cards]);

  function commit(edit: BoardEdit) {
    const next = applyBoardEdit(scene, edit);
    if (next !== scene) onChange?.(next, edit);
  }

  function local(e: PointerEvent) {
    const bounds = surface.current!.getBoundingClientRect();
    return { x: e.clientX - bounds.left, y: e.clientY - bounds.top };
  }

  function down(e: PointerEvent<HTMLDivElement>) {
    if (reader || (e.button !== 0 && e.button !== 1)) return;
    const target = e.target as HTMLElement;
    if (target.closest(".q-connect-tool")) return;
    if (target.closest(".q-active .q-frame") && e.button === 0 && !armed) return;
    if (pointers.current.size >= 2) return;
    const start = local(e);
    const id = e.pointerId;
    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(id);
    pointers.current.set(id, start);
    const common = { camera, currentCamera: camera, scene, dragged: false, modifiers: modifiers(e) };
    if (pointers.current.size === 2) {
      stopAutoPan();
      const first = pointers.current.values().next().value!;
      setMoving(null);
      setArmed(null);
      setPreview(null);
      gesture.current = { ...common, kind: "pinch", start: midpoint(first, start), distance: Math.max(1, distance(first, start)) };
      return;
    }
    const item = target.closest<HTMLElement>("[data-quipu-card]");
    const card = cards.get(item?.dataset.quipuCard ?? "");
    const handle = target.closest<HTMLElement>("[data-port]")?.dataset.port as Side | undefined;
    if (canConnect && card && (handle || armed) && e.button === 0) {
      const from = armed ?? { nodeId: card.id, side: handle! };
      gesture.current = { ...common, kind: "link", id, start, from };
      setPreview(linkPreview(store, from, start, camera));
    } else {
      setArmed(null);
      gesture.current = card && e.button === 0
        ? { ...common, kind: "card", id, start, card, clone: e.altKey && features?.clone !== false }
        : { ...common, kind: "pan", id, start };
    }
  }

  function modifiers({ shiftKey, ctrlKey, metaKey }: Modifiers) {
    return { shiftKey, ctrlKey, metaKey };
  }

  function position(g: Extract<Gesture, { kind: "card" }>, screen: Point): Moving {
    const { dx, dy, guides } = resolver.resolveCardDragDelta({
      startWorld: screenToWorld(g.camera, g.start),
      origins: new Map([[g.card.id, g.card]]),
      groupOrigins: new Map(),
      altClone: g.clone,
    }, { screen, ...g.modifiers }, g.currentCamera, features?.snap !== false);
    return {
      id: g.card.id, clone: g.clone, guides,
      x: clampCameraCoordinate(g.card.x + dx),
      y: clampCameraCoordinate(g.card.y + dy),
    };
  }

  function updateDrag(g: Extract<Gesture, { kind: "link" | "card" }>, screen: Point) {
    if (g.kind === "link") setPreview(linkPreview(store, g.from, screen, g.currentCamera));
    else setMoving(position(g, screen));
  }

  function autoPan(g: Extract<Gesture, { kind: "link" | "card" }>, screen: Point) {
    if (features?.autoPan === false) return;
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

  function modifiersChanged(e: KeyboardEvent) {
    const g = gesture.current;
    if (g?.kind !== "card" || !g.dragged || !canMove) return;
    const point = pointers.current.get(g.id);
    if (!point || !["Shift", "Control", "Meta"].includes(e.key)) return;
    g.modifiers = modifiers(e);
    updateDrag(g, point);
  }

  function move(e: PointerEvent) {
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    const end = local(e);
    pointers.current.set(e.pointerId, end);
    if (g.kind === "pinch") {
      const [a, b] = pointers.current.values();
      if (!a || !b) return;
      const center = midpoint(a, b);
      const next = zoomAtScreenPoint(g.camera, g.start, g.camera.zoom * distance(a, b) / g.distance);
      setView(panByScreenDelta(next, center.x - g.start.x, center.y - g.start.y));
      return;
    }
    if (g.id !== e.pointerId) return;
    if (!g.dragged) {
      if (distance(g.start, end) <= DRAG_THRESHOLD_PX) return;
      if (g.kind === "card" && e.altKey && features?.clone !== false) g.clone = true;
      g.dragged = true;
    }
    g.modifiers = modifiers(e);
    if (g.kind === "link" || (g.kind === "card" && canMove)) {
      setView(g.currentCamera);
      updateDrag(g, end);
      autoPan(g, end);
    } else {
      setView(panByScreenDelta(g.camera, end.x - g.start.x, end.y - g.start.y));
    }
  }

  function up(e: PointerEvent) {
    const g = gesture.current;
    if (!g || !pointers.current.has(e.pointerId)) return;
    cancel();
    if (g.kind === "pinch" || g.scene !== scene || e.pointerId !== g.id) return;
    const end = local(e);
    const dragged = g.dragged || distance(g.start, end) > DRAG_THRESHOLD_PX;
    if (g.kind === "link" && canConnect) {
      const to = linkPreview(store, g.from, end, g.currentCamera)?.target;
      if (!dragged && !armed) setArmed(g.from);
      else if (to) commit({ type: "connect", edge: connection(g.from, to) });
    } else if (g.kind === "card") {
      if (!dragged && pair && canConnect) {
        const source = pair.source && cards.get(pair.source);
        if (!source || source === g.card) {
          setPair({ source: g.card.id });
          return;
        }
        const dx = g.card.x + g.card.width / 2 - source.x - source.width / 2;
        const dy = g.card.y + g.card.height / 2 - source.y - source.height / 2;
        const side = Math.abs(dx) > Math.abs(dy)
          ? (dx > 0 ? "right" : "left") : (dy > 0 ? "bottom" : "top");
        commit({ type: "connect", edge: connection({ nodeId: source.id, side },
          { nodeId: g.card.id, side: oppositeLinkSide(side) }) });
      } else if (!dragged) focus(g.card.id);
      else if (canMove) {
        g.modifiers = modifiers(e);
        setView(g.currentCamera);
        const { id, x, y } = position(g, end);
        commit(g.clone ? { type: "clone", id, x, y, newId: nextId() } : { type: "move", id, x, y });
      }
    } else if (!dragged) focus(null);
  }

  function key(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      cancel();
      focus(null);
      surface.current?.focus({ preventScroll: true });
      return;
    }
    modifiersChanged(e);
    if (reader || gesture.current || e.altKey || e.metaKey || e.ctrlKey) return;
    const el = e.target as HTMLElement;
    const id = el.closest<HTMLElement>("[data-quipu-card]")?.dataset.quipuCard;
    if (!id || el.closest(".q-frame")) return;
    const card = cards.get(id);
    if (!card) return;
    const side = el.dataset.port as Side | undefined;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (canConnect && armed) {
        commit({ type: "connect", edge: connection(armed, { nodeId: id, side: side ?? "left" }) });
        setArmed(null);
      } else if (canConnect && side) setArmed({ nodeId: id, side });
      else focus(id);
    } else if (canMove && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
      e.preventDefault();
      const d = e.shiftKey ? 10 : 1;
      setView(camera);
      commit({ type: "move", id, x: card.x + (e.key === "ArrowLeft" ? -d : e.key === "ArrowRight" ? d : 0),
        y: card.y + (e.key === "ArrowUp" ? -d : e.key === "ArrowDown" ? d : 0) });
    }
  }

  const visible = store.queryVisibleCards(camera, size, 96);
  const ghost = moving?.clone && cards.get(moving.id);
  if (moving && !moving.clone && !visible.some(c => c.id === moving.id)) {
    const dragged = store.getCard(moving.id);
    if (dragged) visible.push(dragged);
  }
  const body = (card: Card) => <Body {...{ card, renderCard, theme, resolveImage, onOpenReference }} />;
  return <div ref={surface} role="region" aria-label={label} tabIndex={0}
    className={`q-ui q-board ${className}`} data-theme={theme}
    data-connecting={armed || preview || pair ? "true" : undefined}
    style={{ "--q-accent": boardThemeTokens(theme).selection } as CSSProperties}
    onPointerDown={down} onPointerMove={move} onPointerUp={up} onKeyDown={key} onKeyUp={modifiersChanged}
    onPointerCancel={cancel} onLostPointerCapture={e => { if (pointers.current.has(e.pointerId)) cancel(); }}>
    <canvas ref={base} aria-hidden="true" />
    <div className="q-world" inert={!!reader} style={{
      transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`,
      "--q-inverse": 1 / camera.zoom,
    } as CSSProperties}>
      {visible.map(item => {
        const card = cards.get(item.id)!;
        const pos = moving?.id === card.id && !moving.clone ? moving : card;
        const selected = active === card.id;
        const name = card.title || card.alt || card.id;
        return <div key={card.id} data-quipu-card={card.id} tabIndex={0} aria-label={name} role="group"
          className={`q-node${selected ? " q-active" : ""}${armed?.nodeId === card.id || pair?.source === card.id ? " q-armed" : ""}`}
          style={{ left: pos.x, top: pos.y, width: card.width, height: card.height }}>
          <div className="q-content" inert={!selected}>{body(card)}</div>
          {selected && canMove && <div className="q-grip" title="Drag to move" />}
          {canConnect && !pair && sides.map(side => <button type="button" key={side}
            aria-label={`Connect ${name} at ${side}`} data-port={side} className="q-port" />)}
        </div>;
      })}
      {ghost && moving && <div className="q-node q-ghost" inert aria-hidden="true"
        style={{ left: moving.x, top: moving.y, width: ghost.width, height: ghost.height }}>
        {body(ghost)}
      </div>}
    </div>
    <canvas ref={top} data-board-layer="overlay" aria-hidden="true" />
    {narrow && !reader && canConnect && <button type="button" className="q-connect-tool"
      aria-pressed={!!pair} onClick={() => {
        cancel();
        focus(null);
        setPair(pair ? null : {});
      }}>
      {pair ? (pair.source ? "Tap another card · Cancel" : "Tap a card · Cancel") : "Connect cards"}
    </button>}
    {reader && <div className="q-reader">
      <button type="button" onClick={() => { focus(null); surface.current?.focus(); }}>← Back to board</button>
      {body(reader)}
    </div>}
  </div>;
}
