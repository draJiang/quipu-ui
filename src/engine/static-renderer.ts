import type { ColorScheme } from "./types.js";
import { sortGroupsBackToFront } from "./board-group-geometry.js";
import { CARD_COLOR_PALETTE, normalizeCardColor } from "./card-colors.js";
import { arrowRotationForSide } from "./bezier.js";
import { visibleWorldRect } from "./camera.js";
import {
  EDGE_NOTE_FONT_PX,
  EDGE_NOTE_FONT_SANS,
  EDGE_NOTE_PAD_Y,
  GROUP_LABEL_BASELINE_OFFSET_WORLD,
  GROUP_LABEL_FONT_SANS,
  GROUP_LABEL_LEFT_OFFSET_WORLD,
  GROUP_LABEL_PX,
  BoardSceneStore,
  edgeNotePillRect,
  groupLabelScale,
  layoutEdgeNotePill,
} from "./scene-store.js";
import { rectsIntersect } from "./spatial-grid.js";
import type {
  BoardCameraState,
  BoardCardItem,
  BoardEdgeItem,
  BoardGroupItem,
  BoardThemeTokens,
  CardTileBitmap,
  Point,
  Size,
} from "./types.js";

export type CardTileProvider = (
  card: BoardCardItem,
  zoom: number,
  scheme: ColorScheme,
) => CardTileBitmap | null;

export type CardCoverProvider = (card: BoardCardItem) => ImageBitmap | null;

export interface StaticRenderStats {
  visibleGroups: number;
  visibleEdges: number;
  visibleCards: number;
  drawnBitmaps: number;
  drawnFallbacks: number;
  skippedLiveOpaque: number;
}

const CARD_RADIUS = 12;
const GROUP_RADIUS = 12;
const FONT_SANS = GROUP_LABEL_FONT_SANS;
const FONT_SERIF = 'Georgia, "Iowan Old Style", "Times New Roman", serif';

export function syncCanvasResolution(
  canvas: HTMLCanvasElement,
  viewport: Size,
  dpr: number,
): boolean {
  const targetW = Math.max(1, Math.round(viewport.width * dpr));
  const targetH = Math.max(1, Math.round(viewport.height * dpr));
  if (canvas.width === targetW && canvas.height === targetH) return false;
  canvas.width = targetW;
  canvas.height = targetH;
  canvas.style.width = `${viewport.width}px`;
  canvas.style.height = `${viewport.height}px`;
  return true;
}

export function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rotation: number,
  color: string,
  inset = 0,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  if (inset) ctx.translate(-inset, 0);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-14, -6.5);
  ctx.lineTo(-14, 6.5);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function drawGroup(
  ctx: CanvasRenderingContext2D,
  group: BoardGroupItem,
  zoom: number,
  selected: boolean,
  theme: BoardThemeTokens,
): void {
  const tinted = group.color && group.color !== "default"
    ? CARD_COLOR_PALETTE[normalizeCardColor(group.color)].surface[theme.scheme]
    : null;

  const fill = tinted
    ? hexToRgba(tinted.bg, theme.scheme === "dark" ? 0.52 : 0.72)
    : theme.groupDefaultBg;
  const stroke = selected
    ? theme.selection
    : tinted
      ? tinted.border
      : theme.groupDefaultBorder;

  ctx.save();
  traceRoundedRect(ctx, group.x, group.y, group.width, group.height, GROUP_RADIUS);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = (selected ? 2 : 1.25) / Math.min(1, zoom);
  ctx.strokeStyle = stroke;
  ctx.stroke();
  ctx.restore();
}

/** Group title in world space. Stays at least 12px on screen when the board is zoomed out. */
export function drawGroupLabel(
  ctx: CanvasRenderingContext2D,
  group: BoardGroupItem,
  zoom: number,
  selected: boolean,
  theme: BoardThemeTokens,
): void {
  if (!group.name) return;
  const scale = groupLabelScale(zoom);
  const fontPx = GROUP_LABEL_PX * scale;
  ctx.save();
  ctx.font = `500 ${fontPx}px ${FONT_SANS}`;
  ctx.fillStyle = selected ? theme.selection : theme.groupLabelText;
  ctx.textBaseline = "bottom";
  ctx.textAlign = "left";
  const maxWidth = Math.max(40, group.width);
  ctx.fillText(
    group.name,
    group.x + GROUP_LABEL_LEFT_OFFSET_WORLD,
    group.y - GROUP_LABEL_BASELINE_OFFSET_WORLD * scale,
    maxWidth,
  );
  ctx.restore();
}

