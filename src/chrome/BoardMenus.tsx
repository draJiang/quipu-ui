"use client";

import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import {
  Copy,
  Group as GroupIcon,
  MoreHorizontal,
  Pencil,
  Trash2,
  Type,
  Ungroup,
} from "lucide-react";
import {
  forwardRef,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";
import { createPortal } from "react-dom";
import {
  CARD_COLORS,
  CARD_COLOR_PALETTE,
  type CardColor,
} from "../engine/card-colors.js";
import { GROUP_NAME_LIMIT } from "../engine/link-dot.js";
import type { ColorScheme } from "../engine/types.js";
import { ColorSwatch } from "./ColorSwatch.js";

export interface GroupRenameEditorProps {
  initialName: string;
  theme?: ColorScheme;
  onCommit: (name: string) => void;
  onCancel: () => void;
  className?: string;
}

export function GroupRenameEditor({
  initialName,
  theme = "light",
  onCommit,
  onCancel,
  className,
}: GroupRenameEditorProps): ReactElement {
  const [draft, setDraft] = useState(initialName);
  const committed = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    input.select();
  }, []);

  const commit = (value: string) => {
    if (committed.current) return;
    committed.current = true;
    onCommit(value);
  };

  return (
    <input
      ref={inputRef}
      aria-label="Group name"
      data-group-name=""
      data-theme={theme}
      value={draft}
      maxLength={GROUP_NAME_LIMIT}
      autoFocus
      className={className ? `q-chrome-surface q-group-rename-input nodrag nopan nowheel ${className}` : "q-chrome-surface q-group-rename-input nodrag nopan nowheel"}
      onChange={event => setDraft(event.target.value)}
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
      onBlur={event => commit(event.currentTarget.value)}
    />
  );
}

export interface GroupMenuButtonProps {
  expanded: boolean;
  theme?: ColorScheme;
  onOpen: (rect: DOMRect) => void;
  className?: string;
}

export function GroupMenuButton({
  expanded,
  theme = "light",
  onOpen,
  className,
}: GroupMenuButtonProps): ReactElement {
  return (
    <button
      type="button"
      data-group-menu=""
      data-theme={theme}
      aria-label="Group menu"
      aria-haspopup="menu"
      aria-expanded={expanded}
      className={className ? `q-chrome-surface q-group-menu-btn nodrag nopan nowheel ${className}` : "q-chrome-surface q-group-menu-btn nodrag nopan nowheel"}
      onPointerDown={event => event.stopPropagation()}
      onClick={event => {
        event.stopPropagation();
        onOpen(event.currentTarget.getBoundingClientRect());
      }}
    >
      <MoreHorizontal aria-hidden="true" className="q-toolbar-icon" />
    </button>
  );
}

export interface MultiSelectionBarProps {
  theme?: ColorScheme;
  onGroup: () => void;
  className?: string;
  style?: CSSProperties;
}

export const MultiSelectionBar = forwardRef<HTMLDivElement, MultiSelectionBarProps>(
  function MultiSelectionBar({ theme = "light", onGroup, className, style }, ref) {
    return (
      <div
        ref={ref}
        data-card-chrome=""
        data-theme={theme}
        role="toolbar"
        aria-label="Selected cards"
        style={style}
        className={className ? `q-chrome-surface q-selection-bar nodrag nopan nowheel ${className}` : "q-chrome-surface q-selection-bar nodrag nopan nowheel"}
        onPointerDown={event => event.stopPropagation()}
      >
        <button
          type="button"
          className="q-selection-bar-btn"
          onClick={event => {
            event.stopPropagation();
            onGroup();
          }}
        >
          <GroupIcon aria-hidden="true" className="q-toolbar-icon" />
          <span>Group</span>
        </button>
      </div>
    );
  },
);

export interface BoardMenuAnchor {
  x: number;
  y: number;
  width?: number;
  height?: number;
  align?: "start" | "end";
}

