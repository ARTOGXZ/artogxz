# Design reference - Phone app screens

_A reference written for Aeva (2026-12-21), shipped with the app: common iPhone screen patterns following Apple's Human Interface Guidelines, each with a screen description in the Work tab's format (the app draws it). Replace every word with the user's own content. Text only._

## iPhone screen anatomy and sizes
_Source: Aeva design reference_

iPhone 15/16: 393 by 852 points. Status bar 54, navigation bar 44 (a large title adds 52), tab bar 49 plus the home indicator 34. Margins 16. Controls: buttons and fields 50 high (minimum tap target 44), list rows 44, toggles 51 by 31, corner radius 12 for buttons, cards and grouped lists. Grouped lists sit on a light grey background (#F2F2F7) with white rows; section headers are 13-point grey capitals. The main action sits low, where the thumb reaches. A tab bar has two to five tabs and is used for the app's main areas, never for actions.

## Sign in screen pattern
_Source: Aeva design reference_

Order: identity (logo, app name, one-line promise), the fields grouped, one main button, the secondary path (forgot password), a divider, Sign in with Apple, the way to create an account, small print. Keep it to one screen with no scrolling.
```screen
device: iphone
accent: #B45309
logo: TB
title: Thrissur Bites
subtitle: Fresh bakes, delivered warm
field: Phone number
secure: Password
button: Sign In
link: Forgot password?
divider: or
apple: Sign in with Apple
button2: Create an Account
note: By continuing you agree to our Terms
```

## Sign up and onboarding pattern
_Source: Aeva design reference_

Ask for as little as possible (name and phone or email; the rest later). One idea per onboarding screen, at most three screens, each with a picture, a short title and one sentence; always a way to skip. Ask for permissions (location, notifications) only when the feature needs them, after explaining why.
```screen
device: iphone
accent: #0F766E
image: A couple on a houseboat at sunset
title: Stay on the water
subtitle: Hand-picked homestays across Kerala
button: Get Started
link: I already have an account
```

## Home screen pattern
_Source: Aeva design reference_

Large title or greeting, search if there is a lot of content, then the most useful content first (continue where you left off, today's items), then browse sections. The tab bar holds the main areas. Avoid a dashboard of everything; show what people come for.
```screen
device: iphone
accent: #B45309
nav: Thrissur Bites
search: Search cakes, snacks, breads
image: Plum cakes fresh from the oven
heading: Today's specials
row: Plum cake (500 g) | ₹450
row: Butter croissant | ₹60
row: Banana chips | ₹120
tabs: *Home, Menu, Orders, Profile
```

## List and detail pattern
_Source: Aeva design reference_

A list shows the few facts needed to choose (name, one detail, price or status) with a chevron; the detail screen shows everything about one item, with a back button labelled with the previous screen and one main action at the bottom.
```screen
device: iphone
accent: #B45309
nav: Plum Cake
back: Menu
image: Dark plum cake with glazed top
title: Plum Cake
subtitle: Rum-soaked fruit, 500 g, serves 6
row: Price | ₹450
row: Ready in | 30 minutes
toggle: Gift wrap | off
button: Add to Order
```

## Settings screen pattern
_Source: Aeva design reference_

Grouped lists with short section headers; toggles take effect at once (no Save button); destructive actions (Sign Out, Delete Account) at the end, in red, set apart. Rows that open another screen have a chevron and show the current value.
```screen
device: iphone
accent: #0A84FF
nav: Settings
heading: Account
row: Name | Asha
row: Phone | +91 98•••• 210
heading: Notifications
toggle: Order updates | on
toggle: Offers | off
heading: App
row: Language | English
row: Appearance | Automatic
```

## Checkout and form pattern
_Source: Aeva design reference_

Show what is being bought and the total before asking for anything; group fields (delivery, payment); use the right keyboard and autofill; one main button with the total in it or just above it; explain errors next to the field. Never ask for information that is not needed.
```screen
device: iphone
accent: #B45309
nav: Checkout
back: Cart
heading: Your order
row: Plum cake x1 | ₹450
row: Delivery | ₹40
row: Total | ₹490
heading: Deliver to
field: Address | House, street, area
field: Phone | 10-digit mobile number
button: Pay ₹490
note: You can cancel within 5 minutes
```

## Empty, loading and error states
_Source: Aeva design reference_

Every screen needs these states designed, not only the full one:
- Empty: a short explanation of what will appear here and one button to start ("No orders yet" + "Browse the Menu").
- Loading: keep the layout and show placeholders or a spinner in place of the content; never a blank screen.
- Error: what happened in plain words, and a way out ("Couldn't load the menu. Check your connection." + "Try Again").
- Success: confirm briefly ("Order placed. Arriving by 6:30 pm.") and show what happens next.

## Navigation patterns on iPhone
_Source: Aeva design reference_

- Tab bar (bottom): two to five top-level areas that people switch between often. The selected tab in the accent color.
- Navigation bar (top): the screen title, a back button on the left with the previous title, at most one or two actions on the right.
- Large title: on the top screen of each tab; it shrinks when scrolling.
- Sheets: for a focused task that is not part of the main flow (filters, a new item); with Cancel and Done.
- Alerts: only for something important that needs a decision; at most two buttons, the safe choice bold.
- Avoid hamburger menus on iPhone; use a tab bar.

## iPad and Mac
_Source: Aeva design reference_

iPad (820 by 1180): use the width with a sidebar or split view (list on the left, detail on the right); content columns no wider than about 540 points for reading; margins 20. Mac windows: a sidebar for navigation, a toolbar for actions, menus for every command, smaller controls (about 28 high) since a pointer is precise; keyboard shortcuts for common actions. In the Work tab format use device: ipad or device: mac.
