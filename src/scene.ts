import {
  collectNestedGroups,
  computeNestedGroupFrame,
  isNestedGroup,
  rectInsideFrame,
} from "./engine/board-group-geometry.js";
import { clampCameraCoordinate } from "./engine/camera.js";
import { storedCardColor, type CardColor } from "./engine/card-colors.js";
import { cleanGroupName, cleanLinkLabel, linkArrow } from "./engine/link-dot.js";
import { CARD_MAX_SIZE, GROUP_FRAME_MAX, GROUP_FRAME_MIN } from "./engine/scene-store.js";
import type { BoardEdit, BoardScene, Card, Edge, Group } from "./types.js";

export const GROUP_PAD = 20;
export const CARD_MIN_SIZE = 40;

function validFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function validGroupFrame(frame: { x: number; y: number; width: number; height: number }): boolean {
  return (
    validFinite(frame.x)
    && validFinite(frame.y)
    && validFinite(frame.width)
    && validFinite(frame.height)
    && frame.width >= GROUP_FRAME_MIN
    && frame.width <= GROUP_FRAME_MAX
    && frame.height >= GROUP_FRAME_MIN
    && frame.height <= GROUP_FRAME_MAX
  );
}

function hasId(scene: BoardScene, id: string): boolean {
  return (
    scene.cards.some(c => c.id === id)
    || scene.groups.some(g => g.id === id)
    || scene.edges.some(e => e.id === id)
  );
}

function hasNodeId(scene: BoardScene, id: string): boolean {
  return scene.cards.some(c => c.id === id) || scene.groups.some(g => g.id === id);
}

export function nextGroupName(groups: readonly Pick<Group, "name">[]): string {
  const used = new Set(groups.map(group => group.name));
  let index = 1;
  while (used.has(`Group ${index}`)) index += 1;
  return `Group ${index}`;
}

export function computeGroupFrame(
  cards: readonly Pick<Card, "id" | "x" | "y" | "width" | "height">[],
  memberIds: readonly string[],
  groups: readonly Pick<Group, "id" | "x" | "y" | "width" | "height">[] = [],
  groupIds: readonly string[] = [],
): { x: number; y: number; width: number; height: number } | null {
  const members = new Set(memberIds);
  const cardRects = cards.filter(card => members.has(card.id));
  const selectedGroups = new Set(groupIds);
  const groupRects = selectedGroups.size > 0 ? groups.filter(group => selectedGroups.has(group.id)) : [];
  const frame = computeNestedGroupFrame(cardRects, groupRects, GROUP_PAD);
  if (!frame) return null;
  return {
    x: clampCameraCoordinate(frame.x),
    y: clampCameraCoordinate(frame.y),
    width: Math.max(GROUP_FRAME_MIN, Math.min(GROUP_FRAME_MAX, frame.width)),
    height: Math.max(GROUP_FRAME_MIN, Math.min(GROUP_FRAME_MAX, frame.height)),
  };
}

function retainValidEdges(scene: BoardScene): BoardScene {
  const validNodes = new Set<string>();
  for (const card of scene.cards) validNodes.add(card.id);
  for (const group of scene.groups) validNodes.add(group.id);
  if (scene.edges.every(edge => validNodes.has(edge.source) && validNodes.has(edge.target))) {
    return scene;
  }
  return {
    ...scene,
    edges: scene.edges.filter(edge => validNodes.has(edge.source) && validNodes.has(edge.target)),
  };
}

function keepSurvivingGroups(previous: readonly Group[], next: readonly Group[]): Group[] {
  if (!next.length) return [];
  const prevById = new Map(previous.map(group => [group.id, group]));
  const order = next.map((_, index) => index).sort((a, b) => {
    const areaA = next[a]!.width * next[a]!.height;
    const areaB = next[b]!.width * next[b]!.height;
    if (areaA !== areaB) return areaA - areaB;
    return b - a;
  });
  const surviving = new Set<number>();
  for (const index of order) {
    const group = next[index]!;
    if (group.nodeIds.length > 0) {
      surviving.add(index);
      continue;
    }
    const prev = prevById.get(group.id);
    if (prev && prev.nodeIds.length === 0 && validGroupFrame(group)) {
      surviving.add(index);
      continue;
    }
    if (!validGroupFrame(group)) continue;
    for (const other of surviving) {
      if (isNestedGroup(group, next[other]!, index, other)) {
        surviving.add(index);
        break;
      }
    }
  }
  const kept: Group[] = [];
  for (let index = 0; index < next.length; index++) {
    if (surviving.has(index)) kept.push(next[index]!);
  }
  return kept;
}

