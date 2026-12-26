import { test } from "node:test";
import assert from "node:assert/strict";
import { applyBoardEdit, computeGroupFrame, nextGroupName } from "@quipu/ui";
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
