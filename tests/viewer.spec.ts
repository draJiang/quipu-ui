import { test, expect, type Page, type Locator } from "@playwright/test";
import { readFile } from "node:fs/promises";
import type { BoardScene } from "../src/types";

const card = (page: Page, id: string) => page.locator(`[data-quipu-card="${id}"]`);
const tool = (page: Page, title: string) => page.getByTitle(title, { exact: true });
async function exported(page: Page): Promise<BoardScene> {
  const event = page.waitForEvent("download");
  await tool(page, "Download JSON").click();
  const download = await event;
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  return JSON.parse(await readFile(await download.path(), "utf8"));
}
async function center(node: Locator) {
  const b = (await node.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}
async function move(page: Page, node: Locator, dx: number, dy: number, cancel = false) {
  const p = await center(node);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + dx, p.y + dy, { steps: 6 });
  if (cancel) await page.keyboard.press("Escape");
  await page.mouse.up();
}
async function link(page: Page, cancel = false) {
  const node = card(page, "wave");
  await node.hover();
  const port = node.locator("[data-port=bottom]");
  await expect(port).toHaveCSS("opacity", "1");
  const from = await center(port);
  const b = (await card(page, "experiment").boundingBox())!;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + 6, { steps: 6 });
  if (cancel) await page.keyboard.press("Escape");
  await page.mouse.up();
}

test("moves in world coordinates at non-unit zoom, connects, undoes and downloads only completed edits", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".q-node")).toHaveCount(6);
  const original = await exported(page);
  await tool(page, "Zoom out").click();
  const note = card(page, "note");
  const scale = (await note.boundingBox())!.width / original.cards[0]!.width;
  expect(scale).toBeLessThan(1);
  await move(page, note, 50, 32);
  const moved = await exported(page);
  expect(moved.cards[0]!.x).toBeCloseTo(50 / scale, 1);
  expect(moved.cards[0]!.y).toBeCloseTo(15 + 32 / scale, 1);
  expect(moved.edges).toEqual(original.edges);
  await link(page);
  const connected = await exported(page);
  expect(connected.edges).toHaveLength(original.edges.length + 1);
  expect(connected.edges.at(-1)).toMatchObject({ source: "wave", target: "experiment",
    sourceSide: "bottom", targetSide: "top", arrow: "target" });
  expect(connected.cards).toEqual(moved.cards);
  await link(page);
  await tool(page, "Undo").click();
  expect(await exported(page)).toEqual(moved);
  await tool(page, "Redo").click();
  expect(await exported(page)).toEqual(connected);
  await tool(page, "Reset changes").click();
  expect(await exported(page)).toEqual(original);
});

test("Escape, background drops, pointer cancellation and viewport gestures leave the scene clean", async ({ page }) => {
  await page.goto("/");
  const node = card(page, "wave");
  await node.waitFor();
  const p = await center(node);
  await move(page, node, 80, 30, true);
  expect(await center(node)).toEqual(p);
  await link(page, true);
  await node.hover();
  // Drop in the gap above the next card, outside the edge auto-pan zone.
  await move(page, node.locator("[data-port=bottom]"), 0, 37);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 100, p.y);
  await page.locator(".q-board").dispatchEvent("pointercancel", { pointerId: 1 });
  await page.mouse.up();
  expect(await center(node)).toEqual(p);
  await page.mouse.move(15, 125);
  await page.mouse.down();
  await page.mouse.move(75, 160);
  await page.mouse.up();
  expect((await center(node)).x).toBeCloseTo(p.x + 60);
  await tool(page, "Fit board").click();
  await expect(tool(page, "Undo")).toBeDisabled();
  expect(await center(node)).toEqual(p);
});

test("browse-only mode isolates the layout, text and theme from the host", async ({ page }) => {
  await page.goto("/?readonly");
  const note = card(page, "note");
  await expect(note.locator("mark")).toHaveText("air pressure");
  await expect(page.locator(".q-port")).toHaveCount(0);
  const before = await exported(page);
  await move(page, note, 50, 35);
  await note.click();
  await expect(note).toHaveClass(/q-active/);
  await page.keyboard.press("Escape");
  await tool(page, "Switch theme").click();
  await expect(note.locator(".q-frame")).toHaveCSS("background-color", "rgb(23, 23, 23)");
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).toBe("visible");
  expect(await exported(page)).toEqual(before);
});

test("keyboard entry points can move and connect without dragging", async ({ page }) => {
  await page.goto("/");
  await card(page, "note").press("Shift+ArrowRight");
  await card(page, "wave").locator("[data-port=bottom]").press("Enter");
  await card(page, "experiment").locator("[data-port=top]").press("Enter");
  const result = await exported(page);
  expect(result.cards[0]!.x).toBe(10);
  expect(result.edges.at(-1)).toMatchObject({ source: "wave", target: "experiment" });
});