export type BoardContextMenuTarget =
  | {
      kind: "cards";
      cardIds: readonly string[];
      uniformColor: CardColor | "";
      canRecolor: boolean;
      canGroup: boolean;
      canDuplicate: boolean;
      canDelete: boolean;
    }
  | {
      kind: "group";
      groupId: string;
      color: CardColor;
      canRecolor: boolean;
      canRename: boolean;
      canUngroup: boolean;
    }
  | {
      kind: "canvas";
      worldX: number;
      worldY: number;
      canCreateText: boolean;
    };

export interface BoardContextMenuSession {
  key: number;
  label: string;
  anchor: BoardMenuAnchor;
  target: BoardContextMenuTarget;
}

export interface BoardContextMenuProps {
  session: BoardContextMenuSession | null;
  theme?: ColorScheme;
  onClose: () => void;
  onRecolorCards: (ids: readonly string[], color: CardColor) => void;
  onGroupCards: (ids: readonly string[]) => void;
  onDuplicateCards: (ids: readonly string[]) => void;
  onDeleteCards: (ids: readonly string[]) => void;
  onRecolorGroup: (groupId: string, color: CardColor) => void;
  onRenameGroup: (groupId: string) => void;
  onUngroup: (groupId: string) => void;
  onCreateTextCard: (worldX: number, worldY: number) => void;
}