function pruneGroups(groups: readonly Group[], cardIds: ReadonlySet<string>): Group[] {
  if (!groups.length) return groups as Group[];
  const seen = new Set<string>();
  const draft: Group[] = [];
  let changed = false;
  for (const group of groups) {
    const members = group.nodeIds.filter(id => cardIds.has(id) && !seen.has(id));
    for (const id of members) seen.add(id);
    if (members.length !== group.nodeIds.length || members.some((id, idx) => id !== group.nodeIds[idx])) {
      changed = true;
      draft.push({ ...group, nodeIds: members });
    } else {
      draft.push(group);
    }
  }
  const kept = keepSurvivingGroups(groups, draft);
  if (!changed && kept.length === groups.length && kept.every((g, i) => g === groups[i])) {
    return groups as Group[];
  }
  return kept;
}

function smallestContainingGroup(
  groups: readonly Group[],
  box: Pick<Card, "x" | "y" | "width" | "height">,
  accept?: (group: Group, index: number) => boolean,
): Group | undefined {
  let best: Group | undefined;
  let bestArea = Infinity;
  let bestIndex = -1;
  for (let index = 0; index < groups.length; index++) {
    const group = groups[index]!;
    if (accept && !accept(group, index)) continue;
    if (!rectInsideFrame(group, box)) continue;
    const area = group.width * group.height;
    if (area < bestArea || (area === bestArea && index < bestIndex)) {
      best = group;
      bestArea = area;
      bestIndex = index;
    }
  }
  return best;
}

function adoptCardIntoGroup(scene: BoardScene, cardId: string, groupId: string): BoardScene {
  const previous = scene.groups;
  let changed = false;
  const next = previous.map(group => {
    if (group.id === groupId) {
      if (group.nodeIds.includes(cardId)) return group;
      changed = true;
      return { ...group, nodeIds: [...group.nodeIds, cardId] };
    }
    if (!group.nodeIds.includes(cardId)) return group;
    changed = true;
    return { ...group, nodeIds: group.nodeIds.filter(id => id !== cardId) };
  });
  if (!changed) return scene;
  const kept = new Set(keepSurvivingGroups(previous, next).map(g => g.id));
  for (let index = 0; index < next.length; index++) {
    const group = next[index]!;
    if (kept.has(group.id) || group.nodeIds.length > 0 || !validGroupFrame(group)) continue;
    const nestedInSurvivor = next.some(
      (other, otherIndex) => kept.has(other.id) && isNestedGroup(other, group, otherIndex, index),
    );
    if (nestedInSurvivor) kept.add(group.id);
  }
  const groups = next.filter(g => kept.has(g.id));
  return retainValidEdges({ ...scene, groups });
}

function settleMovedCard(scene: BoardScene, cardId: string): BoardScene {
  const groups = scene.groups;
  if (!groups.length) return scene;
  const card = scene.cards.find(item => item.id === cardId);
  const currentIdx = groups.findIndex(group => group.nodeIds.includes(cardId));
  const current = currentIdx >= 0 ? groups[currentIdx] : undefined;
  if (current && card && rectInsideFrame(current, card)) {
    const nested = smallestContainingGroup(groups, card, (group, index) =>
      isNestedGroup(current, group, currentIdx, index),
    );
    if (nested) return adoptCardIntoGroup(scene, cardId, nested.id);
    return scene;
  }
  const host = card ? smallestContainingGroup(groups, card) : undefined;
  if (host) return adoptCardIntoGroup(scene, cardId, host.id);
  if (!current) return scene;
  return {
    ...scene,
    groups: groups.map(group =>
      group.id === current.id
        ? { ...group, nodeIds: group.nodeIds.filter(id => id !== cardId) }
        : group,
    ),
  };
}

export function settleMovedCards(scene: BoardScene, cardIds: readonly string[]): BoardScene {
  return cardIds.reduce((next, id) => settleMovedCard(next, id), scene);
}

