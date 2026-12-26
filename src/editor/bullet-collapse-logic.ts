import type { Node, ResolvedPos } from "@tiptap/pm/model";

export interface BlockContainerMatch {
  id: string;
  node: Node;
  pos: number;
  after: number;
  contentNode: Node;
  contentPos: number;
  depth: number;
}

export interface CollapsibleBulletState {
  id: string;
  pos: number;
  after: number;
  collapsed: boolean;
}

export function isCollapsibleBulletContainer(node: Node): boolean {
  if (node.type.name !== "blockContainer") return false;
  if (typeof node.attrs.id !== "string" || !node.attrs.id.trim()) return false;
  if (node.firstChild?.type.name !== "bulletListItem") return false;
  if (node.childCount <= 1) return false;
  const last = node.lastChild;
  return Boolean(last && last.type.name === "blockGroup" && last.childCount > 0);
}

export function findBlockContainerAtPos($pos: ResolvedPos): BlockContainerMatch | null {
  for (let depth = $pos.depth; depth >= 1; depth--) {
    const node = $pos.node(depth);
    if (node.type.name === "blockContainer") {
      const contentNode = node.firstChild;
      if (!contentNode) return null;
      const pos = $pos.before(depth);
      return {
        id: typeof node.attrs.id === "string" ? node.attrs.id : "",
        node,
        pos,
        after: pos + node.nodeSize,
        contentNode,
        contentPos: pos + 1,
        depth,
      };
    }
  }
  return null;
}

export function findCollapsedAncestor(
  doc: Node,
  pos: number,
  collapsedIds: ReadonlySet<string>,
): Omit<BlockContainerMatch, "depth"> | null {
  if (collapsedIds.size === 0) return null;
  const clamped = Math.max(0, Math.min(doc.content.size, pos));
  const $pos = doc.resolve(clamped);
  for (let depth = 1; depth <= $pos.depth; depth++) {
    const node = $pos.node(depth);
    if (!isCollapsibleBulletContainer(node)) continue;
    const id = String(node.attrs.id);
    if (!collapsedIds.has(id)) continue;
    const containerPos = $pos.before(depth);
    const contentPos = containerPos + 1;
    const contentNode = node.firstChild!;
    const groupStart = contentPos + contentNode.nodeSize;
    if (clamped >= groupStart && clamped < containerPos + node.nodeSize) {
      return {
        id,
        node,
        pos: containerPos,
        after: containerPos + node.nodeSize,
        contentNode,
        contentPos,
      };
    }
  }
  return null;
}

export function collectCollapsibleBulletStates(
  doc: Node,
  collapsedIds: ReadonlySet<string>,
): {
  collapsible: CollapsibleBulletState[];
  staleCollapsedIds: string[];
  collapsedKey: string;
} {
  const collapsible: CollapsibleBulletState[] = [];
  const staleCollapsedIds: string[] = [];
  const activeCollapsed: string[] = [];

  doc.descendants((node, pos) => {
    if (node.type.name !== "blockContainer") return true;
    const id = typeof node.attrs.id === "string" ? node.attrs.id : "";
    if (isCollapsibleBulletContainer(node)) {
      const collapsed = collapsedIds.has(id);
      collapsible.push({
        id,
        pos,
        after: pos + node.nodeSize,
        collapsed,
      });
      if (collapsed) activeCollapsed.push(id);
    } else if (id && collapsedIds.has(id)) {
      staleCollapsedIds.push(id);
    }
    return true;
  });

  return {
    collapsible,
    staleCollapsedIds,
    collapsedKey: activeCollapsed.join("\0"),
  };
}

function collectDirectGroupChildren(group: Node): { ids: Set<string>; count: number } {
  const ids = new Set<string>();
  for (let i = 0; i < group.childCount; i++) {
    const child = group.child(i);
    if (child.type.name === "blockContainer" && typeof child.attrs.id === "string" && child.attrs.id) {
      ids.add(child.attrs.id);
    }
  }
  return { ids, count: group.childCount };
}

export function findCollapsedBulletsWithNewChildren(
  beforeDoc: Node,
  afterDoc: Node,
  collapsedIds: ReadonlySet<string>,
): string[] {
  if (collapsedIds.size === 0) return [];
  const beforeChildren = new Map<string, { ids: Set<string>; count: number }>();

  beforeDoc.descendants(node => {
    if (!isCollapsibleBulletContainer(node)) return true;
    const id = String(node.attrs.id);
    if (!collapsedIds.has(id)) return true;
    beforeChildren.set(id, collectDirectGroupChildren(node.lastChild!));
    return true;
  });

  if (beforeChildren.size === 0) return [];

  const expanded: string[] = [];
  afterDoc.descendants(node => {
    if (!isCollapsibleBulletContainer(node)) return true;
    const id = String(node.attrs.id);
    if (!collapsedIds.has(id)) return true;
    const prev = beforeChildren.get(id);
    if (!prev) return true;
    const group = node.lastChild!;
    if (group.childCount > prev.count) {
      expanded.push(id);
      return true;
    }
    for (let i = 0; i < group.childCount; i++) {
      const child = group.child(i);
      const childId = child.type.name === "blockContainer" && typeof child.attrs.id === "string"
        ? child.attrs.id
        : "";
      if (childId && !prev.ids.has(childId)) {
        expanded.push(id);
        break;
      }
    }
    return true;
  });

  return expanded;
}

