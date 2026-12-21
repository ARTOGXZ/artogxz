# Design reference - Design math

_A reference written for Aeva (2026-12-21), shipped with the app: the formulas and numbers behind layout, type, color and logos, so designs follow rules instead of guesses. Text only._

## Spacing scale formula
_Source: Aeva design reference_

Base unit u = 8 (4 for fine detail). Allowed space: s(k) ∈ {0.5u, u, 2u, 3u, 4u, 6u, 10u, 12u} = {4, 8, 16, 24, 32, 48, 80, 96}.
Grouping rule (proximity): s_inside_group < s_between_items < s_between_groups < s_between_sections. Typical phone values: 8 < 12-16 < 24-32 < 48; web: 8 < 16-24 < 48 < 80-120.
Margins: m = 16 on iPhone (393 wide → content 361), 20 on iPad and Mac, web content width c = min(1200, viewport − 2 × 24).
Padding inside a card or button p ≥ 16; inside a large card 24.
Check: every distance and size divided by 4 is a whole number.

## Grid formula
_Source: Aeva design reference_

Column width w = (c − g × (n − 1)) / n, with content width c, gutter g, columns n.
Web: c = 1200, n = 12, g = 24 → w = 78. A card spanning k columns: k × w + (k − 1) × g (3 cards in a row: k = 4 → 384).
Cards in a row of n: card width = (c − g × (n − 1)) / n (c = 1120, g = 16, n = 3 → 362.7).
Phone: 1 column, width 361; 2 tiles: (361 − 12) / 2 = 174.5.
Aspect ratios for pictures: 16:9 hero (1.78), 4:3 gallery (1.33), 1:1 avatars and app icons, 3:4 portrait product photos.

## Type scale formula
_Source: Aeva design reference_