export function edgeStroke(edge: BoardEdgeItem, theme: BoardThemeTokens, selected: boolean): string {
  const color = normalizeCardColor(edge.color);
  if (color !== "default") return CARD_COLOR_PALETTE[color].swatch[theme.scheme].border;
  return selected ? theme.selection : theme.edgeStroke;
}

export function drawEdge(
  ctx: CanvasRenderingContext2D,
  edge: BoardEdgeItem,
  store: BoardSceneStore,
  zoom: number,
  selected: boolean,
  theme: BoardThemeTokens,
): void {
  const geom = store.getEdgeGeometry(edge);
  if (!geom) return;

  const color = edgeStroke(edge, theme, selected);
  const baseWidth = selected ? 2.5 : 1.75;
  const lineWidth = Math.max(baseWidth, 1.15 / zoom);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(geom.sx, geom.sy);
  ctx.bezierCurveTo(geom.c1x, geom.c1y, geom.c2x, geom.c2y, geom.tx, geom.ty);
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "round";
  ctx.stroke();

  // Leave the arrow tip clear of the fixed-size reconnect handle.
  const inset = selected ? 7 / zoom : 0;
  if (edge.arrow === "target" || edge.arrow === "both") {
    drawArrowhead(ctx, geom.tx, geom.ty, arrowRotationForSide(edge.targetSide), color, inset);
  }
  if (edge.arrow === "source" || edge.arrow === "both") {
    drawArrowhead(ctx, geom.sx, geom.sy, arrowRotationForSide(edge.sourceSide), color, inset);
  }

  if (edge.label && store.getEditingEdgeId() !== edge.id) {
    drawEdgeNotePill(ctx, edge.label, { x: geom.labelX, y: geom.labelY }, zoom, selected, theme, color);
  }
  ctx.restore();
}

/** Rounded connection label. Lines are centered and never passed to `fillText` with `maxWidth`, which would squash glyphs. */
export function drawEdgeNotePill(
  ctx: CanvasRenderingContext2D,
  label: string,
  center: Point,
  zoom: number,
  selected: boolean,
  theme: BoardThemeTokens,
  selectionColor = theme.selection,
): void {
  const layout = layoutEdgeNotePill(label, center, zoom);
  if (!layout) return;
  const { rect, lines, lineHeight } = layout;
  ctx.save();
  ctx.font = `500 ${EDGE_NOTE_FONT_PX}px ${EDGE_NOTE_FONT_SANS}`;
  traceRoundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 6);
  ctx.fillStyle = theme.edgeLabelBg;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = selected ? selectionColor : theme.edgeLabelBorder;
  ctx.stroke();
  ctx.fillStyle = theme.edgeLabelText;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const firstLineY = rect.y + EDGE_NOTE_PAD_Y + lineHeight / 2;
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i]!, center.x, firstLineY + i * lineHeight);
  }
  ctx.restore();
}

function truncateCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 0 || !text) return "";
  if (ctx.measureText(text).width <= maxWidth) return text;
  const ellipsis = "…";
  const ellipsisW = ctx.measureText(ellipsis).width;
  if (ellipsisW >= maxWidth) return "";
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (ctx.measureText(text.slice(0, mid)).width + ellipsisW <= maxWidth) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return `${text.slice(0, low)}${ellipsis}`;
}

