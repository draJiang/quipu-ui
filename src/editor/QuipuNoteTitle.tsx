"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  type ClipboardEvent,
  type KeyboardEvent,
  type MutableRefObject,
  type ReactElement,
} from "react";
import { normalizeSubmittedNoteTitle } from "./note-title.js";

function isCaretOnLastVisualLine(el: HTMLTextAreaElement): boolean {
  const len = el.value.length;
  const pos = el.selectionEnd ?? len;
  if (len === 0 || pos >= len) return true;

  const style = window.getComputedStyle(el);
  const lineHeight = parseFloat(style.lineHeight) || (parseFloat(style.fontSize) || 32) * 1.2;

  const mirror = document.createElement("div");
  mirror.style.position = "fixed";
  mirror.style.top = "0";
  mirror.style.left = "-9999px";
  mirror.style.visibility = "hidden";
  mirror.style.pointerEvents = "none";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.overflowWrap = style.overflowWrap || "break-word";
  mirror.style.wordBreak = style.wordBreak;
  mirror.style.boxSizing = style.boxSizing;
  mirror.style.width = `${el.clientWidth}px`;
  mirror.style.paddingTop = style.paddingTop;
  mirror.style.paddingRight = style.paddingRight;
  mirror.style.paddingBottom = style.paddingBottom;
  mirror.style.paddingLeft = style.paddingLeft;
  mirror.style.fontFamily = style.fontFamily;
  mirror.style.fontSize = style.fontSize;
  mirror.style.fontWeight = style.fontWeight;
  mirror.style.fontStyle = style.fontStyle;
  mirror.style.letterSpacing = style.letterSpacing;
  mirror.style.lineHeight = style.lineHeight;

  const textNode = document.createTextNode(el.value);
  mirror.appendChild(textNode);
  document.body.appendChild(mirror);
  try {
    const range = document.createRange();
    range.setStart(textNode, pos);
    range.setEnd(textNode, pos + 1);
    const caretRect = range.getClientRects()[0] ?? range.getBoundingClientRect();

    range.setStart(textNode, len - 1);
    range.setEnd(textNode, len);
    const lastRect = range.getClientRects()[0] ?? range.getBoundingClientRect();

    return caretRect.top >= lastRect.top - lineHeight * 0.5;
  } finally {
    mirror.remove();
  }
}

export interface QuipuNoteTitleProps {
  value: string;
  variant?: "page" | "card";
  readOnly?: boolean;
  autoSelect?: boolean;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  wrapperClassName?: string;
  headingClassName?: string;
  inputClassName?: string;
  inputRef?: MutableRefObject<HTMLTextAreaElement | null>;
  normalizeTitle?: (raw: string) => string;
  onChange?: (nextTitle: string) => void;
  onCommit?: (normalizedTitle: string) => void;
  onCommitShortcut?: (normalizedTitle: string) => void;
  onFocusBody?: () => void;
  onEscape?: (normalizedTitle: string) => void;
  onCompositionChange?: (composing: boolean) => void;
}

/**
 * Shared H1 note title bar that renders pixel-identically between read-only
 * preview (`<h1>`) and active editing (`<textarea>`).
 */