export function BoardContextMenu({
  session,
  theme = "light",
  onClose,
  onRecolorCards,
  onGroupCards,
  onDuplicateCards,
  onDeleteCards,
  onRecolorGroup,
  onRenameGroup,
  onUngroup,
  onCreateTextCard,
}: BoardContextMenuProps): ReactElement | null {
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!session) return;
    let closed = false;
    const swallowClick = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
    };
    const onPress = (event: Event) => {
      if (!(event instanceof MouseEvent) || (event.button !== 0 && event.button !== 2)) return;
      if (closed) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const content = contentRef.current;
      if (!content) return;
      const rect = content.getBoundingClientRect();
      const inside =
        event.clientX >= rect.left
        && event.clientX <= rect.right
        && event.clientY >= rect.top
        && event.clientY <= rect.bottom;
      if (inside) return;
      closed = true;
      if (event.button === 0) {
        event.preventDefault();
        event.stopPropagation();
        document.addEventListener("click", swallowClick, true);
        window.setTimeout(() => document.removeEventListener("click", swallowClick, true), 0);
      }
      onClose();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("pointerdown", onPress, true);
    document.addEventListener("mousedown", onPress, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPress, true);
      document.removeEventListener("mousedown", onPress, true);
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("click", swallowClick, true);
    };
  }, [session, onClose]);

  if (!session || typeof document === "undefined") return null;

  const { target, anchor } = session;
  const triggerWidth = Math.max(1, anchor.width ?? 1);
  const triggerHeight = Math.max(1, anchor.height ?? 1);
  const triggerNode = (
    <DropdownMenuPrimitive.Trigger asChild>
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        style={{
          position: "fixed",
          left: anchor.x,
          top: anchor.y,
          width: triggerWidth,
          height: triggerHeight,
          pointerEvents: "none",
          opacity: 0,
        }}
      />
    </DropdownMenuPrimitive.Trigger>
  );

  const renderColorRow = (
    ariaLabel: string,
    selectedColor: CardColor | "",
    onPick: (color: CardColor) => void,
  ) => (
    <DropdownMenuPrimitive.RadioGroup value={selectedColor} aria-label={ariaLabel}>
      <div className="q-menu-color-row">
        {CARD_COLORS.map(colorId => {
          const meta = CARD_COLOR_PALETTE[colorId];
          const selected = selectedColor === colorId;
          return (
            <DropdownMenuPrimitive.RadioItem
              key={colorId}
              value={colorId}
              aria-label={`${meta.label} color`}
              title={meta.label}
              data-card-color-option={colorId}
              className="q-menu-color-item"
              onSelect={() => {
                onPick(colorId);
                onClose();
              }}
            >
              <ColorSwatch color={colorId} selected={selected} theme={theme} />
            </DropdownMenuPrimitive.RadioItem>
          );
        })}
      </div>
    </DropdownMenuPrimitive.RadioGroup>
  );

  return (
    <DropdownMenuPrimitive.Root
      key={session.key}
      open
      modal={false}
      onOpenChange={open => {
        if (!open) onClose();
      }}
    >
      {createPortal(triggerNode, document.body)}
      <DropdownMenuPrimitive.Portal>
        <DropdownMenuPrimitive.Content
          ref={contentRef}
          aria-label={session.label}
          data-theme={theme}
          data-board-context-menu=""
          align={anchor.align ?? "start"}
          side="bottom"
          sideOffset={4}
          collisionPadding={8}
          className="q-chrome-surface q-context-menu"
          onCloseAutoFocus={event => event.preventDefault()}
          onPointerDown={event => event.stopPropagation()}
        >
          {target.kind === "cards" && (
            <>
              {target.canRecolor && (
                <>
                  {renderColorRow("Card color", target.uniformColor, color =>
                    onRecolorCards(target.cardIds, color),
                  )}
                  {(target.canGroup || target.canDuplicate || target.canDelete) && (
                    <DropdownMenuPrimitive.Separator className="q-menu-sep" />
                  )}
                </>
              )}
              {target.canGroup && (
                <DropdownMenuPrimitive.Item
                  className="q-menu-item"
                  onSelect={() => {
                    onGroupCards(target.cardIds);
                    onClose();
                  }}
                >
                  <GroupIcon aria-hidden="true" className="q-toolbar-icon" />
                  <span>Group</span>
                </DropdownMenuPrimitive.Item>
              )}
              {target.canDuplicate && (
                <DropdownMenuPrimitive.Item
                  className="q-menu-item"
                  onSelect={() => {
                    onDuplicateCards(target.cardIds);
                    onClose();
                  }}
                >
                  <Copy aria-hidden="true" className="q-toolbar-icon" />
                  <span>Duplicate</span>
                </DropdownMenuPrimitive.Item>
              )}
              {target.canDelete && (
                <>
                  {(target.canGroup || target.canDuplicate) && (
                    <DropdownMenuPrimitive.Separator className="q-menu-sep" />
                  )}
                  <DropdownMenuPrimitive.Item
                    className="q-menu-item q-menu-item-danger"
                    onSelect={() => {
                      onDeleteCards(target.cardIds);
                      onClose();
                    }}
                  >
                    <Trash2 aria-hidden="true" className="q-toolbar-icon" />
                    <span>Delete</span>
                  </DropdownMenuPrimitive.Item>
                </>
              )}
            </>
          )}

          {target.kind === "group" && (
            <>
              {target.canRecolor && (
                <>
                  {renderColorRow("Group color", target.color, color =>
                    onRecolorGroup(target.groupId, color),
                  )}
                  {(target.canRename || target.canUngroup) && (
                    <DropdownMenuPrimitive.Separator className="q-menu-sep" />
                  )}
                </>
              )}
              {target.canRename && (
                <DropdownMenuPrimitive.Item
                  className="q-menu-item"
                  onSelect={() => {
                    onRenameGroup(target.groupId);
                    onClose();
                  }}
                >
                  <Pencil aria-hidden="true" className="q-toolbar-icon" />
                  <span>Rename</span>
                </DropdownMenuPrimitive.Item>
              )}
              {target.canUngroup && (
                <DropdownMenuPrimitive.Item
                  className="q-menu-item"
                  onSelect={() => {
                    onUngroup(target.groupId);
                    onClose();
                  }}
                >
                  <Ungroup aria-hidden="true" className="q-toolbar-icon" />
                  <span>Ungroup</span>
                </DropdownMenuPrimitive.Item>
              )}
            </>
          )}

          {target.kind === "canvas" && target.canCreateText && (
            <DropdownMenuPrimitive.Item
              className="q-menu-item"
              onSelect={() => {
                onCreateTextCard(target.worldX, target.worldY);
                onClose();
              }}
            >
              <Type aria-hidden="true" className="q-toolbar-icon" />
              <span>New text card</span>
            </DropdownMenuPrimitive.Item>
          )}
        </DropdownMenuPrimitive.Content>
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPrimitive.Root>
  );
}
