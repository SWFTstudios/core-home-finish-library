# Core Home brand assets (from Webflow)

Pulled read-only from the Webflow site **Core Home** (`657f6997d13b05b913955807`, short name `corehome-e8c72b`, domains `corehome.com` / `www.corehome.com`) on 2026-11-19. Nothing on Webflow was changed.

Asset URL prefixes used below:

- `S3` = `https://s3.amazonaws.com/webflow-prod-assets/657f6997d13b05b913955807/`
- `CDN` = `https://cdn.prod.website-files.com/657f6997d13b05b913955807/`

## Logos

| File | Webflow asset id / source | Format, size | Suggested use |
| --- | --- | --- | --- |
| `core-home-wordmark-white.svg` | `658b15be61cdc354345f06bb` (`Home_Our_Mission_CoreHome_Logo_2.svg`), `S3/6580b75bd458494b020474d2_Home_Our_Mission_CoreHome_Logo_2.svg` | True vector SVG, viewBox 58.94 × 26.32, single fill `#fff`, 3.8 KB | **The official vector wordmark** ("core" with a bamboo-stalk "r" and leaf, ™, rule, spaced "HOME"). Use on dark backgrounds, or as a mask shape. |
| `core-home-wordmark-black.svg` | Derived locally from the file above (only the `.cls-1` fill changed to `#000`) | Same as above | Wordmark for light backgrounds; drop-in replacement candidate for `../core-home-logo.svg`. |
| `core-home-gold-badge.svg` | `65c27b33a39e5149a1c90373` (`svg_ch_logo.svg`), `S3/65c27b33a39e5149a1c90373_svg_ch_logo.svg` | SVG wrapper around an embedded raster (Pixelmator export), 658 × 657, 580 KB | Gold circular badge with white wordmark and drop shadow. Not a real vector, so prefer the webp versions below. Same artwork as `ch_logo_svg.svg`, `cvh_ch_logo.svg`, and `svh_ch_logo.svg` (1–2 MB each, not downloaded). |
| `core-home-logo-nav-black-letters.webp` | `65d6425e0e6f9cc3e49db4b4` (`CoreHomeLogo_with Black Letters.webp`) | WebP 1200 × 1200, 200 KB | **The logo used in the live corehome.com nav bar.** Gold badge with charcoal wordmark and soft shadow. |
| `core-home-logo-in-motion-no-bg.webp` | `65a5b783bf3e4af51b30dc82` (`(in_motion)Core_Home_Website_Logo_2024-10 no background.webp`) | WebP 1200 × 1200, transparent, 191 KB | Gold badge with white wordmark on a transparent background. Use for splash and login screens. |
| `core-home-gold-logo-white-bg.webp` | `65a950446f1f0fa89a05f25d` (`Core Home Gold Logo with White BG - SVG.webp`) | WebP 1200 × 1200, 721 KB | Gold badge on white. |
| `core-home-logo-300x80.webp` | `65de6e02a893ebe52b10c8cd` (`corehome 300x80.webp`) | WebP 300 × 80, 2 KB | Small black wordmark on white, for email signatures and small headers. |

## Favicon / webclip

| File | Source | Format | Suggested use |
| --- | --- | --- | --- |
| `favicon-32.png` | Site favicon, `CDN/6580d094e711fce893c017c7_CH_Logo_Favicon-32.png` | PNG 32 × 32 | `<link rel="icon">` |
| `apple-touch-icon.png` | Site webclip, `CDN/6580d09a262f477b0b744932_CH_Logo_Favicon.png` | PNG 256 × 256 | `<link rel="apple-touch-icon">`. Black circle with white wordmark. |

## Brand imagery

