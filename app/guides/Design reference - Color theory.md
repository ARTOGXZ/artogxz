# Design reference - Color theory

_A reference written for Aeva (2026-12-21), shipped with the app: color theory as numbers and rules, for screens, websites, logos, posters and illustration. Text only._

## Color models
_Source: Aeva design reference_

- RGB (screens): red, green, blue, each 0…255; hex #RRGGBB is the same in base 16 (#FF8000 = 255, 128, 0).
- HSL: hue h ∈ [0°, 360°) (0 red, 30 orange, 60 yellow, 120 green, 180 cyan, 210 azure, 240 blue, 270 violet, 300 magenta, 330 pink), saturation s ∈ [0, 100 %] (grey → pure), lightness l ∈ [0, 100 %] (black → white, 50 % = pure color).
- HSB/HSV: like HSL but brightness 100 % = pure color.
- CMYK (print): cyan, magenta, yellow, black ink; screen colors with high saturation often cannot be printed exactly.
- Perceived lightness is not equal across hues: at the same HSL lightness, yellow (60°) looks far lighter than blue (240°). Judge lightness with luminance (see the contrast formula), not with l.
Conversion HSL → RGB: C = (1 − |2l − 1|) × s, X = C × (1 − |(h / 60) mod 2 − 1|), m = l − C / 2; (R', G', B') by sector of h, then (R', G', B') + m, × 255.

## The color wheel and harmonies
_Source: Aeva design reference_

Start from the brand hue h. Harmonies (angles on the wheel):
- Monochromatic: h only, varying s and l. Calm, elegant, safest.
- Analogous: h − 30°, h, h + 30°. Natural, harmonious (sunset: 0°, 30°, 45°).
- Complementary: h and h + 180°. Strong contrast; use the complement only as a small accent (≤ 10 % of the area).
- Split complementary: h, h + 150°, h + 210°. Contrast with less tension.
- Triadic: h, h + 120°, h + 240°. Lively, playful; let one dominate (60 %) and the others be small.
- Tetradic (square): h, h + 90°, h + 180°, h + 270°. Rich but hard to balance; one dominant hue.
Rule of dominance: one hue covers most colored area; others support. Interfaces usually need one accent hue plus neutrals; harmonies matter more for illustration, posters, brands and charts.

## Tints, shades and tones
_Source: Aeva design reference_

- Tint = color mixed with white: c + (255 − c) × t, t ∈ [0, 1]. Use t = 0.9…0.95 for backgrounds, 0.8 for tinted buttons, 0.6 for borders.
- Shade = color mixed with black: c × (1 − k), k = 0.15 for pressed states, 0.3…0.5 for text in the brand color that must reach 4.5:1 on white.
- Tone = color mixed with grey (lower saturation): calmer, more sophisticated; muted palettes s ≈ 20…45 %.
A palette from one brand color: 9 steps from tint to shade, lightness ≈ 97, 93, 85, 74, 62 (base), 50, 40, 30, 20 %. Use the light steps for backgrounds, the base for buttons, the dark steps for text and pressed states.
Neutrals: greys tinted 2…5 % toward the brand hue feel more unified than pure greys.

## Warm, cool and the meaning of colors
_Source: Aeva design reference_

Warm hues (h ≈ 0…60°, and 330…360°) advance, feel energetic, appetizing, friendly; cool hues (h ≈ 150…270°) recede, feel calm, trustworthy, clean.
Common associations (they vary by culture; check the audience):
- Red: energy, urgency, love; in interfaces danger and delete. In India also celebration and weddings.
- Orange and amber: warmth, food, affordability, creativity.
- Yellow: optimism, attention; poor as text on white (low contrast).
- Green: nature, health, success, money; in India also freshness and prosperity.
- Teal and cyan: calm, water, clarity, travel.
- Blue: trust, security, technology, finance, health care.
- Purple: luxury, creativity, spirituality.
- Pink: playful, caring, youthful.
- Brown and beige: earthy, handmade, coffee, bakery, heritage.
- Black: luxury, power, modern; white: clean, simple; grey: neutral, professional.
Saturation and lightness change meaning as much as hue: dark and muted reads premium; bright and saturated reads young and cheerful; pastel reads soft and gentle.

## Contrast and legibility with color
_Source: Aeva design reference_

Luminance L of a color: c = value / 255; c_lin = c / 12.92 if c ≤ 0.03928 else ((c + 0.055) / 1.055)^2.4; L = 0.2126 R + 0.7152 G + 0.0722 B (linear values).
Contrast = (L1 + 0.05) / (L2 + 0.05), L1 the lighter. Text ≥ 4.5, large text and icons ≥ 3, decorative parts no minimum.
Value (lightness) carries legibility, hue does not: two colors of different hue but similar L are hard to read on each other (red on green, blue on purple). Test: turn the design to greyscale; everything important must still be distinguishable.
Color blindness (about 1 in 12 men): avoid red-green as the only difference; add labels, icons or patterns; prefer blue-orange pairs for charts.
Pure saturated colors next to each other vibrate (red on blue): separate them with white or neutral.

## Building a palette for a design
_Source: Aeva design reference_

1. Pick the brand hue h from the brief's personality (food and warmth 20…40°, nature 100…160°, water and calm 170…200°, trust 210…230°, luxury 270…290° or near-black).
2. Accent = h at s 60…85 %, l 35…50 % so white text on it reaches 4.5:1.
3. Neutrals: background #FFFFFF or a 95 % tint; surfaces #F5F5F7 or a 92 % tint; text #1D1D1F; secondary text #6E6E73.
4. Optional second color from a harmony (h + 180° or h ± 30°) for small highlights, badges or illustration only.
5. Semantic colors fixed: success green ≈ #15803D, warning amber ≈ #B45309, error red ≈ #DC2626, info blue ≈ #2563EB; do not reuse them as decoration.
6. Proportions 60 / 30 / 10 (background / surfaces and text / accent).
7. Dark mode: background #000000 or #121212, surfaces #1C1C1E…#2C2C2E, text #F5F5F7, accent lightened about 10…20 % l until contrast ≥ 4.5 on the dark background.
8. Check every text and background pair for contrast and view in greyscale.

## Color in charts and data
_Source: Aeva design reference_

Categories: up to 6…8 distinct hues spaced around the wheel (≈ 360° / n apart) at similar lightness; more than 8 → group into "Other". Ordered values (low → high): one hue from light to dark (sequential). Values around a midpoint: two hues diverging from a neutral middle (blue ← grey → orange). Highlight one series in the accent and the rest in grey. Never encode meaning by hue alone; label lines directly.

## Color in illustration and posters
_Source: Aeva design reference_

Use a limited palette (3…5 colors) from one harmony; light from one direction: lit sides are lighter and warmer (hue shifted toward yellow by 10…20°), shadows darker and cooler (shifted toward blue or purple by 10…20°), not just darker. Atmospheric depth: far objects lower contrast, lighter, bluer. The focal point gets the highest contrast and the most saturated color; the rest is quieter.
