/**
 * A small public sample of finishes for the sign-in page preview. The real catalog
 * (/api/catalog) needs a session, so the signed-out page ships this instead.
 *
 * Names are real catalog finish names, so finishRenderSpec() applies the same rules it does in
 * the configurator (gloss, powder, metallic flake, plating …). Colours are illustrative picks,
 * not factory colour matches. `override` feeds finishRenderSpec's override slot.
 */

/** Graphic application shown on each product (the Core Home wordmark as the logo). */
export const PREVIEW_GRAPHICS = {
  stainless_steel: { id: "preview-laser", templateKey: "graphic.laserEngraved", uiLabel: "Laser Etch" },
  ceramic: { id: "preview-decal", templateKey: "graphic.laserDecal", uiLabel: "Laser Decal" },
};

export const PREVIEW_FINISHES = {
  stainless_steel: [
    { slug: "sage-powder", name: "Powder Coating", colour: "Sage", hexColor: "#7f9277" },
    { slug: "midnight-metallic", name: "Semi-Matte Metallic", colour: "Midnight", hexColor: "#24324d" },
    { slug: "mirror", name: "Mirror", colour: "Polished steel", hexColor: "#c9ccd0" },
    { slug: "terracotta-gloss", name: "Glossy (Opaque)", colour: "Terracotta", hexColor: "#b0563b" },
    { slug: "cobalt-glitter", name: "Glitter", colour: "Cobalt", hexColor: "#2c4fa3" },
    { slug: "rose-pvd", name: "PVD", colour: "Rose gold", hexColor: "#e3b19c", override: { color: "#e3b19c" } },
    { slug: "black-matte", name: "Rubberized", colour: "Onyx", hexColor: "#262626" },
  ],
  ceramic: [
    { slug: "cream-gloss", name: "Glossy Glaze", colour: "Cream", hexColor: "#efe5cf" },
    { slug: "charcoal-matte", name: "Matte Glaze", colour: "Charcoal", hexColor: "#34312e" },
    { slug: "blush-pearl", name: "Pearlized", colour: "Blush", hexColor: "#e6c3b8" },
    { slug: "ocean-gloss", name: "Glossy Glaze", colour: "Ocean", hexColor: "#2f6b80" },
    { slug: "gold-plate", name: "Silver/Gold electroplate", colour: "Gold", hexColor: "#e2bf72" },
    { slug: "olive-matte", name: "Matte Glaze", colour: "Olive", hexColor: "#6c6a3c" },
  ],
};

export const PREVIEW_PRODUCTS = [
  { slug: "stainless_steel", label: "Tumbler", material: "Stainless steel" },
  { slug: "ceramic", label: "Mug", material: "Ceramic" },
];
