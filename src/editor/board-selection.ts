// Caret / selection position is transient view state for a board card editor,
// mirroring board-scroll.ts so unmounting an inactive editor and re-activating
// it later restores the exact ProseMirror cursor position.

export interface BoardEditorSelection {
  anchor: number;
  head: number;
}

export class BoardSelectionStore {
  private readonly selections = new Map<string, BoardEditorSelection>();

  get(cardId: string): BoardEditorSelection | undefined {
    return this.selections.get(cardId);
  }

  set(cardId: string, selection: BoardEditorSelection): void {
    if (
      !Number.isFinite(selection.anchor)
      || !Number.isFinite(selection.head)
      || selection.anchor < 0
      || selection.head < 0
    ) {
      return;
    }
    this.selections.set(cardId, {
      anchor: Math.round(selection.anchor),
      head: Math.round(selection.head),
    });
  }

  prune(present: (cardId: string) => boolean, scope = ""): void {
    const prefix = scope ? `${scope}\0` : "";
    for (const id of [...this.selections.keys()]) {
      if (prefix ? !id.startsWith(prefix) : id.includes("\0")) continue;
      if (!present(prefix ? id.slice(prefix.length) : id)) this.selections.delete(id);
    }
  }

  reset(): void {
    this.selections.clear();
  }
}

export const defaultBoardSelectionStore = new BoardSelectionStore();

export function boardEditorSelection(cardId: string): BoardEditorSelection | undefined {
  return defaultBoardSelectionStore.get(cardId);
}

export function setBoardEditorSelection(cardId: string, selection: BoardEditorSelection): void {
  defaultBoardSelectionStore.set(cardId, selection);
}

export function pruneBoardSelection(present: (cardId: string) => boolean, scope = ""): void {
  defaultBoardSelectionStore.prune(present, scope);
}

export function resetBoardSelection(): void {
  defaultBoardSelectionStore.reset();
}