function withColor<T extends { color?: CardColor }>(item: T, color: CardColor): T {
  const next = storedCardColor(color);
  if (storedCardColor(item.color) === next) return item;
  if (!next) {
    const rest = { ...item };
    delete rest.color;
    return rest;
  }
  return { ...item, color: next };
}

function applyDeleteCards(scene: BoardScene, ids: readonly string[]): BoardScene {
  const remove = new Set(ids);
  if (!remove.size || !scene.cards.some(card => remove.has(card.id))) return scene;
  const cards = scene.cards.filter(card => !remove.has(card.id));
  const survivingCardIds = new Set(cards.map(card => card.id));
  const groups = pruneGroups(scene.groups, survivingCardIds);
  const edges = scene.edges.filter(edge => !remove.has(edge.source) && !remove.has(edge.target));
  return retainValidEdges({ ...scene, cards, groups, edges });
}

function applyUngroup(scene: BoardScene, ids: readonly string[]): BoardScene {
  const remove = new Set(ids);
  if (!remove.size) return scene;
  const targets = scene.groups.filter(group => remove.has(group.id));
  if (!targets.length) return scene;
  const released = targets.flatMap(group => group.nodeIds);
  const remaining = scene.groups.filter(group => !remove.has(group.id));
  const cardIds = new Set(scene.cards.map(card => card.id));
  const pruned = pruneGroups(remaining, cardIds);
  const removed = retainValidEdges({ ...scene, groups: pruned });
  return released.length ? settleMovedCards(removed, released) : removed;
}

/**
 * Commit only a completed gesture. No camera state, transient pointers or DOM
 * objects are saved, and unrelated application fields survive a round trip.
 */
