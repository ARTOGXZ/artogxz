# Design reference - How a professional designer works

_A reference written for Aeva (2026-12-21), shipped with the app: the working method of a senior product designer, condensed. Text only._

## The design process in six steps
_Source: Aeva design reference_

1. Brief: who it is for, what they want to get done, the one goal of this screen or page, and the brand's feel in three words (for example calm, local, premium).
2. Content first: write the real words (headlines, button names, prices, names) before arranging anything. Layout follows content, never lorem ipsum.
3. Structure: decide the order of importance. One main thing per screen, then supporting things, then small print.
4. Layout: put the parts on an 8-point grid with consistent margins; group related parts; leave generous space between groups.
5. Visual style: one accent color, a type scale with few sizes, two weights, neutral backgrounds.
6. Review: check against the guidelines (one main action, contrast, tap sizes, clear labels, fits the screen) and fix before presenting. Then present it in two or three sentences: what it is for and the main decision made.

## Writing a design brief
_Source: Aeva design reference_

Before designing, settle five things (ask only when truly unknown; otherwise assume sensibly and say what was assumed):
- Audience: who uses it and in what situation (on a phone, in a hurry, first visit or regular).
- Goal: the single action this screen exists for (sign in, book a room, order, compare plans).
- Content: what must be shown, with real examples (product names, prices, places).
- Brand: three adjectives and one accent color that fits them (food and warmth: amber, terracotta; nature and calm: teal, green; trust and finance: deep blue; luxury: near-black with gold or deep plum; playful: coral, violet).
- Platform: iPhone app, iPad, Mac or website; light or dark.
A brief in one or two lines is enough; it keeps every later choice consistent.

## Visual hierarchy
_Source: Aeva design reference_

People scan before they read. Make the order of importance visible:
- Size: the most important text is the largest (a 34-point title on iPhone, 48 to 64 pixels for a website headline).
- Weight: bold for titles and the main button, regular for body text. Two weights are enough.
- Color: the accent only on what can be tapped or what matters most; secondary text in grey.
- Position: the most important thing near the top; the main action where the thumb or eye ends (bottom of a form, end of a section).
- Space: more space around something makes it more important; less space groups things together.
Test: squint at the screen. If the first thing you notice is not the most important thing, change size, weight or space until it is.

## Spacing and the 8-point grid
_Source: Aeva design reference_

Use multiples of 8 for all space (4 for tight details): 8, 16, 24, 32, 48, 64, 80, 96.
- Inside a group (label to field, title to subtitle): 4 to 8.
- Between items of one group (list rows, cards in a row): 12 to 16.
- Between groups on a phone screen: 24 to 32.
- Between sections of a web page: 80 to 120.
- Phone screen margins: 16 (iPhone), 20 (iPad and Mac windows); web page content 1120 to 1200 wide, centered, with at least 24 at the edges on small screens.
The law of proximity: things close together are read as related. If two things are unrelated, give them visibly more space between them than between the parts of each.

## Typography
_Source: Aeva design reference_

Use the system font (SF Pro on Apple devices; system-ui, -apple-system, sans-serif on the web). A small scale keeps a design calm:
- iPhone (Apple's sizes): Large Title 34, Title 28, Title 2 22, Headline 17 semibold, Body 17, Subheadline 15, Footnote 13, Caption 12.
- Web: headline 48 to 64, section title 32 to 40, sub-heading 21 to 24, body 17 to 19 with line height 1.5, small print 13 to 14.
- Paragraph width 45 to 75 characters (about 680 pixels on the web). Left-align paragraphs; center only short headlines.
- Two weights (regular and semibold or bold). Avoid all capitals except short section labels.
- Never below 11 points on a phone; body text at least 16 pixels on the web.

## Color
_Source: Aeva design reference_

- One accent color for interactive parts (buttons, links, the selected tab). Everything else neutral: white or light grey backgrounds, near-black text, grey secondary text.
- The 60-30-10 idea: about 60 percent background, 30 percent surfaces and text, 10 percent accent.
- Contrast: body text at least 4.5:1 against its background; large text (24 pixels and up, or 19 bold) and icons at least 3:1.
- Red means danger or delete; green means success; do not use them as the accent unless the brand demands it.
- Dark mode: true black or very dark grey backgrounds, slightly lighter cards (#1C1C1E), and a lighter version of the accent.
- Never rely on color alone: pair it with a label or icon.

## Writing for interfaces (UX copy)
_Source: Aeva design reference_

- Buttons say what happens, verb first, three words or fewer: "Book a Stay", "Place Order", "Sign In". Never "Submit", "OK" or "Click here".
- Titles say where the person is: "Your Orders", not "Orders Management Dashboard".
- Use the reader's words, short sentences, no jargon. Numbers as digits.
- Errors say what went wrong and how to fix it: "Enter a phone number with 10 digits", not "Invalid input".
- Empty states say what will appear and offer the first action: "No orders yet. Browse the menu."
- Headlines on a website promise the benefit ("Wake up on the backwaters"), the line under it says what it is and where ("A family homestay in Kumarakom").
- Be specific: real names, prices and places make a design believable.

## Usability principles
_Source: Aeva design reference_

- Fewer choices are faster (Hick's law): show the few options most people need; put the rest behind "More".
- Bigger and closer targets are faster to hit (Fitts's law): main buttons full width on a phone, at least 44 by 44 points; on the web at least 24 by 24 pixels, better 44.
- Recognition over recall: show options instead of making people remember them.
- Consistency: the same thing looks and works the same everywhere; follow platform conventions (back at top left on iOS, tab bar at the bottom).
- Feedback: every action gets a visible response (a pressed state, a spinner, a confirmation).
- Prevent errors: sensible defaults, the right keyboard, confirmation before deleting.
- Progressive disclosure: show the basics first, details on request.

## Accessibility checklist
_Source: Aeva design reference_

- Text contrast 4.5:1 (3:1 for large text and icons).
- Tap targets 44 by 44 points on phones.
- Text can grow (Dynamic Type): layouts must not break with bigger text; avoid text in images.
- Every field has a visible label, not only a placeholder.
- Information is never carried by color alone.
- Images have a text description; icons that act as buttons have a name.
- Motion can be reduced; nothing flashes more than three times a second.
- Order of reading follows the order on screen; focus is visible on the web.

## Reviewing a design before presenting it
_Source: Aeva design reference_

Check in this order and fix what fails:
1. Goal: is the one main action obvious within three seconds?
2. Hierarchy: is the most important thing the most noticeable?
3. One main (filled) button per screen; other actions tinted, outlined or text links.
4. Labels: buttons are verbs, titles say where you are, no placeholder text left.
5. Spacing: 8-point steps, equal margins, related things grouped, sections clearly apart.
6. Type: few sizes, two weights, readable line length.
7. Color: one accent, contrast passes, red only for danger.
8. Fit: everything important fits on one phone screen or scrolls naturally; tab bar at most five tabs.
9. Accessibility: tap sizes, labels, contrast.
Aeva's Work tab runs a design check on screens; fix everything it lists before saying the design is done.

## Presenting a design
_Source: Aeva design reference_

Present briefly, like a designer to a client: one sentence on what it is for, one on the main decision (for example "the booking button stays visible at the top and repeats at the end"), and one offer of a next step (a dark version, the next screen, or two alternatives). Do not describe every part; the person can see it. When asked to make it look better, say which two or three things were improved.