function drawCardTitlePill(
  ctx: CanvasRenderingContext2D,
  card: BoardCardItem,
  theme: BoardThemeTokens,
  maxPillW: number,
): void {
  const title = card.title?.trim();
  if (!title) return;
  ctx.save();
  ctx.font = `500 14px ${FONT_SANS}`;
  const clampedMaxW = Math.max(40, maxPillW);
  const padX = 8;
  const textMaxW = Math.max(16, clampedMaxW - padX * 2);
  const label = truncateCanvasText(ctx, title, textMaxW);
  if (label) {
    const textW = ctx.measureText(label).width;
    const pillW = Math.min(clampedMaxW, textW + padX * 2);
    const pillH = 26;
    const px = card.x + 12;
    const py = card.y + card.height - 12 - pillH;
    const pillSurface = CARD_COLOR_PALETTE.default.surface[theme.scheme];
    traceRoundedRect(ctx, px, py, pillW, pillH, 6);
    ctx.fillStyle = hexToRgba(pillSurface.bg, 0.95);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(pillSurface.border, 0.65);
    ctx.lineWidth = 0.75;
    ctx.stroke();
    ctx.fillStyle = pillSurface.fg;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(label, px + padX, py + pillH / 2 + 0.5);
  }
  ctx.restore();
}

