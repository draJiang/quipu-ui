/** Geometric nesting for board groups. No persisted parent pointer: a group is nested when its rectangle sits fully inside another. */

export const GROUP_CONTAIN_EPS = 1;

export interface GroupRect {
  x: number;
  y: number;
  width: number;
  height: number;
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