test.describe("touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("taps open a readable card or connect a pair without changing the original", async ({ page }) => {
    await page.goto("/");
    await card(page, "note").tap();
    await expect(page.locator(".q-reader h1")).toHaveText("Sound waves");
    await page.getByText("Back to board").tap();
    await page.getByText("Connect cards").tap();
    await card(page, "wave").tap();
    await card(page, "experiment").tap();
    const result = await exported(page);
    expect(result.edges.at(-1)).toMatchObject({ source: "wave", target: "experiment", sourceSide: "bottom", targetSide: "top" });
    expect(result.cards[0]!.x).toBe(0);
  });
});

test("150-card view culls DOM on zoom without dropping hidden cards from the download", async ({ page }) => {
  const cards = Array.from({ length: 150 }, (_, index) => ({
    id: String(index), kind: "note", x: (index % 15) * 330, y: Math.floor(index / 15) * 220,
    width: 300, height: 200, title: "Note " + index,
    content: "A **bold** word.\n\n- [x] Read\n\n| A | B |\n| --- | --- |\n| 1 | 2 |",
  }));
  await page.route("**/example.ts*", route => route.fulfill({ contentType: "text/javascript",
    body: "export const initial = " + JSON.stringify({ cards, groups: [], edges: [] }) }));
  await page.goto("/");
  await expect(page.locator(".q-node")).toHaveCount(150);
  await expect(page.locator(".q-node table")).toHaveCount(150);
  for (let i = 0; i < 5; i++) await tool(page, "Zoom in").click();
  await expect.poll(() => page.locator(".q-node").count()).toBeLessThan(60);
  expect(await page.locator(".q-node").count()).toBeGreaterThan(0);
  expect((await exported(page)).cards).toEqual(cards);
});

test("live snap, Shift lock and Control override use the actual overlay and exported geometry", async ({ page }) => {
  await page.goto("/");
  const node = card(page, "note");
  const p = await center(node);
  const overlay = page.locator("canvas[data-board-layer=overlay]");
  const ink = () => overlay.evaluate((canvas: HTMLCanvasElement) => {
    const data = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data;
    let painted = 0;
    // Group titles also paint on this layer. Count only the blue alignment ink.
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! > 15 && data[i]! < 30 && data[i + 2]! > 160) painted++;
    }
    return painted;
  });
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 4, p.y + 60, { steps: 4 });
  await expect.poll(ink).toBeGreaterThan(50);
  expect((await center(node)).x).toBeCloseTo(p.x, 1);
  await page.keyboard.down("Control");
  await expect.poll(ink).toBe(0);
  expect((await center(node)).x).toBeCloseTo(p.x + 4, 1);
  await page.keyboard.down("Shift");
  await expect.poll(async () => (await center(node)).x).toBeCloseTo(p.x, 1);
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");
  await expect.poll(ink).toBeGreaterThan(50);
  await page.mouse.up();
  await expect.poll(ink).toBe(0);
  const moved = (await exported(page)).cards[0]!;
  expect(moved.x).toBe(0);
  expect(moved.y).toBeGreaterThan(15);
});

test("Alt drag leaves the original and links in place, cancels or commits a single new id", async ({ page }) => {
  await page.goto("/");
  const node = card(page, "note");
  const before = await exported(page);
  const p = await center(node);
  for (const cancel of [true, false]) {
    await page.keyboard.down("Alt");
    await page.mouse.move(p.x, p.y);
    await page.mouse.down();
    await page.mouse.move(p.x + 85, p.y + 50, { steps: 5 });
    await page.keyboard.up("Alt");
    await expect(page.locator(".q-ghost")).toBeVisible();
    expect(await center(node)).toEqual(p);
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(page.locator(".q-ghost")).toHaveCount(0);
    if (cancel) expect(await exported(page)).toEqual(before);
  }
  const after = await exported(page);
  expect(after.cards.slice(0, -1)).toEqual(before.cards);
  expect(after.edges).toEqual(before.edges);
  const clone = after.cards.at(-1)!;
  expect(clone.content).toBe(before.cards[0]!.content);
  expect(clone.id).not.toBe(before.cards[0]!.id);
  expect(clone.x).toBeGreaterThan(before.cards[0]!.x);
  await tool(page, "Undo").click();
  expect(await exported(page)).toEqual(before);
});

test("holding a link at the edge pans the view, Escape stops it without an edit", async ({ page }) => {
  await page.goto("/");
  const node = card(page, "wave");
  await node.hover();
  const p = await center(node.locator("[data-port=bottom]"));
  const start = await center(node);
  const box = (await page.locator(".q-board").boundingBox())!;
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 5, p.y, { steps: 4 });
  await expect.poll(async () => (await center(node)).x).toBeLessThan(start.x - 15);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(tool(page, "Undo")).toBeDisabled();
  await tool(page, "Fit board").click();
  expect(await center(node)).toEqual(start);
});
