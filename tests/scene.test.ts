import { test } from "node:test";
import assert from "node:assert/strict";
import { applyBoardEdit, computeGroupFrame, nextGroupName } from "@quipu/ui";
import {
  GROUP_NESTED_TOP_CLEARANCE,
  computeNestedGroupFrame,
  partitionGroupSelection,
} from "@quipu/ui/engine/board-group-geometry";
import {
  EDGE_NOTE_FONT_SANS,
  EDGE_NOTE_LINE_HEIGHT,
  EDGE_NOTE_PAD_Y,
  layoutEdgeNotePill,
} from "@quipu/ui/engine/scene-store";
import type { BoardScene, Edge } from "../src/types.ts";

const scene: BoardScene = {
  cards: ["a", "b"].map((id, i) => ({
    id,
    kind: "note",
    x: i * 20,
    y: -50,
    width: 10,
    height: 20,
    content: "Read me",
  })),
  groups: [{ id: "g", name: "Group", x: 0, y: -80, width: 80, height: 80, nodeIds: ["a", "b"] }],
  edges: [],
};
const edge: Edge = {
  id: "e",
  source: "a",
  target: "b",
  sourceSide: "right",
  targetSide: "left",
  arrow: "target",
};

test("move and connect preserve the source, content, unrelated fields and group membership", () => {
  const source = { ...scene, title: "Test" };
  const before = JSON.stringify(source);
  const moved = applyBoardEdit(source, { type: "move", id: "a", x: -12.5, y: 93 });
  assert.equal(moved.cards[1], scene.cards[1]);
  const next = applyBoardEdit(moved, { type: "connect", edge });
  assert.deepEqual(JSON.parse(JSON.stringify(next)), {
    ...source,
    cards: [{ ...scene.cards[0], x: -12.5, y: 93 }, scene.cards[1]],
    edges: [edge],
  });
  assert.equal(JSON.stringify(source), before);
  assert.equal(moved.edges.length, 0);
});

test("invalid, missing, self, duplicate and unchanged edits do not create history entries", () => {
  const next = applyBoardEdit(scene, { type: "connect", edge });
  for (const patch of [{ target: "a" }, { source: "missing" }, { id: "other" }, { targetSide: "top" as const }]) {
    assert.equal(applyBoardEdit(next, { type: "connect", edge: { ...edge, ...patch } }), next);
  }
  for (const [id, x] of [["a", NaN], ["a", 0], ["invalid", 50]] as const) {
    assert.equal(applyBoardEdit(scene, { type: "move", id, x, y: -50 }), scene);
  }
});

test("connect supports group endpoints, update-edge edits label/color/arrow, reconnect-edge preserves metadata", () => {
  const withGroupEdge = applyBoardEdit(scene, {
    type: "connect",
    edge: { id: "eg", source: "a", sourceSide: "top", target: "g", targetSide: "bottom", arrow: "target" },
  });
  assert.equal(withGroupEdge.edges.length, 1);

  const styled = applyBoardEdit(withGroupEdge, {
    type: "update-edge",
    id: "eg",
    patch: { label: "  supports\nidea  ", color: "green", arrow: "both" },
  });
  assert.deepEqual(styled.edges[0], {
    id: "eg",
    source: "a",
    sourceSide: "top",
    target: "g",
    targetSide: "bottom",
    label: "supportsidea",
    color: "green",
    arrow: "both",
  });

  // Reset color to default and clear label omits those keys
  const cleared = applyBoardEdit(styled, {
    type: "update-edge",
    id: "eg",
    patch: { label: "   ", color: "default" },
  });
  assert.equal("label" in cleared.edges[0]!, false);
  assert.equal("color" in cleared.edges[0]!, false);
  assert.equal(cleared.edges[0]!.arrow, "both");

  // Reconnect preserves arrow/label/color and rejects self-links
  const reconnected = applyBoardEdit(styled, {
    type: "reconnect-edge",
    id: "eg",
    source: "b",
    sourceSide: "right",
    target: "a",
    targetSide: "left",
  });
  assert.equal(reconnected.edges[0]!.source, "b");
  assert.equal(reconnected.edges[0]!.target, "a");
  assert.equal(reconnected.edges[0]!.color, "green");
  assert.equal(reconnected.edges[0]!.label, "supportsidea");
  assert.equal(
    applyBoardEdit(reconnected, {
      type: "reconnect-edge",
      id: "eg",
      source: "a",
      sourceSide: "left",
      target: "a",
      targetSide: "right",
    }),
    reconnected,
  );
});

