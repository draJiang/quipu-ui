"use client";

import { memo, type CSSProperties, type ReactElement } from "react";
import { QuipuDocumentPreview } from "./editor/QuipuDocumentPreview.js";
import { QuipuNoteTitle } from "./editor/QuipuNoteTitle.js";
import { safePreviewImageUrl } from "./editor/document-preview.js";
import { CARD_COLOR_PALETTE, normalizeCardColor } from "./engine/card-colors.js";
import type { CardFrameProps, DocumentProps } from "./types.js";

export const DocumentView = memo(function DocumentView({
  content,
  resolveImage,
  onOpenReference,
  collapseStore,
  onRendered,
  theme = "light",
}: DocumentProps): ReactElement {
  return (
    <div
      className="q-ui q-document q-card-editor-surface"
      data-board-editor="preview"
      data-theme={theme}
    >
      <QuipuDocumentPreview
        content={content}
        theme={theme}
        collapseStore={collapseStore}
        resolveImage={resolveImage}
        onOpenReference={onOpenReference}
        onRendered={onRendered}
      />
    </div>
  );
});

export const CardFrame = memo(function CardFrame({
  card,
  theme = "light",
  resolveImage,
  onOpenReference,
  collapseStore,
  onRendered,
  frameRef,
  children,
}: CardFrameProps): ReactElement {
  const color = normalizeCardColor(card.color);
  const palette = CARD_COLOR_PALETTE[color].surface[theme];
  const src = card.image && safePreviewImageUrl(card.image, resolveImage);
  const style = {
    "--q-bg": card.kind === "text" && color === "default" ? "transparent" : palette.bg,
    "--q-fg": palette.fg,
    "--q-muted": palette.muted,
    "--q-link": palette.link,
    "--q-border": palette.border,
  } as CSSProperties;
  return (
    <article
      ref={frameRef}
      className="q-ui q-frame"
      data-kind={card.kind}
      data-color={color}
      data-theme={theme}
      style={style}
    >
      {children ?? (card.kind === "image"
        ? src
          ? <img src={src} alt={card.alt ?? card.title ?? ""} draggable={false} />
          : <span>{card.alt || "Image unavailable"}</span>
        : <>
          {card.title !== undefined && (card.kind === "highlight"
            ? (card.title ? <div className="q-source">{card.title}</div> : null)
            : <QuipuNoteTitle value={card.title} variant="card" readOnly />)}
          {card.quote && <blockquote className="quipu-highlight-quote">{card.quote}</blockquote>}
          {card.content && (
            <DocumentView
              content={card.content}
              theme={theme}
              collapseStore={collapseStore}
              resolveImage={resolveImage}
              onOpenReference={onOpenReference}
              onRendered={onRendered}
            />
          )}
        </>)}
    </article>
  );
});
