# Design reference - Websites and landing pages

_A reference written for Aeva (2026-12-21), shipped with the app: how professional websites and landing pages are structured and styled, with a page description in the Work tab's format (the app draws it). Replace every word with the user's own content. Text only._

## Landing page structure
_Source: Aeva design reference_

A landing page answers, in order: What is it? Why should I care? Can I trust it? What do I do now?
1. Top bar: name or logo on the left, three to five links on the right, one button (the main action).
2. Hero: a headline with the main benefit (under ten words), one line saying what and where, one button. A large photo behind or beside it.
3. Proof or offer: what is offered (rooms, menu, plans) as three cards with a name, one line and a price.
4. Experience: photos in a gallery with short captions.
5. Trust: reviews with a name and place, ratings, years in business, press.
6. Details: location, hours, FAQ.
7. Closing call to action: the main button again with one line of encouragement.
8. Footer: contact, address, social links, copyright, small links.

## Landing page example in the screen format
_Source: Aeva design reference_

```screen
device: web
accent: #0F766E
nav: Kayal Homestay | Rooms, Experiences, Reviews, Contact | Book Now
hero: Wake up on the backwaters | A family homestay in Kumarakom, with breakfast from our kitchen | Book a Stay
section: Rooms | Three rooms, each with a view of the lake
card: Garden Room | Double bed, garden view | ₹3,500 a night
card: Lake Room | King bed, private balcony on the lake | ₹4,800 a night
card: Family Suite | Two rooms, sleeps five | ₹6,200 a night
section: What guests do | Slow days, planned with you
gallery: Canoe trip at sunrise, Kerala lunch on a banana leaf, Village walk
section: Guests say
card: "Like staying with family" | Meera, Bengaluru | ★★★★★
card: "The best fish curry in Kerala" | Tom, London | ★★★★★
card: "Quiet, clean, beautiful" | Arjun, Kochi | ★★★★★
section: Plan your stay | 15 minutes from Kumarakom boat jetty
button: Check Availability
footer: © 2026 Kayal Homestay · Kumarakom, Kerala · +91 98470 00000
```

## Hero section
_Source: Aeva design reference_

- Headline: the benefit, not the company name ("Fresh bakes at your door by 7 am", not "Welcome to Thrissur Bites"). 48 to 64 pixels, bold, at most two lines.
- Sub-line: what it is, for whom, where; 19 to 21 pixels, one or two lines.
- One main button (filled accent), optionally a second, quieter one ("See the Menu").
- A real photo of the product, place or people; text on a photo needs a dark overlay so it reads (contrast 4.5:1).
- The hero fills about the first screen (500 to 700 pixels tall on a laptop) but the next section should peek in, so people know to scroll.

## Navigation bar for websites
_Source: Aeva design reference_

Logo or name on the left (links to home); three to five links named after what people look for (Rooms, Menu, Prices, Contact), not internal words (Solutions, Offerings); one call-to-action button on the far right. Height 64 to 72 pixels; it can stay at the top while scrolling. On phones the links collapse into a menu button but the main action stays visible.

## Sections, cards and grids
_Source: Aeva design reference_

- Content width 1120 to 1200 pixels, centered; a 12-column grid with 24-pixel gutters.
- Each section has a title (32 to 40 pixels) and optionally one line under it; 80 to 120 pixels between sections.
- Cards in rows of three (or two or four); equal height; padding 24; corner radius 12 to 16; a thin border or soft shadow, not both.
- A card holds: picture (optional), title, one line, one key fact (price, time, rating) and at most one link.
- Alternate rhythm: text beside a picture, then a row of cards, then a full-width photo, so long pages do not feel repetitive.

## Pricing section
_Source: Aeva design reference_

Two to four plans side by side; the recommended one highlighted (accent border or "Most popular" label) and usually in the middle. Each plan: name, price with the period ("₹499 a month"), one line on who it is for, three to six features with check marks, one button. Features in the same order across plans. Put a short FAQ under the plans (cancellation, payment, trial).

## Testimonials and trust
_Source: Aeva design reference_

Real quotes are short (one or two sentences) and specific, with a name, place or role, and a photo if possible. Show three. Add numbers people trust: rating and count ("4.8 from 320 reviews"), years in business, guests served. Logos of press or partners in a single grey row. Never invent reviews for a real business: write placeholder ones clearly as examples.

## Footer
_Source: Aeva design reference_

Small (13 to 14 pixel) grey text on a light or dark band: contact (phone, email, address), opening hours, links grouped in columns (About, Help, Legal), social icons, copyright line. It repeats the main contact and action for people who scrolled to the end.

## Web typography and color
_Source: Aeva design reference_

- Font: system-ui or one good sans-serif (Inter, SF Pro); a serif for headlines can give warmth or luxury (for a hotel or restaurant).
- Scale: 64 / 48 / 40 / 32 / 24 / 19 / 17 / 14. Body 17 to 19 with line height 1.5 to 1.6; headlines line height 1.1 to 1.2.
- Paragraphs at most about 680 pixels wide.
- Backgrounds: white with an occasional light tinted band (#F5F5F7 or a 5 percent tint of the accent) to separate sections.
- One accent for buttons and links; dark text #1D1D1F rather than pure black; grey #6E6E73 for secondary text.

## Responsive web design
_Source: Aeva design reference_

Design for phone widths too: under 600 pixels everything is one column, margins 16 to 20, headline 32 to 40, cards stacked, buttons full width, the menu collapsed. 600 to 1024: two columns. Over 1024: the full layout. Images scale with the width. Tap targets at least 44 pixels on touch screens. Test that the main action is reachable without scrolling on a phone.

## Web forms
_Source: Aeva design reference_

One column; labels above fields (not only placeholders); fields as wide as the expected answer; mark optional fields rather than required ones; group with headings; one main button aligned with the fields, named for the result ("Send Enquiry"); errors next to the field in red with a plain explanation, and a summary at the top for long forms. Use the right input types (email, tel, date) so phones show the right keyboard.

## Types of web pages and what they need
_Source: Aeva design reference_

- Restaurant or bakery: menu with prices, photos of food, hours, location map, order or reserve button.
- Hotel or homestay: rooms with prices, photo gallery, location and how to get there, reviews, book button.
- Shop: product grid with price, filters, product page with photos, description, size or variant, add to cart.
- Service or agency: what you do (three cards), work examples, process in steps, testimonials, contact form.
- App or software: benefit headline, screenshot, three features, pricing, FAQ, download or sign-up button.
- Portfolio: name and what you do, selected work as large images, about, contact.
