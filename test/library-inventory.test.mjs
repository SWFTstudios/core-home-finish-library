import test from "node:test";
import assert from "node:assert/strict";
import {
  buildInventory,
  classifyFile,
  detectMaterial,
  isIgnored,
  matchFinish,
  redactPath,
  sensitivity,
  textureRole,
} from "../scripts/lib/library-inventory.mjs";

const FINISHES = [
  { slug: "ceramic-matte-glaze", name: "Matte Glaze", materialSlug: "ceramic" },
  { slug: "high-gloss", name: "High Gloss", materialSlug: "stainless_steel" },
  { slug: "semi-matte-metallic", name: "Semi-Matte Metallic", materialSlug: "stainless_steel" },
  { slug: "glass-metal-plating", name: "Metal Plating", materialSlug: "glass" },
];

test("SOLIDWORKS and Visualize files are recognised by extension", () => {
  assert.equal(classifyFile("Mug/Mug.SLDPRT").kind, "solidworks_part");
  assert.equal(classifyFile("Mug/Mug Assembly.sldasm").kind, "solidworks_assembly");
  assert.equal(classifyFile("Visualize/Mug.svpj").kind, "visualize_project");
  assert.equal(classifyFile("Visualize/Mug.svpp").kind, "visualize_package");
  assert.equal(classifyFile("Visualize/Matte Glaze.svap").kind, "visualize_appearance");
  assert.equal(classifyFile("Visualize/Studio.svenv").kind, "visualize_environment");
  assert.equal(classifyFile("Lighting/studio_small_4k.exr").kind, "hdri");
  assert.equal(classifyFile("Export/mug.glb").kind, "model_web");
  assert.equal(classifyFile("Scans/Leather.axf").kind, "material_scan");
});

test("images with a channel suffix are texture maps; others are renders", () => {
  assert.deepEqual(
    [textureRole("matte_glaze_BaseColor"), textureRole("matte_glaze_roughness_4k"), textureRole("speckle-Normal")],
    ["baseColor", "roughness", "normal"],
  );
  assert.equal(classifyFile("Ceramic/Matte Glaze_roughness.png").kind, "texture_map");
  assert.equal(classifyFile("Ceramic/Matte Glaze hero.jpg").kind, "image");
  assert.equal(matchFinish("Ceramic/Matte Glaze_base_colour.png", "ceramic", FINISHES), "ceramic-matte-glaze");
  // A single word is a name, not a suffix.
  assert.equal(textureRole("normal"), null);
});

test("a render named after a finish ending in a map word stays a render", () => {
  assert.equal(classifyFile("Steel/Semi-Matte Metallic.png", FINISHES).kind, "image");
  assert.equal(classifyFile("Steel/Semi-Matte Metallic.png").kind, "texture_map", "without the catalog it cannot tell");
});

test("material comes from the deepest folder, then the file name", () => {
  assert.equal(detectMaterial("Finish Library/Ceramic/Mug/matte.png"), "ceramic");
  assert.equal(detectMaterial("Finish Library/Stainless Steel/Renders/a.png"), "stainless_steel");
  assert.equal(detectMaterial("Library/S. Steel/a.png"), "stainless_steel");
  assert.equal(detectMaterial("Library/SS/a.png"), "stainless_steel");
  assert.equal(detectMaterial("Glass/Plastic lids/lid.sldprt"), "plastic");
  assert.equal(detectMaterial("Renders/glass_cold_cup.png"), "glass");
  assert.equal(detectMaterial("Renders/hero.png"), null);
});

