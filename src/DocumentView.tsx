"use client";

import { memo, type CSSProperties, type ReactElement } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { CARD_COLOR_PALETTE, normalizeCardColor } from "./engine/card-colors.js";
import type { CardFrameProps, DocumentProps } from "./types.js";

function imageUrl(src: string, resolve: DocumentProps["resolveImage"]) {
  const value = resolve ? resolve(src) : src;
  if (!value) return undefined;
  if (/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(value)) return value;
  try {
    const url = new URL(value, "https://localhost/");
    if (["http:", "https:", "blob:"].includes(url.protocol)) return value;
  } catch { /* Invalid or unavailable attachment. */ }
  return undefined;
}

// Convert Quipu inline highlights after Markdown tokenization, so code spans
// remain literal. No arbitrary HTML from the source document is interpreted.
interface TextTree {
  type: string;
  value?: string;
  children?: TextTree[];
  data?: { hName: string };
}

function highlights() {
  function visit(node: TextTree) {
    if (!node.children) return;
    node.children = node.children.flatMap((child): TextTree[] => {
      if (child.type !== "text" || !child.value?.includes("==")) {
        visit(child);
        return [child];
      }
      return child.value.split(/==([^=\n]+)==/g).map((value, i) => {
        const text = { type: "text", value };
        return i % 2 ? { type: "mark", data: { hName: "mark" }, children: [text] } : text;
      });
    });
  }
  return visit;
}

const headings: Components = {};
for (const level of [1, 2, 3, 4, 5, 6] as const) {
  const Tag = `h${level}` as const;
  headings[Tag] = ({ children }) =>
    <Tag data-content-type="heading" data-level={level}>{children}</Tag>;
}

export const DocumentView = memo(function DocumentView({
  content, resolveImage, onOpenReference, theme = "light",
}: DocumentProps): ReactElement {
  return <div className="q-ui q-document" data-theme={theme}>
    <div className="bn-editor highlight-preview">
      <Markdown skipHtml remarkPlugins={[remarkGfm, highlights]} components={{
        ...headings,
        img({ src, alt }) {
          const url = imageUrl(typeof src === "string" ? src : "", resolveImage);
          return url ? <img loading="lazy" src={url} alt={alt ?? ""} /> : <span>{alt || "Image unavailable"}</span>;
        },
        a({ href, children }) {
          if (href?.startsWith("#")) {
            const id = href.slice(1);
            return onOpenReference
              ? <button className="quipu-reference-chip" type="button" onClick={() => onOpenReference(id)}>{children}</button>
              : <span className="quipu-reference-chip">{children}</span>;
          }
          return href ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>;
        },
      }}>{content}</Markdown>
    </div>
  </div>;
});

export const CardFrame = memo(function CardFrame({
  card, theme = "light", resolveImage, onOpenReference, children,
}: CardFrameProps): ReactElement {
  const color = normalizeCardColor(card.color);
  const palette = CARD_COLOR_PALETTE[color].surface[theme];
  const src = card.image && imageUrl(card.image, resolveImage);
  const style = {
    "--q-bg": card.kind === "text" && color === "default" ? "transparent" : palette.bg,
    "--q-fg": palette.fg, "--q-muted": palette.muted, "--q-link": palette.link,
    "--q-border": palette.border,
  } as CSSProperties;
  return <article className="q-ui q-frame" data-kind={card.kind} data-color={color} data-theme={theme} style={style}>
    {children ?? (card.kind === "image"
      ? src ? <img src={src} alt={card.alt ?? card.title ?? ""} draggable={false} />
        : <span>{card.alt || "Image unavailable"}</span>
      : <>
        {card.title && (card.kind === "highlight"
          ? <div className="q-source">{card.title}</div>
          : <h1 className="note-preview-title">{card.title}</h1>)}
        {card.quote && <blockquote className="quipu-highlight-quote">{card.quote}</blockquote>}
        {card.content && <DocumentView content={card.content} theme={theme}
          resolveImage={resolveImage} onOpenReference={onOpenReference} />}
      </>)}
  </article>;
});