export function QuipuNoteTitle({
  value,
  variant = "card",
  readOnly = false,
  autoSelect = false,
  disabled = false,
  placeholder = "Untitled",
  ariaLabel = "Note title",
  wrapperClassName,
  headingClassName,
  inputClassName,
  inputRef,
  normalizeTitle = normalizeSubmittedNoteTitle,
  onChange,
  onCommit,
  onCommitShortcut,
  onFocusBody,
  onEscape,
  onCompositionChange,
}: QuipuNoteTitleProps): ReactElement {
  const internalRef = useRef<HTMLTextAreaElement | null>(null);
  const textareaRef = inputRef ?? internalRef;
  const composingRef = useRef(false);
  const autoSelectedRef = useRef(false);
  const onCompositionChangeRef = useRef(onCompositionChange);
  onCompositionChangeRef.current = onCompositionChange;

  const resize = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  };

  useLayoutEffect(() => {
    resize();
  }, [value, variant, readOnly]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let lastWidth = el.getBoundingClientRect().width;
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width ?? el.getBoundingClientRect().width;
      if (Math.abs(width - lastWidth) <= 0.5) return;
      lastWidth = width;
      resize();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [variant, readOnly]);

  useEffect(() => {
    if (!autoSelect || readOnly || disabled || autoSelectedRef.current) return;
    const el = textareaRef.current;
    if (!el) return;
    autoSelectedRef.current = true;
    el.focus({ preventScroll: true });
    el.select();
  }, [autoSelect, readOnly, disabled]);

  useEffect(() => {
    return () => {
      if (composingRef.current) {
        composingRef.current = false;
        onCompositionChangeRef.current?.(false);
      }
    };
  }, []);

  const resolvedWrapperClass = wrapperClassName ?? "q-note-title-bar";
  const resolvedHeadingClass = headingClassName
    ? `note-title-heading note-preview-title ${headingClassName}`
    : "note-title-heading note-preview-title q-note-title-heading";

  if (readOnly) {
    const trimmed = value.trim();
    const isEmpty = trimmed.length === 0;
    return (
      <div className={resolvedWrapperClass} data-note-title-bar={variant}>
        <h1 className={resolvedHeadingClass} data-empty={isEmpty ? "true" : undefined}>
          {isEmpty ? placeholder : trimmed}
        </h1>
      </div>
    );
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const native = event.nativeEvent;
    if (composingRef.current || native.isComposing || native.keyCode === 229) {
      event.stopPropagation();
      return;
    }
    if (event.key === "Escape") {
      if (onEscape) {
        event.preventDefault();
        event.stopPropagation();
        const normalized = normalizeTitle(event.currentTarget.value);
        if (normalized !== value) onChange?.(normalized);
        onEscape(normalized);
      }
      return;
    }
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey) {
      if (onCommitShortcut) {
        event.preventDefault();
        event.stopPropagation();
        const normalized = normalizeTitle(event.currentTarget.value);
        if (normalized !== value) onChange?.(normalized);
        onCommitShortcut(normalized);
      }
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      const normalized = normalizeTitle(event.currentTarget.value);
      if (normalized !== value) onChange?.(normalized);
      onCommit?.(normalized);
      onFocusBody?.();
      return;
    }
    if (event.key === "ArrowDown" && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const el = event.currentTarget;
      if (isCaretOnLastVisualLine(el)) {
        event.preventDefault();
        event.stopPropagation();
        onFocusBody?.();
      }
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const raw = event.clipboardData.getData("text/plain");
    if (!/[\r\n]/.test(raw)) return;
    event.preventDefault();
    const cleaned = raw.replace(/[\r\n\t]+/g, " ");
    const el = event.currentTarget;
    const start = el.selectionStart ?? el.value.length;
    const end = el.selectionEnd ?? el.value.length;
    const next = `${el.value.slice(0, start)}${cleaned}${el.value.slice(end)}`;
    onChange?.(next);
    requestAnimationFrame(() => {
      const pos = start + cleaned.length;
      el.setSelectionRange(pos, pos);
      resize();
    });
  };

  const resolvedInputClass = inputClassName
    ? `${resolvedHeadingClass} ${inputClassName}`
    : `${resolvedHeadingClass} q-note-title-input nodrag nopan`;

  return (
    <div className={resolvedWrapperClass} data-note-title-bar={variant}>
      <textarea
        ref={textareaRef}
        rows={1}
        aria-label={ariaLabel}
        placeholder={placeholder}
        disabled={disabled}
        value={value}
        spellCheck={false}
        className={resolvedInputClass}
        onPointerDown={event => event.stopPropagation()}
        onMouseDown={event => event.stopPropagation()}
        onDoubleClick={event => event.stopPropagation()}
        onCompositionStart={() => {
          composingRef.current = true;
          onCompositionChange?.(true);
        }}
        onCompositionEnd={event => {
          composingRef.current = false;
          onCompositionChange?.(false);
          const cleaned = event.currentTarget.value.replace(/[\r\n]+/g, " ");
          if (cleaned !== value) onChange?.(cleaned);
        }}
        onChange={event => {
          const next = event.target.value.replace(/[\r\n]+/g, " ");
          onChange?.(next);
          resize();
        }}
        onPaste={handlePaste}
        onDragOver={event => {
          if (event.dataTransfer.types.includes("blocknote/html")) event.preventDefault();
        }}
        onDrop={event => {
          if (event.dataTransfer.types.includes("blocknote/html")) event.preventDefault();
        }}
        onKeyDown={handleKeyDown}
        onBlur={event => {
          if (composingRef.current) {
            composingRef.current = false;
            onCompositionChange?.(false);
          }
          const normalized = normalizeTitle(event.currentTarget.value);
          if (normalized !== value) onChange?.(normalized);
          onCommit?.(normalized);
        }}
      />
    </div>
  );
}