test("finishes match exactly, with map suffixes and view words removed", () => {
  assert.equal(matchFinish("Ceramic/Matte Glaze.svap", "ceramic", FINISHES), "ceramic-matte-glaze");
  assert.equal(matchFinish("Ceramic/ceramic-matte-glaze.png", "ceramic", FINISHES), "ceramic-matte-glaze");
  assert.equal(matchFinish("Ceramic/Matte_Glaze_Roughness_2k.png", "ceramic", FINISHES), "ceramic-matte-glaze");
  assert.equal(matchFinish("Steel/High Gloss front.jpg", "stainless_steel", FINISHES), "high-gloss");
  assert.equal(matchFinish("Glass/Metal Plating_Normal.png", "glass", FINISHES), "glass-metal-plating");
  // Wrong material or near-miss names are left for a human.
  assert.equal(matchFinish("Glass/Matte Glaze.png", "glass", FINISHES), null);
  assert.equal(matchFinish("Ceramic/Matte Glaze v2 final.png", "ceramic", FINISHES), null);
});

test("system clutter is skipped", () => {
  for (const p of ["a/.DS_Store", "a/Thumbs.db", "a/~$sheet.xlsx", "a/._mug.png", "__MACOSX/a.png", ".git/config"]) {
    assert.ok(isIgnored(p), p);
  }
  assert.ok(!isIgnored("Ceramic/Matte Glaze.png"));
});

test("inventory totals, groups and per-finish coverage", () => {
  const inv = buildInventory(
    [
      { path: "Ceramic/Matte Glaze.svap", size: 10 },
      { path: "Ceramic/Matte Glaze_normal.png", size: 20 },
      { path: "Ceramic/Mug.SLDPRT", size: 30 },
      { path: "Steel/Unknown Finish.svap", size: 5 },
      { path: "Lighting/studio.hdr", size: 40 },
      { path: "Ceramic/.DS_Store", size: 1 },
    ],
    FINISHES,
  );
  assert.deepEqual(inv.totals, { files: 5, bytes: 105, ignored: 1 });
  assert.equal(inv.byGroup["Visualize"].files, 2);
  assert.equal(inv.byGroup["HDRI lighting"].files, 1);
  assert.deepEqual(inv.byMaterial, { ceramic: 3, unsorted: 1, stainless_steel: 1 });
  assert.equal(inv.finishCoverage.ceramic.withAssets, 1);
  assert.deepEqual(inv.finishCoverage.stainless_steel.missing, ["high-gloss", "semi-matte-metallic"]);
  assert.deepEqual(inv.unmatchedAppearances, ["Steel/Unknown Finish.svap"]);
  assert.equal(inv.files.find((f) => f.path.endsWith("_normal.png")).finish, "ceramic-matte-glaze");
});

test("client names are redacted and client documents are tagged", () => {
  assert.equal(
    redactPath("!!_Graphics_CheatSheet/Graphics_CheatSheet_SBX_260902.xlsx"),
    "!!_Graphics_CheatSheet/Graphics_CheatSheet_[client]_260902.xlsx",
  );
  assert.equal(redactPath("Ceramic/Support_documents/Starbucks past briefs/a.pdf"), "Ceramic/Support_documents/[client] past briefs/a.pdf");
  assert.equal(sensitivity("Ceramic/Support_documents/Starbucks/a.pdf"), "client");
  assert.equal(sensitivity("Ceramic/Support_documents/Past briefs/a.pdf"), "client");
  assert.equal(sensitivity("Ceramic/Finish_Library_Ceramic_260922.xlsx"), "internal");
  // "sbx" only as a whole word
  assert.equal(redactPath("Glass/sbxtra.png"), "Glass/sbxtra.png");

  const inv = buildInventory([{ path: "Ceramic/Starbucks brief.pdf", size: 1 }], FINISHES);
  assert.equal(inv.files[0].path, "Ceramic/[client] brief.pdf");
  assert.deepEqual(inv.bySensitivity, { client: 1 });
  assert.ok(!JSON.stringify(inv).toLowerCase().includes("starbucks"));
});

test("silicone is recognised even though it is not a catalog material yet", () => {
  assert.equal(detectMaterial("Silicone/Artwork application.boxnote"), "silicone");
});
