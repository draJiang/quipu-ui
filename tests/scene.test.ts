import { test } from "node:test";
import assert from "node:assert/strict";
import { applyBoardEdit } from "@quipu/ui";
import type { BoardScene, Edge } from "../src/types.ts";

const scene: BoardScene = {
  cards: ["a", "b"].map((id, i) => ({ id, kind: "note", x: i * 20, y: -50, width: 10, height: 20, content: "Read me" })),
  groups: [{ id: "g", name: "Group", x: 0, y: -80, width: 80, height: 80, nodeIds: ["a", "b"] }],
  edges: [],
};
const edge: Edge = { id: "e", source: "a", target: "b", sourceSide: "right", targetSide: "left", arrow: "target" };

test("move and connect preserve the source, content, unrelated fields and group membership", () => {
  const source = { ...scene, title: "Test" };
  const before = JSON.stringify(source);
  const moved = applyBoardEdit(source, { type: "move", id: "a", x: -12.5, y: 93 });
  assert.equal(moved.cards[1], scene.cards[1]);
  const next = applyBoardEdit(moved, { type: "connect", edge });
  assert.deepEqual(JSON.parse(JSON.stringify(next)), {
    ...source, cards: [{ ...scene.cards[0], x: -12.5, y: 93 }, scene.cards[1]], edges: [edge],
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
