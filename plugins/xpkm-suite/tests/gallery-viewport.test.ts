import assert from "node:assert/strict";
import test from "node:test";
import { GalleryViewport } from "../src/utils/gallery-viewport.ts";

test("rotation recalculates the fit without enlarging small images", () => {
  const v = new GalleryViewport();
  v.width = 1200;
  v.height = 400;
  v.reset(900, 600);
  assert.equal(v.scale, .75);
  v.reset(900, 600, -90);
  assert.equal(v.scale, .5);
  v.reset(1600, 1200, 180);
  assert.equal(v.scale, 1);
});

test("zoom at the cursor or moving midpoint preserves the anchored image point", () => {
  const v = new GalleryViewport();
  v.zoom(2, { x: 30, y: 40 });
  assert.deepEqual([v.x, v.y], [-30, -40]);
  v.zoom(4, { x: 0, y: 10 }, { x: 8, y: 18 });
  assert.deepEqual([v.x, v.y], [-52, -82]);
  v.reset(800, 600);
  assert.deepEqual([v.x, v.y, v.angle, v.scale], [0, 0, 0, 1]);
});

test("oversized and rotated images stay reachable after extreme zoom and pan", () => {
  const v = new GalleryViewport();
  v.width = 2000;
  v.height = 100;
  v.reset(800, 500, 90);
  v.zoom(0);
  assert.equal(v.scale, v.fit / 4);
  v.zoom(1000);
  assert.equal(v.scale, 8);
  v.x = 10000;
  v.y = -10000;
  v.constrain(800, 500);
  assert.deepEqual([v.x, v.y], [752, -8202]);
});
