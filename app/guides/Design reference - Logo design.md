# Design reference - Logo design

_A reference written for Aeva (2026-12-21), shipped with the app: how professional designers make logos, and how to draw one as clean SVG. Text only._

## Logo design process
_Source: Aeva design reference_

1. Brief: the name, what the business does, who it serves, three words for its personality (warm, local, premium…), where the logo will be used (app icon, shop sign, packaging, social avatar).
2. Concepts: find two or three ideas from the name or the business (a letter, an object, a place, a symbol of the benefit). Prefer one strong idea over many small ones.
3. Form: draw each idea with as few shapes as possible, on a grid, in black first. A logo must work in one color before color is added.
4. Test: at 16, 32 and 512 pixels, in black on white and white on black. If it blurs or loses its idea when small, simplify.
5. Color and type: one or two brand colors; a typeface that matches the personality.
6. Deliver: the main logo (mark plus name), the mark alone (square, for icons and avatars), a one-color version and a reversed (white) version.

## Kinds of logos
_Source: Aeva design reference_

- Wordmark: the name set in a chosen typeface, sometimes with one adjusted letter (good for short, distinctive names).
- Lettermark (monogram): one to three initials in a shape (good for long names: "TB" for Thrissur Bites).
- Pictorial mark: a simple picture of an object (a leaf, a boat, a loaf).
- Abstract mark: a geometric form that suggests a feeling (movement, growth, trust).
- Emblem: the name inside a badge or seal (traditional, crafts, food, institutions); hard to read small, so also make a simple mark.
- Combination: mark beside or above the name; the most flexible. Mark on the left, name on the right for wide spaces; mark above the name for square spaces.

## What makes a logo good
_Source: Aeva design reference_

- Simple: two to five shapes; recognizable at 16 pixels and from across a street.
- Distinctive: not a generic swoosh, globe or light bulb; not resembling another brand's mark.
- Appropriate: the shapes and letterforms match the personality (rounded and soft for friendly; sharp and geometric for technical; serif and fine for luxury or heritage).
- Balanced: optical center slightly above the true center; even stroke weights; consistent corner radii.
- Works in one color, reversed, and in black and white; does not depend on gradients, shadows or fine detail.
- Timeless: avoid trends that date quickly.
- Original: never copy or imitate the logos, icons or trademarks of Apple or any other brand.

## Drawing a logo as SVG
_Source: Aeva design reference_

- Start with `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">` for a mark (square), or viewBox 0 0 1200 400 for mark plus name.
- Build on a grid: use round numbers (multiples of 8 or 16); keep at least 48 units of clear space at the edges of a 512 mark.
- Use simple primitives: circle, rect with rx, ellipse, and short paths with few points. Group parts: `<g id="mark">`, `<g id="wordmark">`.
- Text for the name: `<text>` with font-family="system-ui, -apple-system, sans-serif" (or Georgia, serif for a classic feel), font-weight 600 to 800, letter-spacing 0 to 2; center with text-anchor="middle" at the true center x.
- Colors: one brand color plus near-black (#1D1D1F) or white; set fill on the group.
- No gradients, filters, shadows, outside images or fonts in the main version.
- Check: every shape inside the viewBox, nothing overlapping by accident, consistent stroke widths (if strokes are used, stroke-linecap="round" for friendly marks).

## Lettermark recipe
_Source: Aeva design reference_

A rounded square or circle in the brand color with one to three letters in white, bold, centered. For a 512 mark: `<rect x="32" y="32" width="448" height="448" rx="112" fill="#B45309"/>` and `<text x="256" y="300" font-family="system-ui, -apple-system, sans-serif" font-size="200" font-weight="800" fill="#FFFFFF" text-anchor="middle">TB</text>`. Two letters fit at about 40 percent of the box height; three at about 30 percent. For more character, add one small symbol tied to the business (a steam line over a cup, a wave under the letters) in the same color as the letters.

## Pictorial mark recipe
_Source: Aeva design reference_

Choose one object that stands for the benefit (a boat for backwater stays, a loaf or wheat ear for a bakery, a leaf for organic food). Reduce it to its silhouette: two to four shapes. Place it inside a simple container (circle or rounded square) or let it stand alone. Keep the negative space meaningful: a gap can form a second shape (a wave inside a leaf). Check that the silhouette is recognizable filled in solid black at 32 pixels.

## Logo color and personality
_Source: Aeva design reference_

- Warm, food, bakery: amber #B45309, terracotta #C2410C, cream #FFF7ED with brown text.
- Calm, nature, travel: teal #0F766E, green #15803D, sand #F5F0E6.
- Trust, finance, health: deep blue #1D4ED8, navy #1E3A8A.
- Luxury, heritage: near-black #111111 with gold #B08D57, or deep plum #4C1D95; serif type.
- Playful, kids, creative: coral #F43F5E, violet #7C3AED, sunny #F59E0B (keep shapes rounded).
- Tech, modern: black and white with one vivid accent (#2563EB, #10B981).
Use at most two colors in the logo itself; test the contrast of the name against its background (4.5:1).

## Presenting logo options
_Source: Aeva design reference_

Show the logo on white and on the brand color or black, at large and small sizes (a 32-pixel version beside the large one), and in use (an app icon, a sign, a cup). Explain each option in one sentence: the idea behind it and why it fits the brief. Offer to refine the chosen one rather than making many more.
