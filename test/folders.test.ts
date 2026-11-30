import test from "node:test";
import assert from "node:assert/strict";
import { MAX_FOLDER_NAME, cleanFolderItem, cleanFolderName } from "../src/folders.ts";

test("folder names are trimmed, collapsed and required", () => {
  assert.deepEqual(cleanFolderName("  Kitchen   refresh "), { value: "Kitchen refresh" });
  assert.ok(cleanFolderName("   ").error);
  assert.ok(cleanFolderName(42).error);
  assert.ok(cleanFolderName("x".repeat(MAX_FOLDER_NAME + 1)).error);
  assert.equal(cleanFolderName("x".repeat(MAX_FOLDER_NAME)).error, undefined);
});

test("a saved look needs a material and a body finish", () => {
  assert.ok(cleanFolderItem(null).error);
  assert.ok(cleanFolderItem({ finish_id: "f1" }).error);
  assert.ok(cleanFolderItem({ material_slug: "stainless_steel" }).error);
  assert.deepEqual(cleanFolderItem({ material_slug: "stainless_steel", finish_id: "f1" }).value, {
    material_slug: "stainless_steel",
    finish_id: "f1",
    logo_finish_id: null,
    graphic_id: null,
    notes: null,
  });
});

test("a logo that follows the body is stored as no separate logo finish", () => {
  const { value } = cleanFolderItem({
    material_slug: "stainless_steel",
    finish_id: "f1",
    logo_finish_id: "f1",
    graphic_id: "g1",
    notes: "  check in daylight ",
  });
  assert.equal(value?.logo_finish_id, null);
  assert.equal(value?.graphic_id, "g1");
  assert.equal(value?.notes, "check in daylight");
});

test("ids and notes must be strings", () => {
  assert.ok(cleanFolderItem({ material_slug: "m", finish_id: "f", logo_finish_id: 3 }).error);
  assert.ok(cleanFolderItem({ material_slug: "m", finish_id: "f", notes: ["x"] }).error);
  assert.ok(cleanFolderItem({ material_slug: "m", finish_id: "f", notes: "x".repeat(1001) }).error);
});