test("group lifecycle: create, auto-settle on move, resize claims/releases, rename, recolor, ungroup", () => {
  const base: BoardScene = {
    cards: [
      { id: "c1", kind: "note", x: 100, y: 100, width: 120, height: 80, content: "One" },
      { id: "c2", kind: "note", x: 260, y: 100, width: 120, height: 80, content: "Two" },
      { id: "c3", kind: "text", x: 600, y: 100, width: 120, height: 80, content: "Three" },
    ],
    groups: [],
    edges: [],
  };

  const frame = computeGroupFrame(base.cards, ["c1", "c2"])!;
  assert.deepEqual(frame, { x: 80, y: 80, width: 320, height: 120 });
  assert.equal(nextGroupName(base.groups), "Group 1");

  const grouped = applyBoardEdit(base, {
    type: "create-group",
    group: { id: "g1", name: "Group 1", nodeIds: ["c1", "c2"], ...frame },
  });
  assert.equal(grouped.groups.length, 1);
  assert.deepEqual(grouped.groups[0]!.nodeIds, ["c1", "c2"]);

  // Drag c3 into g1 -> joins g1 automatically
  const settledIn = applyBoardEdit(grouped, {
    type: "move-selection",
    cards: [{ id: "c3", x: 110, y: 105 }],
    settleGroups: true,
  });
  assert.deepEqual(settledIn.groups[0]!.nodeIds, ["c1", "c2", "c3"]);

  // Drag c1 out of g1 -> leaves g1 automatically while g1 stays
  const settledOut = applyBoardEdit(settledIn, {
    type: "move-selection",
    cards: [{ id: "c1", x: 900, y: 900 }],
    settleGroups: true,
  });
  assert.deepEqual(settledOut.groups[0]!.nodeIds, ["c2", "c3"]);

  // Resize g1 to shrink away from c2 -> releases c2
  const resized = applyBoardEdit(settledOut, {
    type: "resize-group",
    id: "g1",
    x: 80,
    y: 80,
    width: 170,
    height: 120,
  });
  assert.deepEqual(resized.groups[0]!.nodeIds, ["c3"]);

  // Rename & recolor group
  const renamed = applyBoardEdit(resized, { type: "rename-group", id: "g1", name: "Cluster A" });
  assert.equal(renamed.groups[0]!.name, "Cluster A");
  const colored = applyBoardEdit(renamed, { type: "recolor-group", id: "g1", color: "blue" });
  assert.equal(colored.groups[0]!.color, "blue");

  // Ungroup removes group frame and preserves all member cards
  const ungrouped = applyBoardEdit(colored, { type: "ungroup", ids: ["g1"] });
  assert.equal(ungrouped.groups.length, 0);
  assert.equal(ungrouped.cards.length, 3);
});

test("create-card, update-card-content, resize-card, recolor-cards, clone-cards, delete-selection", () => {
  const base: BoardScene = {
    cards: [
      { id: "c1", kind: "note", x: 0, y: 0, width: 200, height: 120, content: "Note" },
      { id: "c2", kind: "note", x: 300, y: 0, width: 200, height: 120, content: "Other" },
    ],
    groups: [{ id: "g1", name: "G", x: -20, y: -20, width: 540, height: 160, nodeIds: ["c1", "c2"] }],
    edges: [{ id: "e1", source: "c1", sourceSide: "right", target: "c2", targetSide: "left", arrow: "target" }],
  };

  const created = applyBoardEdit(base, {
    type: "create-card",
    card: { id: "t1", kind: "text", x: 600, y: 0, width: 320, height: 96, content: "" },
  });
  assert.equal(created.cards.length, 3);

  const edited = applyBoardEdit(created, {
    type: "update-card-content",
    id: "t1",
    content: "# Hello\nWorld",
  });
  assert.equal(edited.cards[2]!.content, "# Hello\nWorld");

  const resized = applyBoardEdit(edited, {
    type: "resize-card",
    id: "t1",
    x: 600,
    y: 0,
    width: 400,
    height: 150,
  });
  assert.equal(resized.cards[2]!.width, 400);
  assert.equal(resized.cards[2]!.height, 150);

  const recolored = applyBoardEdit(resized, {
    type: "recolor-cards",
    ids: ["c1", "t1"],
    color: "rose",
  });
  assert.equal(recolored.cards[0]!.color, "rose");
  assert.equal(recolored.cards[1]!.color, undefined);
  assert.equal(recolored.cards[2]!.color, "rose");

  const cloned = applyBoardEdit(recolored, {
    type: "clone-cards",
    items: [{ id: "t1", newId: "t2", x: 630, y: 30 }],
  });
  assert.equal(cloned.cards.length, 4);
  assert.equal(cloned.cards[3]!.color, "rose");

  // Delete selection: ungroup g1 (keeps c2), delete c1 (drops e1), delete t2
  const deleted = applyBoardEdit(cloned, {
    type: "delete-selection",
    cardIds: ["c1", "t2"],
    groupIds: ["g1"],
  });
  assert.deepEqual(deleted.cards.map(c => c.id), ["c2", "t1"]);
  assert.equal(deleted.groups.length, 0);
  assert.equal(deleted.edges.length, 0);
});

