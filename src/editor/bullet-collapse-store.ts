export const BULLET_COLLAPSE_STORAGE_PREFIX = "readspace:bullet-collapse:v1:";
export const MAX_COLLAPSED_BULLET_IDS = 5000;

export type StorageLike = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): StorageLike | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function normalizeCollapsedBulletIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || id.length > 256) continue;
    if (!seen.has(id)) seen.add(id);
  }
  const all = Array.from(seen);
  return all.length > MAX_COLLAPSED_BULLET_IDS
    ? all.slice(all.length - MAX_COLLAPSED_BULLET_IDS)
    : all;
}

export function collapseFingerprintForBlocks(
  blocks: readonly unknown[],
  collapsedIds: ReadonlySet<string>,
): string {
  if (collapsedIds.size === 0 || !Array.isArray(blocks) || blocks.length === 0) return "";
  const matched: string[] = [];
  const visit = (list: readonly unknown[]) => {
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const block = item as { id?: unknown; type?: unknown; children?: unknown };
      const children = Array.isArray(block.children) ? block.children : null;
      if (
        block.type === "bulletListItem"
        && children
        && children.length > 0
        && typeof block.id === "string"
        && collapsedIds.has(block.id)
      ) {
        matched.push(block.id);
      }
      if (children && children.length > 0) {
        visit(children);
      }
    }
  };
  visit(blocks);
  if (matched.length === 0) return "";
  matched.sort();
  return matched.join(",");
}

export class BulletCollapseStore {
  private readonly storage?: StorageLike;
  private libraryId: string | null = null;
  private collapsed = new Set<string>();
  private snapshot: ReadonlySet<string> = new Set<string>();
  private version = 0;
  private listeners = new Set<() => void>();

  constructor(options: { storage?: StorageLike; libraryId?: string } = {}) {
    this.storage = options.storage ?? defaultStorage();
    if (options.libraryId) {
      this.setLibraryId(options.libraryId);
    }
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getLibraryId(): string | null {
    return this.libraryId;
  }

  getVersion = (): number => this.version;

  getCollapsedSet = (): ReadonlySet<string> => this.snapshot;

  isCollapsed(blockId: string): boolean {
    return this.collapsed.has(blockId);
  }

  setLibraryId(nextLibraryId: string | null): void {
    const trimmed = typeof nextLibraryId === "string" ? nextLibraryId.trim() : "";
    const normalized = trimmed && trimmed !== "pending" ? trimmed : null;
    if (this.libraryId === normalized) return;
    this.libraryId = normalized;
    this.collapsed.clear();
    if (normalized && this.storage) {
      try {
        const raw = this.storage.getItem(`${BULLET_COLLAPSE_STORAGE_PREFIX}${normalized}`);
        if (raw) {
          for (const id of normalizeCollapsedBulletIds(JSON.parse(raw))) {
            this.collapsed.add(id);
          }
        }
      } catch {
        // Ignore malformed localStorage payload and start clean.
      }
    }
    this.commit(false);
  }

  toggle(blockId: string): boolean {
    const id = typeof blockId === "string" ? blockId.trim() : "";
    if (!id || id.length > 256) return false;
    let nowCollapsed: boolean;
    if (this.collapsed.has(id)) {
      this.collapsed.delete(id);
      nowCollapsed = false;
    } else {
      this.addWithLimit(id);
      nowCollapsed = true;
    }
    this.commit(true);
    return nowCollapsed;
  }

  setCollapsed(blockId: string, collapsed: boolean): boolean {
    const id = typeof blockId === "string" ? blockId.trim() : "";
    if (!id || id.length > 256) return false;
    if (this.collapsed.has(id) === collapsed) return false;
    if (collapsed) {
      this.addWithLimit(id);
    } else {
      this.collapsed.delete(id);
    }
    this.commit(true);
    return true;
  }

  expandMany(blockIds: Iterable<string>): boolean {
    let changed = false;
    for (const raw of blockIds) {
      const id = typeof raw === "string" ? raw.trim() : "";
      if (!id) continue;
      if (this.collapsed.delete(id)) {
        changed = true;
      }
    }
    if (!changed) return false;
    this.commit(true);
    return true;
  }

  private addWithLimit(id: string): void {
    this.collapsed.delete(id);
    this.collapsed.add(id);
    while (this.collapsed.size > MAX_COLLAPSED_BULLET_IDS) {
      const oldest = this.collapsed.values().next().value;
      if (oldest === undefined) break;
      this.collapsed.delete(oldest);
    }
  }

  private commit(shouldPersist: boolean): void {
    if (shouldPersist && this.libraryId && this.storage) {
      try {
        this.storage.setItem(
          `${BULLET_COLLAPSE_STORAGE_PREFIX}${this.libraryId}`,
          JSON.stringify(Array.from(this.collapsed)),
        );
      } catch {
        // Non-fatal if localStorage quota is unavailable.
      }
    }
    this.snapshot = new Set(this.collapsed);
    this.version += 1;
    for (const listener of Array.from(this.listeners)) {
      listener();
    }
  }
}

export const bulletCollapseStore = new BulletCollapseStore();