function drawSpaceCard(
  ctx: CanvasRenderingContext2D,
  card: BoardCardItem,
  zoom: number,
  theme: BoardThemeTokens,
): void {
  const isTinted = Boolean(card.color && card.color !== "default");
  const palette = CARD_COLOR_PALETTE[normalizeCardColor(card.color)].surface[theme.scheme];

  // Subtle muted wash matching Library's SpacePreview (`bg-muted/30`) when untinted.
  if (!isTinted) {
    ctx.fillStyle = theme.scheme === "dark" ? "rgba(255, 255, 255, 0.03)" : "rgba(0, 0, 0, 0.025)";
    ctx.fillRect(card.x, card.y, card.width, card.height);
  }

  // Dot-grid backdrop (`12px` spacing matching `SpacePreview`). Skip tiny dots when heavily zoomed out.
  if (zoom >= 0.28) {
    const step = 12;
    ctx.fillStyle = isTinted
      ? hexToRgba(palette.border, theme.scheme === "dark" ? 0.55 : 0.7)
      : theme.scheme === "dark"
        ? "rgba(255, 255, 255, 0.14)"
        : "rgba(0, 0, 0, 0.12)";
    ctx.beginPath();
    for (let gx = card.x + 6; gx < card.x + card.width; gx += step) {
      for (let gy = card.y + 6; gy < card.y + card.height; gy += step) {
        ctx.rect(gx - 0.65, gy - 0.65, 1.3, 1.3);
      }
    }
    ctx.fill();
  }

  if (card.spaceUnavailable) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `500 13px ${FONT_SANS}`;
    ctx.fillStyle = palette.fg;
    ctx.fillText("Space unavailable", card.x + card.width / 2, card.y + card.height / 2 - 9, Math.max(40, card.width - 24));
    ctx.font = `400 11.5px ${FONT_SANS}`;
    ctx.fillStyle = palette.muted;
    ctx.fillText("This Space is no longer available.", card.x + card.width / 2, card.y + card.height / 2 + 11, Math.max(40, card.width - 24));
    return;
  }

  const preview = card.spacePreview;
  if (!preview || preview.empty) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `400 12px ${FONT_SANS}`;
    ctx.fillStyle = palette.muted;
    ctx.fillText("Empty Space", card.x + card.width / 2, card.y + card.height / 2, Math.max(40, card.width - 24));
  } else {
    // 1. Edges
    if (preview.edges.length > 0) {
      ctx.save();
      ctx.strokeStyle = theme.scheme === "dark" ? "rgba(212, 212, 216, 0.35)" : "rgba(82, 82, 82, 0.38)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (const edge of preview.edges) {
        ctx.moveTo(card.x + edge.x1, card.y + edge.y1);
        ctx.lineTo(card.x + edge.x2, card.y + edge.y2);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 2. Groups
    for (const group of preview.groups) {
      const gx = card.x + group.x;
      const gy = card.y + group.y;
      const gp = group.color ? CARD_COLOR_PALETTE[normalizeCardColor(group.color)].surface[theme.scheme] : null;
      ctx.save();
      traceRoundedRect(ctx, gx, gy, group.width, group.height, 5);
      ctx.fillStyle = gp
        ? hexToRgba(gp.bg, theme.scheme === "dark" ? 0.55 : 0.72)
        : theme.scheme === "dark"
          ? "rgba(255, 255, 255, 0.03)"
          : "rgba(0, 0, 0, 0.02)";
      ctx.fill();
      if (!gp) ctx.setLineDash([3, 3]);
      ctx.strokeStyle = gp ? gp.border : theme.groupDefaultBorder;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }

    // 3. Nodes (1 level deep — nested Space nodes render as a clean dot-grid mini box)
    const defaultSurface = CARD_COLOR_PALETTE.default.surface[theme.scheme];
    for (const node of preview.nodes) {
      const nx = card.x + node.x;
      const ny = card.y + node.y;
      const np = node.color
        ? CARD_COLOR_PALETTE[normalizeCardColor(node.color)].surface[theme.scheme]
        : defaultSurface;
      ctx.save();
      traceRoundedRect(ctx, nx, ny, node.width, node.height, 4);
      if (node.type === "book") {
        ctx.fillStyle = theme.scheme === "dark" ? "rgba(255, 255, 255, 0.14)" : "rgba(0, 0, 0, 0.11)";
      } else if (node.type === "space") {
        ctx.fillStyle = node.color ? np.bg : (theme.scheme === "dark" ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.05)");
      } else {
        ctx.fillStyle = np.bg;
      }
      ctx.fill();
      ctx.strokeStyle = np.border;
      ctx.lineWidth = 1;
      ctx.stroke();

      if (node.type === "highlight") {
        ctx.fillStyle = theme.scheme === "dark" ? "#fbbf24" : "#f59e0b";
        ctx.fillRect(nx + 0.5, ny + 1, 2.2, Math.max(2, node.height - 2));
      }

      if (node.type === "space") {
        // Mini header pill bar inside nested Space thumbnail box.
        if (node.width >= 14 && node.height >= 10) {
          ctx.fillStyle = hexToRgba(np.fg, 0.25);
          traceRoundedRect(ctx, nx + 3, ny + 3, Math.max(4, (node.width - 6) * 0.5), 2.5, 1.25);
          ctx.fill();
        }
      } else if (node.type !== "book" && node.width >= 14 && node.height >= 12) {
        const px = nx + (node.type === "highlight" ? 5 : 4);
        const pw = Math.max(4, node.width - (node.type === "highlight" ? 9 : 8));
        ctx.fillStyle = hexToRgba(np.fg, 0.22);
        traceRoundedRect(ctx, px, ny + 4, pw * (node.type === "highlight" ? 0.8 : 0.52), 2.5, 1.25);
        ctx.fill();
        if (node.height >= 18) {
          ctx.fillStyle = hexToRgba(np.fg, 0.13);
          traceRoundedRect(ctx, px, ny + 9, pw * (node.type === "highlight" ? 0.6 : 0.92), 2.5, 1.25);
          ctx.fill();
        }
        if (node.type !== "highlight" && node.height >= 24) {
          ctx.fillStyle = hexToRgba(np.fg, 0.12);
          traceRoundedRect(ctx, px, ny + 14, pw * 0.76, 2.5, 1.25);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  // Bottom-left floating title pill matching `LibraryCard` and `BoardSpace`.
  drawCardTitlePill(ctx, card, theme, card.width - 24);
}

function wrapCanvasLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  if (!text || maxWidth <= 0 || maxLines <= 0) return [];
  const lines: string[] = [];
  let remaining = text.replace(/\s+/g, " ").trim();
  while (remaining && lines.length < maxLines) {
    if (ctx.measureText(remaining).width <= maxWidth) {
      lines.push(remaining);
      break;
    }
    if (lines.length === maxLines - 1) {
      lines.push(truncateCanvasText(ctx, remaining, maxWidth));
      break;
    }
    let low = 1;
    let high = remaining.length;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (ctx.measureText(remaining.slice(0, mid)).width <= maxWidth) low = mid;
      else high = mid - 1;
    }
    let split = low;
    const space = remaining.lastIndexOf(" ", low);
    if (space > low * 0.45) split = space;
    lines.push(remaining.slice(0, split).trimEnd());
    remaining = remaining.slice(split).trimStart();
  }
  return lines;
}

function drawChatCardFallback(
  ctx: CanvasRenderingContext2D,
  card: BoardCardItem,
  theme: BoardThemeTokens,
): void {
  const palette = CARD_COLOR_PALETTE[normalizeCardColor(card.color)].surface[theme.scheme];
  const mutedFill = theme.scheme === "dark" ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.055)";
  const composerFill = theme.scheme === "dark" ? "rgba(255, 255, 255, 0.055)" : "rgba(0, 0, 0, 0.038)";

  if (card.chatUnavailable) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `500 14px ${FONT_SANS}`;
    ctx.fillStyle = palette.fg;
    ctx.fillText("Chat unavailable", card.x + card.width / 2, card.y + card.height / 2 - 10, Math.max(40, card.width - 32));
    ctx.font = `400 12px ${FONT_SANS}`;
    ctx.fillStyle = palette.muted;
    ctx.fillText("This conversation is no longer available.", card.x + card.width / 2, card.y + card.height / 2 + 10, Math.max(40, card.width - 32));
    return;
  }

  // Reserve exact bottom composer geometry matching AiConversationSurface (variant="board"):
  // outer px-3 pt-1 pb-3, inner rounded-2xl min-h-14 (56px) + bottom row (42px) = ~100px box.
  const composerH = Math.min(100, Math.max(64, card.height * 0.24));
  const composerX = card.x + 12;
  const composerY = card.y + card.height - composerH - 12;
  const composerW = Math.max(40, card.width - 24);
  const messagesBottom = composerY - 10;

  const turns = card.chatPreview ?? [];
  if (turns.length === 0) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `500 15px ${FONT_SANS}`;
    ctx.fillStyle = palette.fg;
    ctx.fillText("Understand what you are reading", card.x + card.width / 2, card.y + (messagesBottom - card.y) / 2 - 8, Math.max(40, card.width - 32));
    ctx.font = `400 13px ${FONT_SANS}`;
    ctx.fillStyle = palette.muted;
    ctx.fillText("Type @ to mention media, highlight, or note.", card.x + card.width / 2, card.y + (messagesBottom - card.y) / 2 + 14, Math.max(40, card.width - 32));
  } else {
    const padX = 16;
    const innerW = Math.max(40, card.width - padX * 2);
    let cursorY = card.y + 16;
    const fontSize = 15;
    const lineH = 22;
    ctx.font = `400 ${fontSize}px ${FONT_SANS}`;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";

    for (const turn of turns) {
      if (cursorY + lineH >= messagesBottom) break;
      if (turn.role === "user") {
        const maxBubbleW = Math.max(40, innerW * 0.85);
        const lines = wrapCanvasLines(ctx, turn.text, maxBubbleW - 28, 3);
        if (!lines.length) continue;
        const measuredW = Math.max(...lines.map(l => ctx.measureText(l).width));
        const bubbleW = Math.min(maxBubbleW, measuredW + 28);
        const bubbleH = lines.length * lineH + 16;
        if (cursorY + bubbleH > messagesBottom) break;
        const bx = card.x + card.width - padX - bubbleW;
        traceRoundedRect(ctx, bx, cursorY, bubbleW, bubbleH, 16);
        ctx.fillStyle = mutedFill;
        ctx.fill();
        ctx.fillStyle = palette.fg;
        for (let i = 0; i < lines.length; i++) {
          ctx.fillText(lines[i]!, bx + 14, cursorY + 8 + i * lineH);
        }
        cursorY += bubbleH + 18;
      } else {
        const remainingLines = Math.max(1, Math.floor((messagesBottom - cursorY) / lineH));
        const lines = wrapCanvasLines(ctx, turn.text, innerW, Math.min(8, remainingLines));
        ctx.fillStyle = palette.fg;
        for (const line of lines) {
          if (cursorY + lineH > messagesBottom) break;
          ctx.fillText(line, card.x + padX, cursorY);
          cursorY += lineH;
        }
        cursorY += 18;
      }
    }
  }

  // Composer shell matching BoardChat InputGroup
  traceRoundedRect(ctx, composerX, composerY, composerW, composerH, 16);
  ctx.fillStyle = composerFill;
  ctx.fill();

  ctx.font = `400 15px ${FONT_SANS}`;
  ctx.fillStyle = palette.muted;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(
    truncateCanvasText(ctx, "Ask about your reading…", Math.max(20, composerW - 28)),
    composerX + 14,
    composerY + 12,
  );

  // Send button circle cue on bottom-right of composer
  const btnR = 13;
  ctx.beginPath();
  ctx.arc(composerX + composerW - 10 - btnR, composerY + composerH - 10 - btnR, btnR, 0, Math.PI * 2);
  ctx.fillStyle = hexToRgba(palette.fg, 0.25);
  ctx.fill();
}