export function applyBoardEdit(scene: BoardScene, edit: BoardEdit): BoardScene {
  switch (edit.type) {
    case "move": {
      const { id, x, y } = edit;
      const card = scene.cards.find(c => c.id === id);
      if (!card || !validFinite(x) || !validFinite(y)) return scene;
      const nextX = clampCameraCoordinate(x);
      const nextY = clampCameraCoordinate(y);
      if (card.x === nextX && card.y === nextY) return scene;
      return { ...scene, cards: scene.cards.map(c => c === card ? { ...c, x: nextX, y: nextY } : c) };
    }

    case "clone": {
      const { id, newId, x, y } = edit;
      const card = scene.cards.find(c => c.id === id);
      if (!card || !newId || !validFinite(x) || !validFinite(y) || hasId(scene, newId)) return scene;
      const nextX = clampCameraCoordinate(x);
      const nextY = clampCameraCoordinate(y);
      return { ...scene, cards: [...scene.cards, { ...card, id: newId, x: nextX, y: nextY }] };
    }

    case "connect": {
      const { edge } = edit;
      if (
        !edge.id
        || edge.source === edge.target
        || !hasNodeId(scene, edge.source)
        || !hasNodeId(scene, edge.target)
        || scene.edges.some(
          e =>
            e.id === edge.id
            || (e.source === edge.source
              && e.target === edge.target
              && e.sourceSide === edge.sourceSide
              && e.targetSide === edge.targetSide),
        )
      ) {
        return scene;
      }
      return { ...scene, edges: [...scene.edges, { ...edge }] };
    }

    case "move-selection": {
      const cardUpdates = new Map<string, { x: number; y: number }>();
      for (const item of edit.cards) {
        if (!validFinite(item.x) || !validFinite(item.y)) continue;
        cardUpdates.set(item.id, {
          x: clampCameraCoordinate(item.x),
          y: clampCameraCoordinate(item.y),
        });
      }
      const groupUpdates = new Map<string, { x: number; y: number; width: number; height: number }>();
      for (const item of edit.groups ?? []) {
        const clamped = {
          x: clampCameraCoordinate(item.x),
          y: clampCameraCoordinate(item.y),
          width: item.width,
          height: item.height,
        };
        if (!validGroupFrame(clamped)) continue;
        groupUpdates.set(item.id, clamped);
      }

      const movedGroupIds = new Set<string>();
      for (const [id, frame] of groupUpdates) {
        const current = scene.groups.find(g => g.id === id);
        if (!current) continue;
        if (current.x !== frame.x || current.y !== frame.y || current.width !== frame.width || current.height !== frame.height) {
          movedGroupIds.add(id);
        }
      }
      const protectedGroups = new Set(movedGroupIds);
      for (const id of movedGroupIds) {
        for (const child of collectNestedGroups(scene.groups, id)) protectedGroups.add(child.id);
      }
      const protectedCards = new Set<string>();
      for (const group of scene.groups) {
        if (!protectedGroups.has(group.id)) continue;
        for (const id of group.nodeIds) protectedCards.add(id);
      }

      let cardsChanged = false;
      const movedStandalone: string[] = [];
      const cards = scene.cards.map(card => {
        const nextPos = cardUpdates.get(card.id);
        if (!nextPos || (card.x === nextPos.x && card.y === nextPos.y)) return card;
        cardsChanged = true;
        if (!protectedCards.has(card.id)) movedStandalone.push(card.id);
        return { ...card, x: nextPos.x, y: nextPos.y };
      });

      let groupsChanged = false;
      const groups = scene.groups.map(group => {
        const nextFrame = groupUpdates.get(group.id);
        if (
          !nextFrame
          || (group.x === nextFrame.x
            && group.y === nextFrame.y
            && group.width === nextFrame.width
            && group.height === nextFrame.height)
        ) {
          return group;
        }
        groupsChanged = true;
        return { ...group, ...nextFrame };
      });

      if (!cardsChanged && !groupsChanged) return scene;
      let next: BoardScene = {
        ...scene,
        cards: cardsChanged ? cards : scene.cards,
        groups: groupsChanged ? groups : scene.groups,
      };
      if (edit.settleGroups !== false && movedStandalone.length > 0) {
        next = settleMovedCards(next, movedStandalone);
      }
      return next;
    }

    case "clone-cards": {
      if (!edit.items.length) return scene;
      const usedIds = new Set<string>();
      const added: Card[] = [];
      for (const item of edit.items) {
        const source = scene.cards.find(c => c.id === item.id);
        if (
          !source
          || !item.newId
          || !validFinite(item.x)
          || !validFinite(item.y)
          || hasId(scene, item.newId)
          || usedIds.has(item.newId)
        ) {
          continue;
        }
        usedIds.add(item.newId);
        added.push({
          ...source,
          id: item.newId,
          x: clampCameraCoordinate(item.x),
          y: clampCameraCoordinate(item.y),
        });
      }
      if (!added.length) return scene;
      const next: BoardScene = { ...scene, cards: [...scene.cards, ...added] };
      return settleMovedCards(next, added.map(card => card.id));
    }

    case "resize-card": {
      const card = scene.cards.find(c => c.id === edit.id);
      if (
        !card
        || !validFinite(edit.x)
        || !validFinite(edit.y)
        || !validFinite(edit.width)
        || !validFinite(edit.height)
      ) {
        return scene;
      }
      const nextX = clampCameraCoordinate(edit.x);
      const nextY = clampCameraCoordinate(edit.y);
      const nextW = Math.min(CARD_MAX_SIZE, Math.max(CARD_MIN_SIZE, edit.width));
      const nextH = Math.min(CARD_MAX_SIZE, Math.max(CARD_MIN_SIZE, edit.height));
      if (card.x === nextX && card.y === nextY && card.width === nextW && card.height === nextH) {
        return scene;
      }
      const next: BoardScene = {
        ...scene,
        cards: scene.cards.map(c =>
          c.id === edit.id ? { ...c, x: nextX, y: nextY, width: nextW, height: nextH } : c,
        ),
      };
      return settleMovedCards(next, [edit.id]);
    }

    case "recolor-cards": {
      const targetIds = new Set(edit.ids);
      if (!targetIds.size) return scene;
      let changed = false;
      const cards = scene.cards.map(card => {
        if (!targetIds.has(card.id)) return card;
        const nextCard = withColor(card, edit.color);
        if (nextCard !== card) changed = true;
        return nextCard;
      });
      return changed ? { ...scene, cards } : scene;
    }

    case "delete-cards":
      return applyDeleteCards(scene, edit.ids);

    case "create-card": {
      const { card } = edit;
      if (
        !card.id
        || hasId(scene, card.id)
        || !validFinite(card.x)
        || !validFinite(card.y)
        || !validFinite(card.width)
        || !validFinite(card.height)
        || card.width < CARD_MIN_SIZE
        || card.height < CARD_MIN_SIZE
      ) {
        return scene;
      }
      const normalized: Card = {
        ...card,
        x: clampCameraCoordinate(card.x),
        y: clampCameraCoordinate(card.y),
        width: Math.min(CARD_MAX_SIZE, card.width),
        height: Math.min(CARD_MAX_SIZE, card.height),
      };
      const next: BoardScene = { ...scene, cards: [...scene.cards, normalized] };
      return settleMovedCards(next, [normalized.id]);
    }

    case "update-card-content": {
      const card = scene.cards.find(c => c.id === edit.id);
      if (!card) return scene;
      const nextHeight =
        edit.height !== undefined && validFinite(edit.height)
          ? Math.min(CARD_MAX_SIZE, Math.max(CARD_MIN_SIZE, edit.height))
          : card.height;
      const nextTitle = edit.title !== undefined ? edit.title : card.title;
      if (
        (card.content ?? "") === edit.content
        && card.height === nextHeight
        && card.title === nextTitle
      ) {
        return scene;
      }
      return {
        ...scene,
        cards: scene.cards.map(c =>
          c.id === edit.id
            ? {
                ...c,
                content: edit.content,
                height: nextHeight,
                ...(nextTitle !== undefined ? { title: nextTitle } : {}),
              }
            : c,
        ),
      };
    }

    case "update-edge": {
      const existing = scene.edges.find(e => e.id === edit.id);
      if (!existing) return scene;
      let nextEdge: Edge = existing;
      let changed = false;
      if (edit.patch.label !== undefined) {
        const cleaned = cleanLinkLabel(edit.patch.label);
        const prevLabel = existing.label ?? "";
        if (cleaned !== prevLabel) {
          changed = true;
          if (cleaned) {
            nextEdge = { ...nextEdge, label: cleaned };
          } else {
            const rest = { ...nextEdge };
            delete rest.label;
            nextEdge = rest;
          }
        }
      }
      if (edit.patch.color !== undefined) {
        const colored = withColor(nextEdge, edit.patch.color);
        if (colored !== nextEdge) {
          changed = true;
          nextEdge = colored;
        }
      }
      if (edit.patch.arrow !== undefined) {
        const nextArrow = linkArrow(edit.patch.arrow);
        if (nextArrow !== nextEdge.arrow) {
          changed = true;
          nextEdge = { ...nextEdge, arrow: nextArrow };
        }
      }
      if (!changed) return scene;
      return {
        ...scene,
        edges: scene.edges.map(e => (e.id === edit.id ? nextEdge : e)),
      };
    }

    case "reconnect-edge": {
      const existing = scene.edges.find(e => e.id === edit.id);
      if (
        !existing
        || edit.source === edit.target
        || !hasNodeId(scene, edit.source)
        || !hasNodeId(scene, edit.target)
      ) {
        return scene;
      }
      if (
        existing.source === edit.source
        && existing.sourceSide === edit.sourceSide
        && existing.target === edit.target
        && existing.targetSide === edit.targetSide
      ) {
        return scene;
      }
      const duplicate = scene.edges.some(
        e =>
          e.id !== edit.id
          && e.source === edit.source
          && e.target === edit.target
          && e.sourceSide === edit.sourceSide
          && e.targetSide === edit.targetSide,
      );
      if (duplicate) return scene;
      return {
        ...scene,
        edges: scene.edges.map(e =>
          e.id === edit.id
            ? {
                ...e,
                source: edit.source,
                sourceSide: edit.sourceSide,
                target: edit.target,
                targetSide: edit.targetSide,
              }
            : e,
        ),
      };
    }

    case "delete-edges": {
      const remove = new Set(edit.ids);
      if (!remove.size || !scene.edges.some(e => remove.has(e.id))) return scene;
      return {
        ...scene,
        edges: scene.edges.filter(e => !remove.has(e.id)),
      };
    }

    case "create-group": {
      const { group } = edit;
      const cleanedName = cleanGroupName(group.name) || nextGroupName(scene.groups);
      if (!group.id || hasId(scene, group.id) || !validGroupFrame(group)) return scene;
      const pulled = [...new Set(group.nodeIds.filter(id => scene.cards.some(c => c.id === id)))];
      const pulledSet = new Set(pulled);
      const draft = scene.groups.map(existing => {
        const rest = existing.nodeIds.filter(id => !pulledSet.has(id));
        return rest.length === existing.nodeIds.length ? existing : { ...existing, nodeIds: rest };
      });
      const created: Group = {
        ...group,
        name: cleanedName,
        x: clampCameraCoordinate(group.x),
        y: clampCameraCoordinate(group.y),
        nodeIds: pulled,
      };
      return retainValidEdges({
        ...scene,
        groups: keepSurvivingGroups(scene.groups, [...draft, created]),
      });
    }

    case "resize-group": {
      const group = scene.groups.find(g => g.id === edit.id);
      const frame = {
        x: clampCameraCoordinate(edit.x),
        y: clampCameraCoordinate(edit.y),
        width: edit.width,
        height: edit.height,
      };
      if (!group || !validGroupFrame(frame)) return scene;
      const protectedIds = new Set<string>();
      for (const child of collectNestedGroups(scene.groups, edit.id)) protectedIds.add(child.id);
      const resized = scene.groups.map(item => (item.id === edit.id ? { ...item, ...frame } : item));
      for (const child of collectNestedGroups(resized, edit.id)) protectedIds.add(child.id);
      const protectedCards = new Set<string>();
      for (const item of scene.groups) {
        if (!protectedIds.has(item.id)) continue;
        for (const id of item.nodeIds) protectedCards.add(id);
      }
      const inside = scene.cards.flatMap(card =>
        !protectedCards.has(card.id) && rectInsideFrame(frame, card) ? [card.id] : [],
      );
      const insideSet = new Set(inside);
      const nodeIds = [
        ...group.nodeIds.filter(id => insideSet.has(id)),
        ...inside.filter(id => !group.nodeIds.includes(id)),
      ];
      const sameMembers =
        nodeIds.length === group.nodeIds.length
        && nodeIds.every((id, idx) => id === group.nodeIds[idx]);
      const sameFrame =
        group.x === frame.x
        && group.y === frame.y
        && group.width === frame.width
        && group.height === frame.height;
      if (sameMembers && sameFrame) return scene;
      const released = group.nodeIds.filter(id => !nodeIds.includes(id) && !protectedCards.has(id));
      const taken = new Set(nodeIds);
      const draft = scene.groups.map(item => {
        if (item.id === edit.id) return { ...item, ...frame, nodeIds };
        if (protectedIds.has(item.id)) return item;
        const rest = item.nodeIds.filter(id => !taken.has(id));
        return rest.length === item.nodeIds.length ? item : { ...item, nodeIds: rest };
      });
      const kept = keepSurvivingGroups(scene.groups, draft);
      let next = retainValidEdges({ ...scene, groups: kept });
      if (released.length) next = settleMovedCards(next, released);
      return next;
    }

    case "rename-group": {
      const cleaned = cleanGroupName(edit.name);
      if (!cleaned || !scene.groups.some(g => g.id === edit.id && g.name !== cleaned)) return scene;
      return {
        ...scene,
        groups: scene.groups.map(g => (g.id === edit.id ? { ...g, name: cleaned } : g)),
      };
    }

    case "recolor-group": {
      const existing = scene.groups.find(g => g.id === edit.id);
      if (!existing) return scene;
      const nextGroup = withColor(existing, edit.color);
      if (nextGroup === existing) return scene;
      return {
        ...scene,
        groups: scene.groups.map(g => (g.id === edit.id ? nextGroup : g)),
      };
    }

    case "ungroup":
      return applyUngroup(scene, edit.ids);

    case "delete-selection": {
      let next = scene;
      if (edit.edgeIds?.length) {
        const remove = new Set(edit.edgeIds);
        if (next.edges.some(e => remove.has(e.id))) {
          next = { ...next, edges: next.edges.filter(e => !remove.has(e.id)) };
        }
      }
      if (edit.groupIds?.length) {
        next = applyUngroup(next, edit.groupIds);
      }
      if (edit.cardIds?.length) {
        next = applyDeleteCards(next, edit.cardIds);
      }
      return next;
    }
  }
}
