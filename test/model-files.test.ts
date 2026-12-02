import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanModelName,
  cleanScene,
  detectModelFile,
  modelServeHeaders,
  pickEntry,
  safeModelPath,
} from "../src/model-files.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const glb = () => new Uint8Array([...enc("glTF"), 2, 0, 0, 0, 20, 0, 0, 0]);

test("model files are recognised by their bytes, not only their extension", () => {
  assert.equal(detectModelFile(glb(), "Mug.glb")?.model, "glb");
  assert.equal(detectModelFile(new Uint8Array([...enc("glTF"), 1, 0, 0, 0]), "old.glb"), null, "glTF 1.0 is refused");
  assert.equal(detectModelFile(enc('{"asset":{"version":"2.0"},"scenes":[]}'), "Mug.gltf")?.model, "gltf");
  assert.equal(detectModelFile(enc('{"hello":1}'), "fake.gltf"), null);
  assert.equal(detectModelFile(enc("# Blender OBJ\nv 0 0 0\n"), "mug.obj")?.model, "obj");
  assert.equal(detectModelFile(enc("<!doctype html><script>alert(1)</script>"), "mug.obj"), null, "HTML renamed .obj");
  assert.equal(detectModelFile(enc("solid mug\nfacet normal 0 0 1\n"), "mug.stl")?.model, "stl");
  assert.equal(detectModelFile(new Uint8Array(84), "binary.stl")?.model, "stl");
  assert.equal(detectModelFile(enc("ply\nformat ascii 1.0\n"), "scan.ply")?.model, "ply");
  assert.equal(detectModelFile(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2]), "mug.usdz")?.model, "usdz");
  assert.equal(detectModelFile(enc("Kaydara FBX Binary  \0"), "mug.fbx")?.model, "fbx");
  assert.equal(detectModelFile(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "tex/base.png")?.ext, "png");
  assert.equal(detectModelFile(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "tex/base.png"), null, "a JPEG named .png");
  assert.equal(detectModelFile(new Uint8Array([1, 2, 3]), "Mug.bin")?.ext, "bin");
  assert.equal(detectModelFile(enc("anything"), "Mug.step"), null, "STEP is not opened in the browser");
  assert.equal(detectModelFile(enc("<svg/>"), "logo.svg"), null);
  assert.equal(detectModelFile(new Uint8Array(), "empty.glb"), null);
});

test("paths inside a model keep their folders but never escape them", () => {
  assert.equal(safeModelPath("textures/Body_baseColor.png"), "textures/Body_baseColor.png");
  assert.equal(safeModelPath("textures\\Body.png"), "textures/Body.png");
  assert.equal(safeModelPath("./Mug.gltf"), "Mug.gltf");
  assert.equal(safeModelPath("../secrets.bin"), null);
  assert.equal(safeModelPath("a/../../b.bin"), null);
  assert.equal(safeModelPath("/abs.glb"), "abs.glb");
  assert.equal(safeModelPath("C:/x.glb"), null);
  assert.equal(safeModelPath("a/b/c/d/e.png"), null, "at most 4 levels");
  assert.equal(safeModelPath(""), null);
  assert.equal(safeModelPath(42), null);
});

test("the entry is the model file asked for, else the best format present", () => {
  const bytes: Record<string, Uint8Array> = {
    "Mug.bin": new Uint8Array([1]),
    "Mug.gltf": enc('{"asset":{"version":"2.0"}}'),
    "tex.png": new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    "Mug.obj": enc("v 0 0 0\n"),
  };
  const files = Object.entries(bytes).map(([name, b]) => ({ name, type: detectModelFile(b, name)! }));
  assert.equal(pickEntry(files), "Mug.gltf");
  assert.equal(pickEntry(files, "Mug.obj"), "Mug.obj");
  assert.equal(pickEntry(files, "tex.png"), "Mug.gltf", "a texture is never the entry");
  assert.equal(pickEntry(files.filter((f) => f.name.endsWith(".png"))), null);
});

test("names, scenes and served headers are bounded and safe", () => {
  assert.equal(cleanModelName("  Hero   mug  "), "Hero mug");
  assert.equal(cleanModelName("   "), "Untitled model");
  assert.equal(cleanModelName("x".repeat(300)).length, 120);
  assert.equal(cleanScene({ parts: {} }), '{"parts":{}}');
  assert.equal(cleanScene(null), null);
  assert.equal(cleanScene([1, 2]), undefined);
  assert.equal(cleanScene({ big: "x".repeat(300 * 1024) }), undefined);
  const h = modelServeHeaders("Mug.glb", '"e1"');
  assert.equal(h.get("Content-Type"), "model/gltf-binary");
  assert.equal(h.get("X-Content-Type-Options"), "nosniff");
  assert.match(h.get("Content-Security-Policy") ?? "", /sandbox/);
  assert.match(h.get("Cache-Control") ?? "", /^private/);
  assert.equal(modelServeHeaders("notes.mtl").get("Content-Type"), "text/plain; charset=utf-8");
});
