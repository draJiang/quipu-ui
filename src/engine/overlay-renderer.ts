import type { LinkSide } from "./card-link-zones.js";
import { sortGroupsBackToFront } from "./board-group-geometry.js";
import type { AlignmentGuideState } from "./alignment-guides.js";
import { arrowRotationForSide, computeBezierEdge, oppositeLinkSide } from "./bezier.js";
import { worldRectToScreen, worldToScreen } from "./camera.js";
import { BoardSceneStore, EDGE_NOTE_MIN_ZOOM } from "./scene-store.js";
import { edgeStroke, drawArrowhead, drawCard, drawEdge, drawEdgeNotePill, drawGroupLabel, traceRoundedRect, type CardCoverProvider, type CardTileProvider } from "./static-renderer.js";
import type {
  BoardCameraState,
  BoardThemeTokens,
  Point,
  Rect,
  Size,
} from "./types.js";

const LINK_DOT_RADIUS = 5;

function crisp(v: number): number {
  return Math.round(v) + 0.5;
}

function drawAlignmentGuides(
  ctx: CanvasRenderingContext2D,
  guides: AlignmentGuideState,
  camera: BoardCameraState,
  theme: BoardThemeTokens,
): void {
  // Draw translucent blue spacing bands + crisp ruler line + end caps (no pixel number pills).
  if (guides.spacings.length > 0) {
    for (const s of guides.spacings) {
      ctx.save();
      if (s.axis === "horizontal") {
        const p1 = worldToScreen(camera, { x: s.from, y: s.bandStart });
        const p2 = worldToScreen(camera, { x: s.to, y: s.bandEnd });
        const gap = p2.x - p1.x;
        const bandH = p2.y - p1.y;
        if (gap >= 1 && bandH > 0) {
          ctx.fillStyle = theme.guideSpacingFill;
          ctx.fillRect(p1.x, p1.y, gap, bandH);
          const y = crisp((p1.y + p2.y) / 2);
          const x1 = crisp(p1.x);
          const x2 = crisp(p2.x);
          const cap = Math.min(4, Math.max(2, bandH / 2));
          ctx.strokeStyle = theme.selection;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x1, y);
          ctx.lineTo(x2, y);
          ctx.moveTo(x1, y - cap);
          ctx.lineTo(x1, y + cap);
          ctx.moveTo(x2, y - cap);
          ctx.lineTo(x2, y + cap);
          ctx.stroke();
        }
      } else {
        const p1 = worldToScreen(camera, { x: s.bandStart, y: s.from });
        const p2 = worldToScreen(camera, { x: s.bandEnd, y: s.to });
        const gap = p2.y - p1.y;
        const bandW = p2.x - p1.x;
        if (gap >= 1 && bandW > 0) {
          ctx.fillStyle = theme.guideSpacingFill;
          ctx.fillRect(p1.x, p1.y, bandW, gap);
          const x = crisp((p1.x + p2.x) / 2);
          const y1 = crisp(p1.y);
          const y2 = crisp(p2.y);
          const cap = Math.min(4, Math.max(2, bandW / 2));
          ctx.strokeStyle = theme.selection;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x, y1);
          ctx.lineTo(x, y2);
          ctx.moveTo(x - cap, y1);
          ctx.lineTo(x + cap, y1);
          ctx.moveTo(x - cap, y2);
          ctx.lineTo(x + cap, y2);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }

  // Draw crisp 1px local solid alignment lines (no anchor markers).
  if (guides.lines.length > 0) {
    ctx.save();
    ctx.strokeStyle = theme.selection;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (const line of guides.lines) {
      if (line.axis === "vertical") {
        const p1 = worldToScreen(camera, { x: line.pos, y: line.start });
        const p2 = worldToScreen(camera, { x: line.pos, y: line.end });
        const x = crisp(p1.x);
        ctx.moveTo(x, Math.round(p1.y));
        ctx.lineTo(x, Math.round(p2.y));
      } else {
        const p1 = worldToScreen(camera, { x: line.start, y: line.pos });
        const p2 = worldToScreen(camera, { x: line.end, y: line.pos });
        const y = crisp(p1.y);
        ctx.moveTo(Math.round(p1.x), y);
        ctx.lineTo(Math.round(p2.x), y);
      }
    }
    ctx.stroke();
    ctx.restore();
  }
}

function freePointerSide(from: Point, pointer: Point, fallback: LinkSide): LinkSide {
  const dx = pointer.x - from.x;
  const dy = pointer.y - from.y;
  if (Math.hypot(dx, dy) < 12) return fallback;
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "left" : "right";
  return dy >= 0 ? "top" : "bottom";
}

function drawSnappedSideHighlight(
  ctx: CanvasRenderingContext2D,
  sRect: Rect,
  side: LinkSide,
  radius: number,
  color: string,
): void {
  const pad = Math.min(radius, sRect.width / 3, sRect.height / 3);
  ctx.save();
  ctx.beginPath();
  switch (side) {
    case "top":
      ctx.moveTo(sRect.x + pad, sRect.y);
      ctx.lineTo(sRect.x + sRect.width - pad, sRect.y);
      break;
    case "right":
      ctx.moveTo(sRect.x + sRect.width, sRect.y + pad);
      ctx.lineTo(sRect.x + sRect.width, sRect.y + sRect.height - pad);
      break;
    case "bottom":
      ctx.moveTo(sRect.x + pad, sRect.y + sRect.height);
      ctx.lineTo(sRect.x + sRect.width - pad, sRect.y + sRect.height);
      break;
    case "left":
      ctx.moveTo(sRect.x, sRect.y + pad);
      ctx.lineTo(sRect.x, sRect.y + sRect.height - pad);
      break;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.restore();
}

function drawPreviewArrowhead(
  ctx: CanvasRenderingContext2D,
  tip: Point,
  rotation: number,
  zoom: number,
  color: string,
): void {
  ctx.save();
  ctx.translate(tip.x, tip.y);
  const arrowScale = Math.max(0.65, Math.min(1.5, zoom));
  ctx.scale(arrowScale, arrowScale);
  drawArrowhead(ctx, 0, 0, rotation, color);
  ctx.restore();
}

function drawAnchorDot(
  ctx: CanvasRenderingContext2D,
  pt: Point,
  radius: number,
  fill: string,
  stroke: string,
  lineWidth = 2,
  shape: "circle" | "square" = "circle",
): void {
  ctx.save();
  if (shape === "square") {
    traceRoundedRect(ctx, pt.x - radius, pt.y - radius, radius * 2, radius * 2, 2);
  } else {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
  }
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = stroke;
  ctx.stroke();
  ctx.restore();
}

function drawTargetHalo(ctx: CanvasRenderingContext2D, pt: Point, color: string): void {
  ctx.save();
  ctx.globalAlpha = 0.22;
  ctx.beginPath();
  ctx.arc(pt.x, pt.y, 11, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function tangentAngle(from: Point, to: Point, fallback: number): number {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.hypot(dx, dy) < 1) return fallback;
  return Math.atan2(dy, dx);
}

/**
 * Layer 2 transparent overlay Canvas renderer.
 * Draws selection/active card borders, group titles, hovered link dots,
 * live drag-link Bezier previews, and marquee boxes at 60/120fps without
 * ever repainting Layer 1 cards.
 */
export class OverlayRenderer {
  render(
    ctx: CanvasRenderingContext2D,
    store: BoardSceneStore,
    camera: BoardCameraState,
    viewport: Size,
    dpr: number,
    theme: BoardThemeTokens,
    tileProvider?: CardTileProvider,
    coverProvider?: CardCoverProvider,
  ): void {
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, viewport.width, viewport.height);

    const chrome = store.getChromeSnapshot();
    const overlay = store.getOverlay();

    // 1. Selected / active card 1px border recolor (no painted corner squares — resize is cursor-only).
    // Layer 3 live-opaque cards recolor their own 1px `.border` via `[data-card-state="active"|"selected"]`.
    const outlinedIds = new Set<string>(chrome.selectedCardIds);
    if (chrome.activeCardId) outlinedIds.add(chrome.activeCardId);
    if (outlinedIds.size > 0) {
      for (const cardId of outlinedIds) {
        if (store.isLiveOpaque(cardId) || store.isDragHidden(cardId)) continue;
        const card = store.getCard(cardId);
        if (!card) continue;
        const rect = worldRectToScreen(camera, card);
        const w = Math.max(0, rect.width);
        const h = Math.max(0, rect.height);
        const radius = Math.min(12 * camera.zoom, w / 2, h / 2);
        const isActive = chrome.activeCardId === cardId;

        ctx.save();
        traceRoundedRect(ctx, rect.x, rect.y, w, h, radius);
        ctx.strokeStyle = isActive ? theme.activeBorder : theme.selection;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Group titles sit above cold Layer 1 cards, live Layer 3 cards, and the
    // selection outlines just painted, and below selected edges, link dots,
    // drag previews, clone ghosts, the marquee, and Layer 4 chrome.
    const visibleGroups = sortGroupsBackToFront(store.queryVisibleGroups(camera, viewport, 80));
    if (visibleGroups.length > 0) {
      const editingGroupId = store.getEditingGroupId();
      ctx.save();
      ctx.translate(camera.x, camera.y);
      ctx.scale(camera.zoom, camera.zoom);
      for (const group of visibleGroups) {
        if (editingGroupId === group.id) continue;
        drawGroupLabel(
          ctx,
          group,
          camera.zoom,
          chrome.selectedGroupIds.has(group.id),
          theme,
        );
      }
      ctx.restore();
    }

    // Selected edges are omitted from Layer 1 so they sit above cold cards and live DOM cards.
    if (chrome.selectedEdgeIds.size > 0) {
      ctx.save();
      ctx.translate(camera.x, camera.y);
      ctx.scale(camera.zoom, camera.zoom);
      const reconnectingId = overlay.linkPreview?.reconnectEdgeId;
      for (const edgeId of chrome.selectedEdgeIds) {
        if (edgeId === reconnectingId) continue;
        const edge = store.getEdge(edgeId);
        if (!edge) continue;
        drawEdge(ctx, edge, store, camera.zoom, true, theme);
      }
      ctx.restore();
    }

    // 2. Selected edge endpoint affordances (signals reconnectable handles).
    const hoveredLink = store.getHoveredLink();
    let hoveredMatchesSelectedEnd = false;
    if (chrome.selectedEdgeIds.size > 0 && !overlay.linkPreview) {
      for (const edgeId of chrome.selectedEdgeIds) {
        const edge = store.getEdge(edgeId);
        if (!edge) continue;
        const geom = store.getEdgeGeometry(edge);
        if (!geom) continue;
        const color = edgeStroke(edge, theme, true);
        const ends: Array<{ pt: Point; hovered: boolean }> = [
          {
            pt: worldToScreen(camera, { x: geom.sx, y: geom.sy }),
            hovered: Boolean(
              hoveredLink
              && hoveredLink.nodeId === edge.source
              && hoveredLink.side === edge.sourceSide,
            ),
          },
          {
            pt: worldToScreen(camera, { x: geom.tx, y: geom.ty }),
            hovered: Boolean(
              hoveredLink
              && hoveredLink.nodeId === edge.target
              && hoveredLink.side === edge.targetSide,
            ),
          },
        ];
        for (const end of ends) {
          if (end.hovered) {
            hoveredMatchesSelectedEnd = true;
            drawTargetHalo(ctx, end.pt, color);
            drawAnchorDot(ctx, end.pt, 6, theme.handleFill, color, 2, "square");
          } else {
            drawAnchorDot(ctx, end.pt, 5, theme.handleFill, color, 1.5, "square");
          }
        }
      }
    }

    // 3. Hovered link anchor dot (read live from store so moving across card edges updates immediately).
    if (hoveredLink && !overlay.gesturing && !hoveredMatchesSelectedEnd) {
      const anchorWorld = store.getLinkAnchorWorld({
        nodeId: hoveredLink.nodeId,
        side: hoveredLink.side,
      });
      if (anchorWorld) {
        const pt = worldToScreen(camera, anchorWorld);
        drawAnchorDot(ctx, pt, LINK_DOT_RADIUS, theme.selection, theme.handleFill, 2);
      }
    }

    // 4. Active drag-link / reconnect Bezier preview + snapped target highlight.
    if (overlay.linkPreview) {
      const preview = overlay.linkPreview;
      const reconnectEdge = preview.reconnectEdgeId
        ? store.getEdge(preview.reconnectEdgeId)
        : undefined;
      const isReconnect = Boolean(preview.reconnectEdgeId);
      const movingEnd = preview.movingEnd ?? "target";
      const color = reconnectEdge ? edgeStroke(reconnectEdge, theme, true) : theme.selection;
      const arrow = reconnectEdge?.arrow ?? "target";

      const movingWorld = preview.target ? preview.target.point : preview.pointerWorld;
      const movingSide = preview.target
        ? preview.target.side
        : freePointerSide(preview.fromPoint, preview.pointerWorld, oppositeLinkSide(preview.from.side));

      // Compute Bezier in the edge's true source -> target orientation so reconnecting
      // the source end keeps its exact geometry and arrowhead direction.
      const geom = movingEnd === "source"
        ? computeBezierEdge(movingWorld, movingSide, preview.fromPoint, preview.from.side)
        : computeBezierEdge(preview.fromPoint, preview.from.side, movingWorld, movingSide);

      // Highlight snapped target card/group and the specific snapped side edge.
      if (preview.target) {
        const targetRect = preview.target.isGroup
          ? store.getGroup(preview.target.nodeId)
          : store.getCard(preview.target.nodeId);
        if (targetRect) {
          const sRect = worldRectToScreen(camera, targetRect);
          const rad = Math.min(12 * camera.zoom, sRect.width / 2, sRect.height / 2);
          ctx.save();
          ctx.globalAlpha = 0.55;
          traceRoundedRect(ctx, sRect.x - 1, sRect.y - 1, sRect.width + 2, sRect.height + 2, rad + 1);
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([5, 4]);
          ctx.stroke();
          ctx.restore();
          drawSnappedSideHighlight(ctx, sRect, preview.target.side, rad, color);
        }
      }

      // Draw live Bezier curve in world-projected screen space.
      const p0 = worldToScreen(camera, { x: geom.sx, y: geom.sy });
      const c1 = worldToScreen(camera, { x: geom.c1x, y: geom.c1y });
      const c2 = worldToScreen(camera, { x: geom.c2x, y: geom.c2y });
      const p3 = worldToScreen(camera, { x: geom.tx, y: geom.ty });
      const movingPt = movingEnd === "source" ? p0 : p3;
      const fixedPt = movingEnd === "source" ? p3 : p0;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, p3.x, p3.y);
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, 2.5 * Math.min(1, camera.zoom));
      ctx.lineCap = "round";
      ctx.stroke();

      // Draw arrowheads matching the edge's true arrow setting (never flipping onto the wrong end).
      if (arrow === "target" || arrow === "both") {
        const targetIsFree = movingEnd === "target" && !preview.target;
        const rot = targetIsFree
          ? tangentAngle(c2, p3, tangentAngle(p0, p3, arrowRotationForSide(geom.targetSide)))
          : arrowRotationForSide(geom.targetSide);
        drawPreviewArrowhead(ctx, p3, rot, camera.zoom, color);
      }
      if (arrow === "source" || arrow === "both") {
        const sourceIsFree = movingEnd === "source" && !preview.target;
        const rot = sourceIsFree
          ? tangentAngle(c1, p0, tangentAngle(p3, p0, arrowRotationForSide(geom.sourceSide)))
          : arrowRotationForSide(geom.sourceSide);
        drawPreviewArrowhead(ctx, p0, rot, camera.zoom, color);
      }

      // Keep the edge's label pill moving smoothly with the curve during reconnect.
      if (reconnectEdge?.label && camera.zoom >= EDGE_NOTE_MIN_ZOOM) {
        const mid = worldToScreen(camera, { x: geom.labelX, y: geom.labelY });
        ctx.save();
        ctx.translate(mid.x, mid.y);
        ctx.scale(camera.zoom, camera.zoom);
        drawEdgeNotePill(ctx, reconnectEdge.label, { x: 0, y: 0 }, camera.zoom, true, theme, color);
        ctx.restore();
      }

      // Anchor dots:
      // - New link: show start dot on fixed source.
      // - Reconnect: leave fixed end clean (so its arrowhead stays unobstructed); show grab handle at moving end.
      if (!isReconnect) {
        drawAnchorDot(ctx, fixedPt, LINK_DOT_RADIUS, color, theme.handleFill, 2);
      }
      if (preview.target) {
        drawTargetHalo(ctx, movingPt, color);
        drawAnchorDot(ctx, movingPt, LINK_DOT_RADIUS, color, theme.handleFill, 2);
      } else if (isReconnect) {
        drawAnchorDot(ctx, movingPt, 4.5, theme.handleFill, color, 2);
      }
      ctx.restore();
    }

    // 5. Same-board embed drop-target highlight around target card.
    if (overlay.embedTargetCardId) {
      const targetCard = store.getCard(overlay.embedTargetCardId);
      if (targetCard) {
        const scale = store.dropScale(targetCard.id);
        const sRect = worldRectToScreen(camera, {
          x: targetCard.x + targetCard.width * (1 - scale) / 2,
          y: targetCard.y + targetCard.height * (1 - scale) / 2,
          width: targetCard.width * scale,
          height: targetCard.height * scale,
        });
        const rad = Math.min(12 * camera.zoom, sRect.width / 2, sRect.height / 2);
        ctx.save();
        traceRoundedRect(ctx, sRect.x, sRect.y, sRect.width, sRect.height, rad);
        ctx.fillStyle = theme.selectionFill;
        ctx.fill();
        ctx.strokeStyle = theme.selection;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 6. Alt-drag live clone ghost card(s) following pointer above Layer 1 & Layer 3.
    if (overlay.cloneGhosts && overlay.cloneGhosts.length > 0) {
      ctx.save();
      ctx.translate(camera.x, camera.y);
      ctx.scale(camera.zoom, camera.zoom);
      for (const ghost of overlay.cloneGhosts) {
        const sourceCard = store.getCard(ghost.sourceId) ?? ghost.card;
        const tile = tileProvider?.(sourceCard, camera.zoom, theme.scheme) ?? null;
        const coverBitmap = !tile && sourceCard.kind === "book" ? (coverProvider?.(sourceCard) ?? null) : null;
        drawCard(ctx, ghost.card, camera.zoom, theme, tile, { coverBitmap });
      }
      ctx.restore();

      for (const ghost of overlay.cloneGhosts) {
        const rect = worldRectToScreen(camera, ghost.card);
        const w = Math.max(0, rect.width);
        const h = Math.max(0, rect.height);
        const radius = Math.min(12 * camera.zoom, w / 2, h / 2);
        ctx.save();
        traceRoundedRect(ctx, rect.x, rect.y, w, h, radius);
        ctx.strokeStyle = theme.selection;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 6.5. Smart alignment lines & translucent blue equal-spacing bands.
    if (overlay.alignmentGuides) {
      drawAlignmentGuides(ctx, overlay.alignmentGuides, camera, theme);
    }

    // 7. Marquee selection box (screen-space).
    if (overlay.marqueeScreen) {
      const m = overlay.marqueeScreen;
      ctx.save();
      ctx.fillStyle = theme.selectionFill;
      ctx.strokeStyle = theme.selection;
      ctx.lineWidth = 1;
      ctx.fillRect(m.x + 0.5, m.y + 0.5, m.width, m.height);
      ctx.strokeRect(m.x + 0.5, m.y + 0.5, m.width, m.height);
      ctx.restore();
    }

    ctx.restore();
  }
}
