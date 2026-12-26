import { test } from "node:test";
import assert from "node:assert/strict";
import { DragResolver } from "@quipu/ui/engine/drag";
import { BoardSceneStore } from "@quipu/ui/engine/scene-store";
import { centerWorldRect, clampCameraCoordinate, clampZoom } from "@quipu/ui/engine/camera";

test("equal gaps and edge alignment use screen-space tolerance at different zooms", () => {
  const cards = [100, 460, 280].map((x, i) => ({
    id: String(i), x, y: i === 2 ? 360 : 120, width: 140, height: 90,
    minWidth: 80, minHeight: 60, kind: "note" as const,
  }));
  const resolver = new DragResolver(new BoardSceneStore({ cards, edges: [], groups: [] }));
  const origins = { origins: new Map([["2", cards[2]!]]), groupOrigins: new Map(),
    startWorld: { x: 280, y: 360 }, altClone: false };
  for (const zoom of [.5, 1, 2]) {
    const camera = { x: 0, y: 0, zoom };
    const input = { screen: { x: 280 * zoom + 3, y: 120 * zoom + 3 },
      shiftKey: false, ctrlKey: false, metaKey: false };
    const result = resolver.resolveCardDragDelta(origins, input, camera, true);
    assert.equal(result.dx, 0);
    assert.equal(result.dy, -240);
    assert.ok(result.guides?.lines.length);
    assert.ok(result.guides.spacings.length >= 2);
    const manual = resolver.resolveCardDragDelta(origins, { ...input, metaKey: true }, camera, true);
    assert.equal(manual.dx, 3 / zoom);
    assert.equal(manual.guides, null);
    assert.deepEqual(resolver.resolveCardDragDelta(origins, input, camera, false), manual);
  }
});

test("viewport bounds continue to clamp invalid and out-of-range values", () => {
  assert.deepEqual([0, .01, 2.5, Infinity].map(z => clampZoom(z)), [1, .1, 2, 1]);
  assert.deepEqual([-1e9, NaN, 1e9].map(x => clampCameraCoordinate(x)), [-1e7, 0, 1e7]);
});

test("centerWorldRect preserves zoom when card fits and zooms out only on overflow", () => {
  const fitCam = centerWorldRect(
    { x: 0, y: 0, zoom: 0.9 },
    { x: 100, y: 200, width: 320, height: 220 },
    { width: 800, height: 600 },
    32,
  );
  assert.equal(fitCam.zoom, 0.9);
  assert.equal(fitCam.x, 400 - (100 + 160) * 0.9);
  assert.equal(fitCam.y, 300 - (200 + 110) * 0.9);

  const overflowCam = centerWorldRect(
    { x: 0, y: 0, zoom: 1.2 },
    { x: 0, y: 0, width: 600, height: 500 },
    { width: 400, height: 364 },
    32,
  );
  // Usable size: 336 x 300 -> zoom = min(1.2, 336/600=0.56, 300/500=0.6) = 0.56
  assert.ok(Math.abs(overflowCam.zoom - 0.56) < 1e-6);
  assert.ok(Math.abs(overflowCam.x - (200 - 300 * 0.56)) < 1e-6);
  assert.ok(Math.abs(overflowCam.y - (182 - 250 * 0.56)) < 1e-6);
});
