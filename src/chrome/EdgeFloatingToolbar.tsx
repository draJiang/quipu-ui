"use client";

import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Minus,
  Pencil,
  Trash2,
} from "lucide-react";
import {
  Fragment,
  forwardRef,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import { worldToScreen } from "../engine/camera.js";
import {
  CARD_COLORS,
  CARD_COLOR_PALETTE,
  normalizeCardColor,
  type CardColor,
} from "../engine/card-colors.js";
import {
  LINK_LABEL_LIMIT,
  cleanLinkLabel,
  nextLinkArrow,
} from "../engine/link-dot.js";
import {
  EDGE_NOTE_LINE_HEIGHT,
  EDGE_NOTE_MAX_TEXT,
  EDGE_NOTE_PAD_X,
  EDGE_NOTE_PAD_Y,
  edgeNotePillRect,
  layoutEdgeNotePill,
} from "../engine/scene-store.js";
import type {
  BezierGeometry,
  BoardCameraState,
  BoardEdgeItem,
  ColorScheme,
  LinkArrow,
  Size,
} from "../engine/types.js";
import { ColorSwatch } from "./ColorSwatch.js";

const ARROW_ICON = {
  target: ArrowRight,
  source: ArrowLeft,
  both: ArrowLeftRight,
  none: Minus,
} as const;

export interface EdgeGeometryStoreLike {
  getEdge(id: string): BoardEdgeItem | undefined;
  getEdgeGeometry(edge: BoardEdgeItem): BezierGeometry | null;
}

export interface EdgeToolbarPosition {
  left: number;
  top: number;
}

/**
 * Compute clamped screen-space anchor coordinates (horizontal center, bottom edge)
 * for the floating edge toolbar above (or flipped below) an edge's Bezier midpoint.
 */
export function computeEdgeToolbarPosition(
  store: EdgeGeometryStoreLike,
  edge: Pick<BoardEdgeItem, "id" | "label">,
  camera: BoardCameraState,
  viewport: Size,
  menuSize: Size,
): EdgeToolbarPosition | null {
  const liveEdge = store.getEdge(edge.id);
  if (!liveEdge) return null;
  const geom = store.getEdgeGeometry(liveEdge);
  if (!geom) return null;
  const mid = worldToScreen(camera, { x: geom.labelX, y: geom.labelY });
  const pill = liveEdge.label
    ? edgeNotePillRect(liveEdge.label, { x: geom.labelX, y: geom.labelY }, camera.zoom)
    : null;
  const offset = Math.max(36, pill ? (pill.height * camera.zoom) / 2 + 10 : 0);
  const halfWidth = menuSize.width / 2;
  const height = menuSize.height;
  const left = Math.max(halfWidth + 8, Math.min(mid.x, viewport.width - halfWidth - 8));
  const bottom = mid.y - offset < height + 8 ? mid.y + offset + height : mid.y - offset;
  return {
    left: Math.round(left),
    top: Math.round(Math.min(bottom, viewport.height - 8)),
  };
}

export interface EdgeLabelEditorPosition {
  left: number;
  top: number;
  transform: string;
}

/** Compute screen-space midpoint placement for the inline edge label editor. */
export function computeEdgeLabelEditorPosition(
  store: EdgeGeometryStoreLike,
  edgeId: string,
  camera: BoardCameraState,
): EdgeLabelEditorPosition | null {
  const edge = store.getEdge(edgeId);
  if (!edge) return null;
  const geom = store.getEdgeGeometry(edge);
  if (!geom) return null;
  const mid = worldToScreen(camera, { x: geom.labelX, y: geom.labelY });
  return {
    left: Math.round(mid.x),
    top: Math.round(mid.y),
    transform: `translate(-50%, -50%) scale(${camera.zoom})`,
  };
}

export interface EdgeFloatingToolbarProps {
  edgeId: string;
  color?: CardColor;
  arrow: LinkArrow;
  theme?: ColorScheme;
  onRecolor: (edgeId: string, color: CardColor) => void;
  onEditLabel: (edgeId: string) => void;
  onCycleArrow: (edgeId: string, next: LinkArrow) => void;
  onDelete: (edgeId: string) => void;
  /** Optional host tooltip wrapper (e.g. AppTooltip in Quipu desktop). */
  renderTooltip?: (label: string, button: ReactElement) => ReactNode;
  className?: string;
  style?: CSSProperties;
}

export const EdgeFloatingToolbar = forwardRef<HTMLDivElement, EdgeFloatingToolbarProps>(
  function EdgeFloatingToolbar(
    {
      edgeId,
      color,
      arrow,
      theme = "light",
      onRecolor,
      onEditLabel,
      onCycleArrow,
      onDelete,
      renderTooltip,
      className,
      style,
    },
    ref,
  ) {
    const ArrowIcon = ARROW_ICON[arrow] ?? ArrowRight;
    const normalized = normalizeCardColor(color);
    const wrap = (key: string, label: string, button: ReactElement) =>
      renderTooltip ? <Fragment key={key}>{renderTooltip(label, button)}</Fragment> : button;

    return (
      <div
        ref={ref}
        role="menu"
        aria-label="Connection menu"
        data-arrow={arrow}
        data-theme={theme}
        style={style}
        className={className ? `q-chrome-surface q-floating-toolbar nodrag nopan nowheel ${className}` : "q-chrome-surface q-floating-toolbar nodrag nopan nowheel"}
        onPointerDown={event => event.stopPropagation()}
        onClick={event => event.stopPropagation()}
        onDoubleClick={event => {
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        {CARD_COLORS.map(colorId => {
          const selected = normalized === colorId;
          const label = `${CARD_COLOR_PALETTE[colorId].label} color`;
          const button = (
            <button
              key={renderTooltip ? undefined : colorId}
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              aria-label={label}
              title={renderTooltip ? undefined : label}
              className="q-toolbar-btn q-toolbar-swatch-btn"
              onClick={() => {
                if (!selected) onRecolor(edgeId, colorId);
              }}
            >
              <ColorSwatch color={colorId} selected={selected} compact theme={theme} />
            </button>
          );
          return wrap(colorId, label, button);
        })}

        <span role="separator" aria-orientation="vertical" className="q-toolbar-sep" />

        {wrap(
          "edit-label",
          "Edit connection label",
          <button
            type="button"
            role="menuitem"
            aria-label="Edit connection label"
            title={renderTooltip ? undefined : "Edit connection label"}
            className="q-toolbar-btn"
            onClick={() => onEditLabel(edgeId)}
          >
            <Pencil aria-hidden="true" className="q-toolbar-icon" />
          </button>,
        )}

        {wrap(
          "cycle-arrow",
          "Change arrow direction",
          <button
            type="button"
            role="menuitem"
            aria-label="Change arrow direction"
            title={renderTooltip ? undefined : "Change arrow direction"}
            className="q-toolbar-btn"
            onClick={() => onCycleArrow(edgeId, nextLinkArrow(arrow))}
          >
            <ArrowIcon aria-hidden="true" className="q-toolbar-icon" />
          </button>,
        )}

        {wrap(
          "delete-edge",
          "Delete connection",
          <button
            type="button"
            role="menuitem"
            aria-label="Delete connection"
            title={renderTooltip ? undefined : "Delete connection"}
            className="q-toolbar-btn q-toolbar-btn-danger"
            onClick={() => onDelete(edgeId)}
          >
            <Trash2 aria-hidden="true" className="q-toolbar-icon" />
          </button>,
        )}
      </div>
    );
  },
);

export interface EdgeLabelEditorProps {
  initialValue: string;
  theme?: ColorScheme;
  color?: CardColor;
  onCommit: (value: string) => void;
  onCancel: () => void;
  className?: string;
}

function measureDomSingleLineWidth(el: HTMLElement, text: string): number {
  const cs = getComputedStyle(el);
  const probe = document.createElement("span");
  probe.style.position = "fixed";
  probe.style.left = "-99999px";
  probe.style.top = "-99999px";
  probe.style.visibility = "hidden";
  probe.style.pointerEvents = "none";
  probe.style.whiteSpace = "pre";
  probe.style.fontFamily = cs.fontFamily;
  probe.style.fontSize = cs.fontSize;
  probe.style.fontWeight = cs.fontWeight;
  probe.style.fontStyle = cs.fontStyle;
  probe.style.letterSpacing = cs.letterSpacing;
  probe.style.lineHeight = cs.lineHeight;
  probe.textContent = text;
  document.body.appendChild(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  return width;
}

export function EdgeLabelEditor({
  initialValue,
  theme = "light",
  color,
  onCommit,
  onCancel,
  className,
}: EdgeLabelEditorProps): ReactElement {
  const [draft, setDraft] = useState(initialValue);
  const committed = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const normalizedColor = normalizeCardColor(color);
  const borderColor = normalizedColor !== "default"
    ? CARD_COLOR_PALETTE[normalizedColor].swatch[theme].border
    : undefined;

  const pillLayout = layoutEdgeNotePill(draft || "Label", { x: 0, y: 0 }, 1);
  const isSingleLine = (pillLayout?.lines.length ?? 1) <= 1;
  const basePillHeight = EDGE_NOTE_LINE_HEIGHT + EDGE_NOTE_PAD_Y * 2;
  const pillWidth = Math.max(draft ? 0 : 72, Math.ceil(pillLayout?.rect.width ?? 72));
  const pillHeight = Math.max(basePillHeight, Math.ceil(pillLayout?.rect.height ?? basePillHeight));
  const innerTarget = isSingleLine
    ? pillWidth - 6
    : Math.min(EDGE_NOTE_MAX_TEXT + 2, pillWidth - 6);
  const padInline = Math.max(2, Math.floor((pillWidth - 2 - innerTarget) / 2));

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.width = `${pillWidth}px`;
    el.style.paddingInline = `${padInline}px`;
    el.style.height = "0px";
    let scrollH = el.scrollHeight;
    if (isSingleLine && draft && scrollH + 2 > basePillHeight) {
      const domWidth = measureDomSingleLineWidth(el, draft);
      if (Number.isFinite(domWidth) && domWidth > 0) {
        const widened = Math.min(
          EDGE_NOTE_MAX_TEXT + EDGE_NOTE_PAD_X * 2,
          Math.ceil(domWidth + EDGE_NOTE_PAD_X * 2),
        );
        if (widened > pillWidth) {
          el.style.width = `${widened}px`;
          const widenedInner = Math.min(EDGE_NOTE_MAX_TEXT + 2, widened - 6);
          el.style.paddingInline = `${Math.max(2, Math.floor((widened - 2 - widenedInner) / 2))}px`;
          scrollH = el.scrollHeight;
        }
      }
    }
    el.style.height = `${Math.max(pillHeight, scrollH + 2)}px`;
  }, [draft, pillWidth, pillHeight, padInline, isSingleLine, basePillHeight]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    const len = el.value.length;
    el.setSelectionRange(len, len);
  }, []);

  const commit = (value: string) => {
    if (committed.current) return;
    committed.current = true;
    onCommit(cleanLinkLabel(value));
  };

  return (
    <textarea
      ref={textareaRef}
      rows={1}
      aria-label="Connection label"
      placeholder="Label"
      value={draft}
      maxLength={LINK_LABEL_LIMIT}
      autoFocus
      data-connection-label=""
      data-theme={theme}
      style={{
        width: `${pillWidth}px`,
        minHeight: `${basePillHeight}px`,
        paddingInline: `${padInline}px`,
        ...(borderColor ? { borderColor } : {}),
      }}
      className={className ? `q-chrome-surface q-edge-label-editor nodrag nopan nowheel ${className}` : "q-chrome-surface q-edge-label-editor nodrag nopan nowheel"}
      onChange={event => setDraft(event.target.value.replace(/[\r\n]+/g, " "))}
      onPointerDown={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing || event.key === "Process") return;
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          event.preventDefault();
          committed.current = true;
          onCancel();
        }
      }}
      onBlur={() => commit(draft)}
    />
  );
}