| File | Webflow asset id / source | Format | Suggested use |
| --- | --- | --- | --- |
| `core-home-opengraph.webp` | `65de73f47769e3718392fdea` (`corehome-opengraph-url.webp`) | WebP 1000 × 498 | Social share / OG image. Gold badge over a dark product collage. |
| `brand-deck-tt-2020.webp` | `658b15be61cdc354345f06f7` (`CH_Brand_Deck_TT_2020_01.webp`) | WebP 1500 × 1000 | Flat-lay of kitchen tools on grey (gold, iridescent, and wood finishes). Good finish-range hero. |
| `brand-image-manna-1600.webp` | Homepage marquee image `BRAND IMAGE - Manna`, `https://cdn.prod.website-files.com/657f6998d13b05b9139559e8/69c156594006200f1a330339_658089d101313c787f29b55d_BRAND%20IMAGE%20-%20Manna-p-1600.webp` (CMS image; 1600w variant) | WebP 1600 × 1068 | Iridescent Manna mugs. Pearlescent finish reference. |
| `silicone-bamboo.webp` | `65e5fe07056de076df70bc48` (`Silicone & Bamboo-2 (1).webp`) | WebP 1872 × 1244 | Bamboo and silicone tongs. Materials story. |
| `core-home-team.webp` | `65ce5536efc94e7c3a5a8dd6` (`Core Home Team.webp`) | WebP 2000 × 1335 | Design sketching with a Pantone fan. "Design / development" imagery. |
| `ig-carousel-01.webp` | `663a5d643e399d862f9b71b1` (`Core_Home_IG_Carousel_Image_1.webp`) | WebP 1200 × 1200 | Matte black bottle close-up. Powder-coat finish reference. |
| `ig-carousel-04.webp` | `663a5d64306e49e08bd5b515` (`Core_Home_IG_Carousel_Image_4.webp`) | WebP 1200 × 1200 | TAL bottles in teal, purple, and pink. Lifestyle and colour finishes. |

Not downloaded: video files (`.mp4`, 3–23 MB), the large gold-badge SVG duplicates, the 63 gold material and category icons (`Gold icons` / `Materials` folders, `CH_Website_Icons_2024_*`), partner/licensing logos, and leftover Webflow template assets.

## Brand colour tokens

From the site's Webflow variables, as published in the `:root` block of `corehome-e8c72b.shared.*.min.css`:

| Token | Hex | Notes |
| --- | --- | --- |
| `--main` | `#ebbb53` | Primary brand gold (accents, buttons) |
| `--main-2` | `#ffe7a3` | Light gold |
| `--main-hover` | `#ffffff` | |
| `--main-hover-2` | `#b1872d24` | Deep gold `#b1872d` at ~14% alpha |
| `--dark` | `#050505` | Near-black background/ink |
| `--white` | `#f8f8f8` | Off-white |
| `--haze` | `#f6f6f6` | |
| `--grey-1` | `#242424` | |
| `--grey-2` | `#444444` | |
| `--grey-3` | `#dadada` | |
| `--grey-4` | `#d4d4d4` | |
| `--grey-5` | `#e4e4e4` | |
| `--deep-purp` | `#5f0066` | Campaign/secondary |
| `--purp` | `#893c76` | Campaign/secondary |
| `--globe_blue` | `#3fa2c3` | Campaign/secondary |
| `--green` | `#86ce2b` | Campaign/secondary |

`--untitled-ui--*` tokens are from a third-party UI kit and are not brand colours.

The metallic gold in the badge artwork samples at about `#b39a60`–`#decb8b` (mid-tone `#c9b172`).

## Fonts

- **Satoshi** (custom upload; weights 300 / 400 / 500 / 700) and **Satoshi Variable** (wght 300–900). Primary site typeface. Hosted at `CDN/fonts/…-Satoshi-*.woff2`. Not copied here; Satoshi is from Fontshare (ITF Free Font License), so confirm licence terms before bundling it.
- **Hind** and **Poppins** (Google Fonts, 300–700) are loaded via WebFont.load on the site.
- `system-ui` stack for Webflow defaults.