function drawBookCardFallback(
  ctx: CanvasRenderingContext2D,
  card: BoardCardItem,
  theme: BoardThemeTokens,
  coverBitmap: ImageBitmap | null,
): void {
  const palette = CARD_COLOR_PALETTE[normalizeCardColor(card.color)].surface[theme.scheme];
  const centerX = card.x + card.width / 2;
  const centerY = card.y + card.height / 2;

  if (card.bookUnavailable) {
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `500 14px ${FONT_SANS}`;
    ctx.fillStyle = palette.fg;
    ctx.fillText(card.title || "Media unavailable", centerX, centerY - 10, Math.max(40, card.width - 32));
    ctx.font = `400 12px ${FONT_SANS}`;
    ctx.fillStyle = palette.muted;
    ctx.fillText("This file is no longer in the library.", centerX, centerY + 10, Math.max(40, card.width - 32));
    return;
  }

  if (coverBitmap && coverBitmap.width > 0 && coverBitmap.height > 0) {
    const padX = Math.max(16, Math.min(36, card.width * 0.08));
    const padY = Math.max(18, Math.min(36, card.height * 0.07));
    const availW = Math.max(24, card.width - padX * 2);
    const availH = Math.max(24, card.height - padY * 2);
    const scale = Math.min(availW / coverBitmap.width, availH / coverBitmap.height);
    const drawW = coverBitmap.width * scale;
    const drawH = coverBitmap.height * scale;
    const drawX = card.x + (card.width - drawW) / 2;
    const drawY = card.y + (card.height - drawH) / 2;

    ctx.save();
    ctx.globalAlpha = 0.9;
    traceRoundedRect(ctx, drawX, drawY, drawW, drawH, 6);
    ctx.clip();
    try {
      ctx.drawImage(coverBitmap, drawX, drawY, drawW, drawH);
    } catch {
      /* ignore if bitmap was closed */
    }
    ctx.restore();

    ctx.save();
    traceRoundedRect(ctx, drawX, drawY, drawW, drawH, 6);
    ctx.strokeStyle = hexToRgba(palette.border, 0.55);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
    return;
  }

  // No cover available: show clean centered book title (+ muted author) positioned
  // slightly above center so any centered loading label sits cleanly below.
  const maxTextW = Math.max(40, card.width - 48);
  ctx.font = `500 15px ${FONT_SANS}`;
  const titleLines = wrapCanvasLines(ctx, card.title || "Media", maxTextW, 3);
  const lineH = 21;
  const blockH = titleLines.length * lineH + (card.bookAuthor ? 20 : 0);
  let cursorY = Math.max(card.y + 24, centerY - 16 - blockH);

  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillStyle = palette.fg;
  for (const line of titleLines) {
    ctx.fillText(line, centerX, cursorY, maxTextW);
    cursorY += lineH;
  }
  if (card.bookAuthor) {
    ctx.font = `400 12px ${FONT_SANS}`;
    ctx.fillStyle = palette.muted;
    ctx.fillText(truncateCanvasText(ctx, card.bookAuthor, maxTextW), centerX, cursorY + 4, maxTextW);
  }
}