size(n) = base × r^n, rounded to a whole number.
- Interface: base 17, r = 1.2 → n = −2…4: 12, 14, 17, 20, 24, 29, 35 (close to Apple's 12/15/17/20/22/28/34).
- Web: base 18, r = 1.25 → 12, 14, 18, 22, 28, 35, 44, 55, 69.
- Poster and slides: base 24, r = 1.5 → 24, 36, 54, 81, 122.
Hierarchy rule: headline ≥ base × r^2; adjacent levels differ by ≥ 1 step; number of sizes on one screen ≤ 5.
Line height L = size × k, k ∈ [1.4, 1.6] for body, [1.1, 1.25] for headlines. Round L to a multiple of 4 (17 × 1.4 ≈ 24).
Letter spacing (em): +0.05 at ≤ 13 px capitals, 0 at body sizes, −0.01 to −0.02 at ≥ 40 px.

## Line length formula
_Source: Aeva design reference_

Characters per line ≈ width / (0.5 × size) for a typical sans-serif (average character ≈ 0.5 em).
Comfortable reading: 45 ≤ characters ≤ 75, ideal ≈ 66.
So width_max ≈ 75 × 0.5 × size: 17 px → 638 px, 18 px → 675 px, 19 px → 713 px. Wider columns need bigger type or more line height (k + 0.1 per 10 characters over 66).

## Contrast formula (WCAG)
_Source: Aeva design reference_

Relative luminance of a color (R, G, B in 0…255): for each channel c = value / 255; c_lin = c / 12.92 if c ≤ 0.03928, else ((c + 0.055) / 1.055)^2.4. L = 0.2126 R_lin + 0.7152 G_lin + 0.0722 B_lin.
Contrast ratio = (L_lighter + 0.05) / (L_darker + 0.05), from 1 (none) to 21 (black on white).
Requirements: body text ≥ 4.5; large text (≥ 24 px, or ≥ 19 px bold) and icons, borders of controls ≥ 3; enhanced (AAA) body ≥ 7.
Text on a color: use white if (1.05 / (L + 0.05)) ≥ ((L + 0.05) / 0.05), otherwise black.
Examples on white: #6E6E73 grey = 5.1 (passes), #8E8E93 = 3.3 (large text only), #007AFF blue = 4.0 (large text only; darken to #0062CC for 5.8).

## Color proportions and harmony
_Source: Aeva design reference_

Area rule 60-30-10: background ≈ 60 %, surfaces and text ≈ 30 %, accent ≈ 10 %. Accent elements per screen ≤ 3 kinds (main button, links, selected tab).
Hue harmony on the color wheel (h in degrees): monochrome h; analogous h ± 30; complementary h + 180; triadic h + 120, h + 240. Keep one dominant hue and use the others in small amounts.
Tints and shades of an accent: mix with white at 10, 20, 40 % for backgrounds and tinted buttons; mix with black at 15-30 % for pressed states and for text that must reach 4.5:1.
Dark mode: background L ≈ 0 to 0.02 (#000 or #1C1C1E), surfaces one step lighter; accent lightened until contrast with the dark background ≥ 4.5.

## Touch target and control math
_Source: Aeva design reference_

Minimum target: 44 × 44 pt on iOS (48 × 48 dp on Android, 24 × 24 css px minimum on the web, 44 recommended). Space between targets ≥ 8.
Fitts's law: time T = a + b × log2(1 + D / W), D = distance to the target, W = its width. Bigger and nearer targets are faster: the main button full width (W = 361 on iPhone) and near the thumb (lower half of the screen).
Hick's law: decision time T = b × log2(n + 1) for n equal choices. Going from 8 choices to 4 cuts the log term from 3.17 to 2.32 (about 27 %): show ≤ 5 main options, group the rest.
Thumb zone on a 852-pt iPhone: easiest reach y ∈ [430, 800]; hardest: the top corners (y < 200).

## Layout proportions
_Source: Aeva design reference_

Golden ratio φ ≈ 1.618: a sidebar and content split 1 : 1.618 (e.g. 458 : 742 of 1200); headline to subtitle size ratios near 1.6 feel balanced.
Rule of thirds for heroes and posters: place the focal point near x = W/3 or 2W/3, y = H/3.
Optical center: the visual middle sits about 3-5 % above the true center (y ≈ 0.47 H), so center logos and single headlines slightly high.
Visual weight balance: Σ (area × darkness) on the left ≈ on the right, unless the asymmetry is intended.
Above the fold: the hero height ≈ 0.6 to 0.8 of the first screen (laptop 800 px → 500-640) so the next section peeks in.

## Logo geometry
_Source: Aeva design reference_

Canvas 512 × 512 (an app icon is 1024 × 1024 with the same proportions). Live area: 512 − 2 × 48 = 416. Corner radius for a rounded-square container r ≈ 0.25 × side (448 → 112).
Minimum stroke so the mark survives at 16 px: stroke ≥ 512 / 16 × 0.75 = 24. Minimum gap between shapes ≥ 24 for the same reason.
Count rule: 2 ≤ shapes ≤ 5; colors ≤ 2.
Letters in a lettermark: cap height ≈ 0.7 × font-size; for vertical centering in a box from y0 to y1, baseline y = (y0 + y1) / 2 + 0.35 × font-size. 2 letters: font-size ≈ 0.45 × box; 3 letters ≈ 0.36 × box.
Mark + name lockup: name cap height ≈ 0.4-0.5 × mark height; gap between mark and name ≈ 0.25-0.5 × mark height. Clear space around the whole logo ≥ the cap height of the name.

## Rulers and guides on the design canvas
_Source: Aeva design reference_

The Work tab's Design view can show rulers along the top and left, numbered in the drawing's own units (the viewBox), and guides over it. Use them as coordinates:
- Drawing W × H: center line x = W / 2, y = H / 2. Thirds: x = W/3, 2W/3; y = H/3, 2H/3 (focal points sit on the crossings). Optical center: y = 0.47 × H (single marks and headlines sit here, slightly above the true center).
- Clear space for logos and icons: c ≈ 0.094 × min(W, H) (48 on 512): no shape inside c from any edge.
- 8-point grid: every x, y, width, height, r a multiple of 8 (4 for fine detail; 16 on a 512 logo). A shape of width s centered on x = W/2 starts at x = (W − s) / 2.
- Screens: iPhone margins at x = 16 and x = 377 (393 wide), safe areas: top 54, bottom 852 − 34 = 818; web: content 1120 wide from x = 160 to 1280 on a 1440 page, 12 columns of (1120 − 11 × 24) / 12 = 71.3 with 24 gutters; a card spanning 4 columns = 4 × 71.3 + 3 × 24 = 357.3.
- Alignment: left edges of text and shapes on the same guide; equal gaps between repeated items (distribute: gap = (span − Σ widths) / (n − 1)).
- Check after drawing: nothing crosses the canvas edge, nothing sits a few units off a guide (either on it or clearly away from it).