test("partitionGroupSelection and create-group preserve selected groups as nested children", () => {
  const base: BoardScene = {
    cards: [
      { id: "c1", kind: "note", x: 100, y: 100, width: 120, height: 80, content: "One" },
      { id: "c2", kind: "note", x: 260, y: 100, width: 120, height: 80, content: "Two" },
      { id: "ext", kind: "text", x: 520, y: 100, width: 120, height: 80, content: "Outside" },
    ],
    groups: [
      { id: "g1", name: "Inner", x: 80, y: 80, width: 320, height: 120, nodeIds: ["c1", "c2"], color: "blue" },
    ],
    edges: [
      { id: "ge", source: "g1", sourceSide: "right", target: "ext", targetSide: "left", arrow: "target" },
    ],
  };

  // 1. Group G + external card (even when G's member cards are also in selectedCardIds)
  const part1 = partitionGroupSelection(base.groups, ["c1", "c2", "ext"], ["g1"]);
  assert.deepEqual(part1, {
    rootGroupIds: ["g1"],
    protectedGroupIds: ["g1"],
    protectedCardIds: ["c1", "c2"],
    directCardIds: ["ext"],
    topLevelCount: 2,
  });
  const outerFrame = computeGroupFrame(
    base.cards,
    [...part1.directCardIds, ...part1.protectedCardIds],
    base.groups,
    part1.protectedGroupIds,
  )!;
  assert.equal(outerFrame.y, 80 - GROUP_NESTED_TOP_CLEARANCE - 20);
  assert.equal(outerFrame.x, 60);
  const nested = applyBoardEdit(base, {
    type: "create-group",
    group: { id: "outer", name: "Outer", nodeIds: part1.directCardIds, ...outerFrame },
  });
  assert.deepEqual(nested.groups.map(g => g.id), ["g1", "outer"]);
  assert.deepEqual(nested.groups.find(g => g.id === "g1"), base.groups[0]);
  assert.deepEqual(nested.groups.find(g => g.id === "outer")?.nodeIds, ["ext"]);
  assert.deepEqual(nested.edges, base.edges);

  // 2. Two groups (non-empty and empty) with no standalone cards
  const twoGroups: BoardScene = {
    cards: [
      { id: "a", kind: "note", x: 20, y: 20, width: 100, height: 80, content: "A" },
    ],
    groups: [
      { id: "g1", name: "G1", x: 0, y: 0, width: 140, height: 120, nodeIds: ["a"] },
      { id: "g2", name: "G2", x: 240, y: 0, width: 140, height: 120, nodeIds: [] },
    ],
    edges: [],
  };
  const part2 = partitionGroupSelection(twoGroups.groups, ["a"], ["g1", "g2"]);
  assert.deepEqual(part2.rootGroupIds, ["g1", "g2"]);
  assert.deepEqual(part2.directCardIds, []);
  assert.equal(part2.topLevelCount, 2);
  const frame2 = computeGroupFrame(twoGroups.cards, part2.protectedCardIds, twoGroups.groups, part2.protectedGroupIds)!;
  const wrappedTwo = applyBoardEdit(twoGroups, {
    type: "create-group",
    group: { id: "wrap", name: "Wrap", nodeIds: part2.directCardIds, ...frame2 },
  });
  assert.deepEqual(wrappedTwo.groups.map(g => g.id), ["g1", "g2", "wrap"]);
  assert.deepEqual(wrappedTwo.groups.find(g => g.id === "wrap")?.nodeIds, []);
  assert.deepEqual(wrappedTwo.groups.find(g => g.id === "g1")?.nodeIds, ["a"]);

  // 2b. Two empty groups with no standalone cards
  const twoEmpty: BoardScene = {
    cards: [],
    groups: [
      { id: "e1", name: "E1", x: 0, y: 0, width: 100, height: 100, nodeIds: [] },
      { id: "e2", name: "E2", x: 200, y: 0, width: 100, height: 100, nodeIds: [] },
    ],
    edges: [],
  };
  const frameEmpty = computeNestedGroupFrame([], twoEmpty.groups, 20)!;
  const wrappedEmpty = applyBoardEdit(twoEmpty, {
    type: "create-group",
    group: { id: "ewrap", name: "Empty Wrap", nodeIds: [], ...frameEmpty },
  });
  assert.deepEqual(wrappedEmpty.groups.map(g => g.id), ["e1", "e2", "ewrap"]);

  // 3. Empty group + 1 standalone card
  const emptyPlusCard: BoardScene = {
    cards: [{ id: "solo", kind: "note", x: 300, y: 20, width: 100, height: 80, content: "Solo" }],
    groups: [{ id: "empty", name: "Empty", x: 0, y: 0, width: 120, height: 100, nodeIds: [] }],
    edges: [],
  };
  const part3 = partitionGroupSelection(emptyPlusCard.groups, ["solo"], ["empty"]);
  assert.equal(part3.topLevelCount, 2);
  assert.deepEqual(part3.directCardIds, ["solo"]);
  const frame3 = computeGroupFrame(emptyPlusCard.cards, part3.directCardIds, emptyPlusCard.groups, part3.protectedGroupIds)!;
  const wrapped3 = applyBoardEdit(emptyPlusCard, {
    type: "create-group",
    group: { id: "w3", name: "W3", nodeIds: part3.directCardIds, ...frame3 },
  });
  assert.deepEqual(wrapped3.groups.map(g => g.id), ["empty", "w3"]);
  assert.deepEqual(wrapped3.groups.find(g => g.id === "w3")?.nodeIds, ["solo"]);

  // 4. Single group containing a nested group + its cards only -> topLevelCount === 1
  const multiLevel: BoardScene = {
    cards: [
      { id: "inCard", kind: "note", x: 100, y: 100, width: 100, height: 80, content: "In" },
      { id: "midCard", kind: "note", x: 240, y: 100, width: 100, height: 80, content: "Mid" },
      { id: "outside", kind: "note", x: 520, y: 100, width: 100, height: 80, content: "Out" },
    ],
    groups: [
      { id: "gOuter", name: "Outer", x: 40, y: 40, width: 340, height: 180, nodeIds: ["midCard"] },
      { id: "gInner", name: "Inner", x: 80, y: 80, width: 140, height: 120, nodeIds: ["inCard"] },
    ],
    edges: [],
  };
  const part4 = partitionGroupSelection(multiLevel.groups, ["inCard", "midCard"], ["gOuter", "gInner"]);
  assert.deepEqual(part4.rootGroupIds, ["gOuter"]);
  assert.deepEqual(part4.directCardIds, []);
  assert.equal(part4.topLevelCount, 1);

  // 5. Selecting gOuter (containing gInner) + external card preserves both inner groups
  const part5 = partitionGroupSelection(multiLevel.groups, ["inCard", "midCard", "outside"], ["gOuter"]);
  assert.deepEqual(part5.rootGroupIds, ["gOuter"]);
  assert.deepEqual(part5.protectedGroupIds, ["gOuter", "gInner"]);
  assert.deepEqual(part5.protectedCardIds, ["midCard", "inCard"]);
  assert.deepEqual(part5.directCardIds, ["outside"]);
  assert.equal(part5.topLevelCount, 2);
  const frame5 = computeGroupFrame(
    multiLevel.cards,
    [...part5.directCardIds, ...part5.protectedCardIds],
    multiLevel.groups,
    part5.protectedGroupIds,
  )!;
  const wrapped5 = applyBoardEdit(multiLevel, {
    type: "create-group",
    group: { id: "gSuper", name: "Super", nodeIds: part5.directCardIds, ...frame5 },
  });
  assert.deepEqual(wrapped5.groups.map(g => g.id), ["gOuter", "gInner", "gSuper"]);
  assert.deepEqual(wrapped5.groups.find(g => g.id === "gOuter")?.nodeIds, ["midCard"]);
  assert.deepEqual(wrapped5.groups.find(g => g.id === "gInner")?.nodeIds, ["inCard"]);
  assert.deepEqual(wrapped5.groups.find(g => g.id === "gSuper")?.nodeIds, ["outside"]);
});

test("edge note pill font stack and layout dimensions stay aligned", () => {
  assert.match(EDGE_NOTE_FONT_SANS, /PingFang SC/);
  assert.match(EDGE_NOTE_FONT_SANS, /Hiragino Sans GB/);

  const single = layoutEdgeNotePill("降低成本", { x: 100, y: 100 }, 1);
  assert.ok(single);
  assert.equal(single.lines.length, 1);
  assert.equal(single.rect.height, EDGE_NOTE_LINE_HEIGHT + EDGE_NOTE_PAD_Y * 2);

  const multi = layoutEdgeNotePill("连".repeat(30), { x: 100, y: 100 }, 1);
  assert.ok(multi);
  assert.ok(multi.lines.length >= 2);
  assert.equal(multi.rect.height, multi.lines.length * EDGE_NOTE_LINE_HEIGHT + EDGE_NOTE_PAD_Y * 2);
});