function drawCardFallback(
  ctx: CanvasRenderingContext2D,
  card: BoardCardItem,
  zoom: number,
  theme: BoardThemeTokens,
  coverBitmap: ImageBitmap | null = null,
): void {
  if (card.kind === "book") {
    drawBookCardFallback(ctx, card, theme, coverBitmap);
    return;
  }
  if (card.kind === "space") {
    drawSpaceCard(ctx, card, zoom, theme);
    return;
  }
  if (card.kind === "chat") {
    drawChatCardFallback(ctx, card, theme);
    return;
  }
  const palette = CARD_COLOR_PALETTE[normalizeCardColor(card.color)].surface[theme.scheme];
  const padX = 16;
  const padTop = 18;
  const innerW = Math.max(20, card.width - padX * 2);

  let cursorY = card.y + padTop;

  if (card.kind === "highlight") {
    ctx.fillStyle = theme.selection;
    traceRoundedRect(ctx, card.x + padX, cursorY, 3, Math.max(28, card.height - padTop * 2), 1.5);
    ctx.fill();
  }

  const textX = card.kind === "highlight" ? card.x + padX + 12 : card.x + padX;
  const textW = card.kind === "highlight" ? Math.max(20, innerW - 12) : innerW;

  if (card.title) {
    ctx.font = `600 15px ${FONT_SANS}`;
    ctx.fillStyle = palette.fg;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.fillText(card.title, textX, cursorY, textW);
    cursorY += 24;
  }

  const lines = card.previewLines;
  if (lines && lines.length > 0) {
    const isHighlight = card.kind === "highlight";
    ctx.font = isHighlight ? `400 13.5px ${FONT_SERIF}` : `400 13px ${FONT_SANS}`;
    ctx.fillStyle = palette.muted;
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    const lineHeight = isHighlight ? 21 : 19;
    const bottomLimit = card.y + card.height - 14;
    const maxLines = zoom < 0.24 ? Math.min(lines.length, 4) : lines.length;
    for (let i = 0; i < maxLines && cursorY + lineHeight <= bottomLimit; i++) {
      ctx.fillText(lines[i]!, textX, cursorY, textW);
      cursorY += lineHeight;
    }
  } else if (card.kind === "image") {
    const boxY = cursorY;
    const boxH = Math.max(24, card.y + card.height - boxY - 14);
    ctx.fillStyle = hexToRgba(palette.muted, 0.12);
    traceRoundedRect(ctx, textX, boxY, textW, boxH, 8);
    ctx.fill();
  }
}

