/** Geometric nesting for board groups. No persisted parent pointer: a group is nested when its rectangle sits fully inside another. */

export const GROUP_CONTAIN_EPS = 1;
/** Extra space above a nested group's top edge so its label sits inside the outer frame. */
export const GROUP_NESTED_TOP_CLEARANCE = 24;

export interface GroupRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GroupSelectionItem extends GroupRect {
  id: string;
  nodeIds: readonly string[];
}

export interface GroupSelectionPartition {
  /** Selected groups present in `groups` that are not nested inside another selected group. */
  rootGroupIds: string[];
  /** Selected groups plus all groups geometrically nested inside them (must remain intact). */
  protectedGroupIds: string[];
  /** Unique card IDs owned by any group in `protectedGroupIds`. */
  protectedCardIds: string[];
  /** Unique selected card IDs not owned by any group in `protectedGroupIds`. */
  directCardIds: string[];
  /** Count of top-level selected objects: `rootGroupIds.length + directCardIds.length`. */
  topLevelCount: number;
}

function finiteArea(rect: GroupRect): number {
  const area = rect.width * rect.height;
  return Number.isFinite(area) ? area : Number.POSITIVE_INFINITY;
}

function positiveFrame(rect: GroupRect): boolean {
  return Number.isFinite(rect.x)
    && Number.isFinite(rect.y)
    && Number.isFinite(rect.width)
    && Number.isFinite(rect.height)
    && rect.width > 0
    && rect.height > 0;
}

/** `box` is enclosed by `frame`, with 1px of slack on each edge. */
export function rectInsideFrame(frame: GroupRect, box: GroupRect): boolean {
  return box.x >= frame.x - GROUP_CONTAIN_EPS
    && box.y >= frame.y - GROUP_CONTAIN_EPS
    && box.x + box.width <= frame.x + frame.width + GROUP_CONTAIN_EPS
    && box.y + box.height <= frame.y + frame.height + GROUP_CONTAIN_EPS;
}

/**
 * `candidate` is a nested child of `parent` when it is fully inside and strictly smaller.
 * Equal area breaks the tie toward the later array index, so the relation cannot cycle.
 */
export function isNestedGroup(parent: GroupRect, candidate: GroupRect, parentIdx: number, candidateIdx: number): boolean {
  if (parentIdx === candidateIdx) return false;
  if (!positiveFrame(parent) || !positiveFrame(candidate)) return false;
  if (!rectInsideFrame(parent, candidate)) return false;
  const parentArea = finiteArea(parent);
  const candidateArea = finiteArea(candidate);
  if (candidateArea < parentArea) return true;
  return candidateArea === parentArea && candidateIdx > parentIdx;
}

/** Every direct and indirect group nested inside `rootGroupId`, in discovery order. */
export function collectNestedGroups<T extends GroupRect & { id: string }>(groups: readonly T[], rootGroupId: string): T[] {
  const rootIdx = groups.findIndex(group => group.id === rootGroupId);
  if (rootIdx < 0) return [];
  const nested: T[] = [];
  const queue = [rootIdx];
  const seen = new Set<number>([rootIdx]);
  while (queue.length) {
    const parentIdx = queue.shift()!;
    const parent = groups[parentIdx]!;
    for (let index = 0; index < groups.length; index++) {
      if (seen.has(index)) continue;
      const candidate = groups[index]!;
      if (candidate.id === parent.id) continue;
      if (!isNestedGroup(parent, candidate, parentIdx, index)) continue;
      seen.add(index);
      nested.push(candidate);
      queue.push(index);
    }
  }
  return nested;
}

/** True when `groups[groupIdx]` fully contains at least one other group. */
export function hasNestedGroup<T extends GroupRect>(groups: readonly T[], groupIdx: number): boolean {
  const parent = groups[groupIdx];
  if (!parent) return false;
  for (let index = 0; index < groups.length; index++) {
    if (index === groupIdx) continue;
    if (isNestedGroup(parent, groups[index]!, groupIdx, index)) return true;
  }
  return false;
}