export function findNextVisibleTextblockPos(
  doc: Node,
  fromPos: number,
  collapsedIds: ReadonlySet<string>,
): number | null {
  let result: number | null = null;

  const visit = (node: Node, pos: number): boolean => {
    if (result !== null) return true;
    if (node.isTextblock) {
      const startPos = pos + 1;
      if (startPos >= fromPos) {
        result = startPos;
        return true;
      }
      return false;
    }
    if (node.type.name === "blockContainer") {
      const first = node.firstChild;
      if (first) {
        if (visit(first, pos + 1)) return true;
      }
      const id = typeof node.attrs.id === "string" ? node.attrs.id : "";
      const isCollapsed = isCollapsibleBulletContainer(node) && collapsedIds.has(id);
      if (!isCollapsed && node.childCount > 1 && node.lastChild) {
        if (visit(node.lastChild, pos + 1 + (first?.nodeSize ?? 0))) return true;
      }
      return false;
    }
    let offset = pos + (node === doc ? 0 : 1);
    for (let i = 0; i < node.childCount; i++) {
      const child = node.child(i);
      if (visit(child, offset)) return true;
      offset += child.nodeSize;
    }
    return false;
  };

  visit(doc, 0);
  return result;
}

export function findPrevVisibleTextblockPos(
  doc: Node,
  beforePos: number,
  collapsedIds: ReadonlySet<string>,
): number | null {
  let lastEnd: number | null = null;

  const visit = (node: Node, pos: number): boolean => {
    if (pos >= beforePos) return true;
    if (node.isTextblock) {
      lastEnd = pos + node.nodeSize - 1;
      return false;
    }
    if (node.type.name === "blockContainer") {
      const first = node.firstChild;
      if (first) {
        if (visit(first, pos + 1)) return true;
      }
      const id = typeof node.attrs.id === "string" ? node.attrs.id : "";
      const isCollapsed = isCollapsibleBulletContainer(node) && collapsedIds.has(id);
      if (!isCollapsed && node.childCount > 1 && node.lastChild) {
        if (visit(node.lastChild, pos + 1 + (first?.nodeSize ?? 0))) return true;
      }
      return false;
    }
    let offset = pos + (node === doc ? 0 : 1);
    for (let i = 0; i < node.childCount; i++) {
      const child = node.child(i);
      if (visit(child, offset)) return true;
      offset += child.nodeSize;
    }
    return false;
  };

  visit(doc, 0);
  return lastEnd;
}

export function isImmediatelyPrecededByCollapsedSubtree(
  doc: Node,
  containerPos: number,
  collapsedIds: ReadonlySet<string>,
): { ancestorIds: string[]; visiblePrevEndPos: number } | null {
  if (collapsedIds.size === 0) return null;
  let lastPrecedingContentPos: number | null = null;

  doc.descendants((node, pos) => {
    if (pos >= containerPos) return false;
    if (node.type.name === "blockContainer") {
      lastPrecedingContentPos = pos + 1;
      return true;
    }
    return true;
  });

  if (lastPrecedingContentPos === null) return null;

  const $last = doc.resolve(lastPrecedingContentPos);
  const ancestorIds: string[] = [];
  for (let depth = 1; depth <= $last.depth; depth++) {
    const anc = $last.node(depth);
    if (!isCollapsibleBulletContainer(anc)) continue;
    const id = String(anc.attrs.id);
    if (!collapsedIds.has(id)) continue;
    const ancPos = $last.before(depth);
    const groupStart = ancPos + 1 + anc.firstChild!.nodeSize;
    if (lastPrecedingContentPos >= groupStart && lastPrecedingContentPos < ancPos + anc.nodeSize) {
      ancestorIds.push(id);
    }
  }

  if (ancestorIds.length === 0) return null;
  const visiblePrevEndPos = findPrevVisibleTextblockPos(doc, containerPos, collapsedIds);
  if (visiblePrevEndPos === null) return null;
  return { ancestorIds, visiblePrevEndPos };
}

export function isPointInBulletMarkerBox(input: {
  clientX: number;
  clientY: number;
  rect: { left: number; top: number; width: number; height: number };
  offsetWidth: number;
  offsetHeight: number;
  paddingTop: number;
  fontSize: number;
}): boolean {
  const scaleX = input.offsetWidth > 0 && input.rect.width > 0
    ? input.rect.width / input.offsetWidth
    : 1;
  const scaleY = input.offsetHeight > 0 && input.rect.height > 0
    ? input.rect.height / input.offsetHeight
    : scaleX;
  const localX = (input.clientX - input.rect.left) / scaleX;
  const localY = (input.clientY - input.rect.top) / scaleY;
  const lineHeight = (input.fontSize > 0 ? input.fontSize : 16) * 1.5;
  return (
    localX >= -2
    && localX <= 22
    && localY >= input.paddingTop - 2
    && localY <= input.paddingTop + lineHeight + 2
  );
}