export function drawCard(
  ctx: CanvasRenderingContext2D,
  card: BoardCardItem,
  zoom: number,
  theme: BoardThemeTokens,
  tile: CardTileBitmap | null,
  options?: { drawShadow?: boolean; drawOutline?: boolean; coverBitmap?: ImageBitmap | null },
): void {
  const palette = CARD_COLOR_PALETTE[normalizeCardColor(card.color)].surface[theme.scheme];
  const transparentText = card.kind === "text" && (!card.color || card.color === "default");
  const drawShadow = options?.drawShadow ?? true;
  const drawOutline = options?.drawOutline ?? true;

  // Subtle card elevation shadow + surface fill (untinted Text cards stay transparent).
  if (!transparentText) {
    ctx.save();
    traceRoundedRect(ctx, card.x, card.y, card.width, card.height, CARD_RADIUS);
    if (drawShadow) {
      ctx.shadowColor = theme.cardShadow;
      ctx.shadowBlur = Math.min(18, Math.max(4, 10 * zoom));
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = Math.min(4, Math.max(1, 2 * zoom));
    }
    ctx.fillStyle = palette.bg;
    ctx.fill();
    ctx.restore();
  }

  // Clip interior to rounded-xl card bounds.
  ctx.save();
  traceRoundedRect(ctx, card.x, card.y, card.width, card.height, CARD_RADIUS);
  ctx.clip();

  if (tile) {
    // 1:1 crop against logical baked dimensions so in-flight resizes never stretch typography.
    ctx.drawImage(tile.bitmap, card.x, card.y, tile.logicalWidth, tile.logicalHeight);
  } else {
    drawCardFallback(ctx, card, zoom, theme, options?.coverBitmap ?? null);
  }
  ctx.restore();

  // Crisp 1px card outline.
  if (drawOutline) {
    ctx.save();
    traceRoundedRect(ctx, card.x, card.y, card.width, card.height, CARD_RADIUS);
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = Math.max(1, 0.9 / Math.max(zoom, 0.25));
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * Layer 1 Canvas renderer (group frames -> edges -> cards).
 * Group titles paint on the Layer 2 overlay so they sit above cards.
 * Only repaints when static scene, camera, theme, or baked tile cache changes.
 */
export class StaticSceneRenderer {
  constructor(private readonly usesDomPreview: (kind: string) => boolean = () => false) {}

  render(
    ctx: CanvasRenderingContext2D,
    store: BoardSceneStore,
    camera: BoardCameraState,
    viewport: Size,
    dpr: number,
    theme: BoardThemeTokens,
    tileProvider?: CardTileProvider,
    coverProvider?: CardCoverProvider,
  ): StaticRenderStats {
    const stats: StaticRenderStats = {
      visibleGroups: 0,
      visibleEdges: 0,
      visibleCards: 0,
      drawnBitmaps: 0,
      drawnFallbacks: 0,
      skippedLiveOpaque: 0,
    };

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = theme.canvasBg;
    ctx.fillRect(0, 0, viewport.width, viewport.height);

    ctx.translate(camera.x, camera.y);
    ctx.scale(camera.zoom, camera.zoom);

    const chrome = store.getChromeSnapshot();
    const reconnectingId = store.getOverlay().linkPreview?.reconnectEdgeId ?? null;

    // 1. Group frames behind everything. Titles paint on Layer 2.
    const visibleGroups = sortGroupsBackToFront(store.queryVisibleGroups(camera, viewport, 80));
    stats.visibleGroups = visibleGroups.length;
    for (const group of visibleGroups) {
      drawGroup(
        ctx,
        group,
        camera.zoom,
        chrome.selectedGroupIds.has(group.id),
        theme,
      );
    }

    // 2. Edges culled by the Bezier AABB, or by a tall wrapped label that sticks into view.
    // Selected edges paint on Layer 2 so cards cannot cover them. The edge being
    // reconnected is also drawn there as a live preview.
    const visWorld = visibleWorldRect(camera, viewport, 80);
    for (const edge of store.getEdges()) {
      if (reconnectingId === edge.id || chrome.selectedEdgeIds.has(edge.id)) continue;
      const geom = store.getEdgeGeometry(edge);
      if (!geom) continue;
      const pill = edge.label
        ? edgeNotePillRect(edge.label, { x: geom.labelX, y: geom.labelY }, camera.zoom)
        : null;
      const curveVisible = rectsIntersect(geom.bounds, visWorld);
      const pillVisible = pill ? rectsIntersect(pill, visWorld) : false;
      if (!curveVisible && !pillVisible) continue;
      stats.visibleEdges += 1;
      drawEdge(
        ctx,
        edge,
        store,
        camera.zoom,
        chrome.selectedEdgeIds.has(edge.id),
        theme,
      );
    }

    // 3. Cards in ascending scene order, skipping live opaque Layer 3 cards.
    const visibleCards = store.queryVisibleCards(camera, viewport, 64);
    stats.visibleCards = visibleCards.length;
    for (const card of visibleCards) {
      if (this.usesDomPreview(card.kind) || store.isLiveOpaque(card.id) || store.isDragHidden(card.id)) {
        stats.skippedLiveOpaque += 1;
        continue;
      }
      const tile = tileProvider?.(card, camera.zoom, theme.scheme) ?? null;
      if (tile) stats.drawnBitmaps += 1;
      else stats.drawnFallbacks += 1;
      const coverBitmap = !tile && card.kind === "book" ? (coverProvider?.(card) ?? null) : null;
      const scale = store.dropScale(card.id);
      if (scale !== 1) {
        ctx.save();
        ctx.translate((card.x + card.width / 2) * (1 - scale), (card.y + card.height / 2) * (1 - scale));
        ctx.scale(scale, scale);
      }
      drawCard(ctx, card, camera.zoom, theme, tile, { coverBitmap });
      if (scale !== 1) ctx.restore();
    }

    ctx.restore();
    return stats;
  }
}