/** Outer groups first. Equal area keeps the original array order, so the later group stays in front. */
export function sortGroupsBackToFront<T extends GroupRect>(groups: readonly T[]): T[] {
  return groups
    .map((group, index) => ({ group, index }))
    .sort((a, b) => {
      const areaA = finiteArea(a.group);
      const areaB = finiteArea(b.group);
      if (areaA !== areaB) return areaB - areaA;
      return a.index - b.index;
    })
    .map(item => item.group);
}

/** True when `a` should paint and hit above `b` (smaller area, or the later group when areas match). */
export function isGroupAbove(a: GroupRect, aIdx: number, b: GroupRect, bIdx: number): boolean {
  if (aIdx === bIdx) return false;
  const areaA = finiteArea(a);
  const areaB = finiteArea(b);
  if (areaA !== areaB) return areaA < areaB;
  return aIdx > bIdx;
}

/**
 * Partition selected cards and groups into root groups, protected nested groups/cards,
 * and standalone cards so wrapping a group in a new outer group never empties it.
 */
export function partitionGroupSelection<T extends GroupSelectionItem>(
  groups: readonly T[],
  selectedCardIds: Iterable<string>,
  selectedGroupIds: Iterable<string> = [],
): GroupSelectionPartition {
  const indexById = new Map<string, number>();
  for (let index = 0; index < groups.length; index++) {
    indexById.set(groups[index]!.id, index);
  }

  const validSelectedGroupIds: string[] = [];
  const validSelectedGroupSet = new Set<string>();
  for (const id of selectedGroupIds) {
    if (!indexById.has(id) || validSelectedGroupSet.has(id)) continue;
    validSelectedGroupSet.add(id);
    validSelectedGroupIds.push(id);
  }

  const protectedGroupIds: string[] = [];
  const protectedGroupSet = new Set<string>();
  const addProtectedGroup = (id: string) => {
    if (protectedGroupSet.has(id)) return;
    protectedGroupSet.add(id);
    protectedGroupIds.push(id);
  };
  for (const gid of validSelectedGroupIds) {
    addProtectedGroup(gid);
    for (const child of collectNestedGroups(groups, gid)) {
      addProtectedGroup(child.id);
    }
  }

  const rootGroupIds = validSelectedGroupIds.filter(gid => {
    const gidIdx = indexById.get(gid)!;
    const candidate = groups[gidIdx]!;
    return !validSelectedGroupIds.some(otherId => {
      if (otherId === gid) return false;
      const otherIdx = indexById.get(otherId)!;
      return isNestedGroup(groups[otherIdx]!, candidate, otherIdx, gidIdx);
    });
  });

  const protectedCardIds: string[] = [];
  const protectedCardSet = new Set<string>();
  for (const group of groups) {
    if (!protectedGroupSet.has(group.id)) continue;
    for (const cid of group.nodeIds) {
      if (protectedCardSet.has(cid)) continue;
      protectedCardSet.add(cid);
      protectedCardIds.push(cid);
    }
  }

  const directCardIds: string[] = [];
  const directCardSet = new Set<string>();
  for (const cid of selectedCardIds) {
    if (protectedCardSet.has(cid) || directCardSet.has(cid)) continue;
    directCardSet.add(cid);
    directCardIds.push(cid);
  }

  return {
    rootGroupIds,
    protectedGroupIds,
    protectedCardIds,
    directCardIds,
    topLevelCount: rootGroupIds.length + directCardIds.length,
  };
}

/**
 * Compute the bounding frame wrapping card rects and nested group rects.
 * Reserves `groupTopClearance` above each nested group so its label sits inside the outer frame.
 */
export function computeNestedGroupFrame(
  cardRects: readonly GroupRect[],
  groupRects: readonly GroupRect[],
  pad = 20,
  groupTopClearance = GROUP_NESTED_TOP_CLEARANCE,
): GroupRect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let count = 0;

  for (const box of cardRects) {
    if (!positiveFrame(box)) continue;
    count += 1;
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  }
  for (const group of groupRects) {
    if (!positiveFrame(group)) continue;
    count += 1;
    minX = Math.min(minX, group.x);
    minY = Math.min(minY, group.y - groupTopClearance);
    maxX = Math.max(maxX, group.x + group.width);
    maxY = Math.max(maxY, group.y + group.height);
  }

  if (!count) return null;
  return {
    x: minX - pad,
    y: minY - pad,
    width: maxX - minX + pad * 2,
    height: maxY - minY + pad * 2,
  };
}
