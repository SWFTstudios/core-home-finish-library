import test from "node:test";
import assert from "node:assert/strict";
import { angleLabel, azimuthFrom, elevationFrom, heightLabel, parseMeta, sideLabel, snapshotCaption } from "../public/js/snapshot-labels.js";

test("azimuth is measured from the product's front, positive to the right", () => {
  const front = 34; // the logo side
  const at = (deg) => [Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)];
  assert.equal(azimuthFrom(...at(34), front), 0);
  assert.equal(azimuthFrom(...at(64), front), 30);
  assert.equal(azimuthFrom(...at(4), front), -30);
  assert.equal(azimuthFrom(...at(214), front), -180);
  assert.equal(azimuthFrom(...at(200), front), 166);
});

test("elevation is degrees above level", () => {
  assert.equal(elevationFrom(1, 0, 0), 0);
  assert.equal(elevationFrom(0, 1, 1), 45);
  assert.equal(elevationFrom(0, -1, 1), -45);
  assert.equal(elevationFrom(0, 0, 0), 0);
});

test("sides and heights in words", () => {
  assert.equal(sideLabel(0), "Front");
  assert.equal(sideLabel(-15), "Front");
  assert.equal(sideLabel(40), "Front-right");
  assert.equal(sideLabel(-90), "Left side");
  assert.equal(sideLabel(140), "Back-right");
  assert.equal(sideLabel(-170), "Back");
  assert.equal(heightLabel(5), "eye level");
  assert.equal(heightLabel(18), "slightly above");
  assert.equal(heightLabel(45), "from above");
  assert.equal(heightLabel(-20), "from below");
});

test("the angle label gives words and exact numbers", () => {
  assert.equal(angleLabel({ azimuth: 32, elevation: 18 }), "Front-right, slightly above (32° right, 18° up)");
  assert.equal(angleLabel({ azimuth: 0, elevation: 0 }), "Front, eye level (0°, level)");
  assert.equal(angleLabel({ azimuth: -95, elevation: -12 }), "Left side, from below (95° left, 12° down)");
  assert.equal(angleLabel(null), null);
});

test("captions list angle, finishes and what's in the picture", () => {
  assert.deepEqual(
    snapshotCaption({
      view: "3d",
      product: "24oz tumbler",
      material: { slug: "stainless_steel", label: "S. Steel" },
      body: { id: "f1", name: "Matte Black" },
      logo: { id: "f2", name: "Gold" },
      graphic: { id: "g1", label: "Laser Etch" },
      camera: { azimuth: 32, elevation: 18 },
    }),
    [
      "Front-right, slightly above (32° right, 18° up)",
      "Body: Matte Black · Logo: Gold · Graphic: Laser Etch",
      "24oz tumbler · S. Steel · 3D view",
    ],
  );
  assert.deepEqual(snapshotCaption({ view: "2d", body: { name: "Brushed" } }), ["Body: Brushed", "2D view"]);
  assert.deepEqual(snapshotCaption(null), []);
});

test("stored details parse safely", () => {
  assert.deepEqual(parseMeta('{"view":"3d"}'), { view: "3d" });
  assert.equal(parseMeta("not json"), null);
  assert.equal(parseMeta("[1,2]"), null);
  assert.deepEqual(parseMeta({ view: "2d" }), { view: "2d" });
});
