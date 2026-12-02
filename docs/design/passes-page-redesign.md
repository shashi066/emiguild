# /passes page redesign: concepts for team vote

Status: proposal for vote, 2 December 2026. Nothing here is built yet. The home popup is redesigned after this page, reusing the winning plan card.

## Goal

A visitor who lands on /passes should be able to answer three questions in under ten seconds, then buy online:

1. Which plan fits how I play (solo or squad, weekdays or weekends, how many hours)?
2. What do I actually pay per hour, and how much do I save versus paying per hour?
3. What are the rules (weekdays only, 30 days, PS5 or racing, membership limits)?

The current page fails all three. It looks unlike the popup that links to it (navy, gold gradients, emoji, a different colour per tier), mixes three product types in one long scroll, hides the per-hour comparison for memberships, and has no FAQ or way to compare plans side by side.

## What we learned from large subscription pages

Studied on 2 December 2026: ChatGPT, Claude, Apple One, PlayStation Plus India, Xbox Game Pass, Spotify Premium India.

| Pattern | Seen at | What we take |
|---|---|---|
| Audience tabs above the cards | ChatGPT (Individual / Business), Claude (Individual / Team / API) | Tabs: **PS5 · Racing · Memberships** |
| Card anatomy: name, one-line audience ("For everyday work"), big price + unit, billing note, full-width "Get [Plan]" button, bullets | ChatGPT, Claude, Spotify | Same order on every card |
| Ladder copy: "Everything in Free, plus:" with the differentiator in bold numbers ("5x usage") | ChatGPT, Claude, PS Plus | Each pass card leads with its bold number: **20 hours · ₹115/hr** |
| A free or base tier as the first column | ChatGPT (Free), Claude (Free) | **Pay-as-you-go** is our honest first column: ₹150/hr PS5, ₹300/hr racing, no commitment |
| Savings against a stated, real baseline | Apple ("Not $X", per-service breakdown), Spotify prepaid ("Save ₹278 vs 12 monthly payments") | "₹4,500 at pay-as-you-go · You save ₹1,500". Baseline is the live station rate, never a struck "was" price |
| Full comparison table grouped by category, buttons repeated in the header | ChatGPT, Claude | Groups: Hours & price · Where & when · Rules |
| Sell the experience, not just the price | Game Pass, PS Plus (game tiles, gamer-worded benefits) | A strip of games you can play, pulled from our live games list |
| Trust lines close to the button | Spotify ("Cancel anytime"), Xbox ("Cancel any time"), PS Plus (terms) | "One payment · No auto-renewal · Valid 30 days" |
| Urgency only with a real end date | Spotify ("Offer ends 31 December 2026"), ChatGPT ("through Dec 31") | No countdown or "% off" sale framing unless we run a real dated price cut |
| FAQ with plain questions | ChatGPT, Xbox, Apple | 6 to 8 questions from real support topics |

## Hard rules (already decided, see review-board vote of 2 December)

- Prices come from `lib/pass-catalog.ts` and the Guild plan setting only. Savings are measured against the lowest active station hourly rate (`lib/pass-offers.ts`), and hidden when the pass is not cheaper.
- No struck-through prices, "−X%" sale badges, "Best deal" or "Most popular" labels unless backed by data. "Lowest price per hour" is allowed because it is computed.
- Weekday-only must appear on every hour-pass card and at the review step before payment.
- Checkout stays the existing Razorpay flow (`PassCheckout`), including the "Call to purchase" state when online sales are off.

## Products the page must present

| Product | Price | Hours | ₹/hr | vs pay-as-you-go | When |
|---|---|---|---|---|---|
| Pay-as-you-go PS5 | ₹150/hr | any | 150 | baseline | every day |
| Bronze (PS5) | ₹1,300 | 10 | 130 | save ₹200 (13%) | Mon–Fri, 30 days |
| Silver (PS5) | ₹2,300 | 20 | 115 | save ₹700 (23%) | Mon–Fri, 30 days |
| Gold (PS5) | ₹3,000 | 30 | 100 | save ₹1,500 (33%) | Mon–Fri, 30 days |
| Pay-as-you-go racing | ₹300/hr (₹150 per 30 min) | any | 300 | baseline | every day |
| Black (racing) | ₹2,400 | 10 | 240 | save ₹600 (20%) | Mon–Fri, 30 days |
| Apex (racing) | ₹3,150 | 15 | 210 | save ₹1,350 (30%) | Mon–Fri, 30 days |
| Guild Hero | ₹499 / 30 days | – | 75 solo PS5 | 50% off solo PS5 bookings | every day |
| Guild Master | ₹999 / 30 days | – | 75 solo PS5 | 50% off solo and squad PS5 bookings | every day |

Known tension (pricing team, unresolved): for a solo PS5 player Guild Hero is cheaper than every PS5 hour pass at any usage up to about 33 hours a month (₹499 + 30 × ₹75 = ₹2,749 vs Gold ₹3,000). Any design that recommends honestly will often recommend Hero.

## Concept A: "Plan ladder" (ChatGPT / Claude style)

```
 Monthly passes
 Play more. Pay less per hour.
 One payment · no auto-renewal · buy online or at the counter

 [ PS5 ] [ Racing ] [ Memberships ]          ← tabs

 ┌ Pay-as-you-go ┐ ┌ Bronze ───────┐ ┌ Silver ───────┐ ┌ Gold ─ LOWEST ₹/HR ┐
 │ For trying us │ │ For a few     │ │ For weekly    │ │ For regulars       │
 │ ₹150 / hour   │ │ visits a month│ │ sessions      │ │ ₹3,000 / 30 days   │
 │ Pay per visit │ │ ₹1,300        │ │ ₹2,300        │ │ 30 hrs · ₹100/hr   │
 │               │ │ 10 hrs·₹130/hr│ │ 20 hrs·₹115/hr│ │ Save ₹1,500 vs     │
 │               │ │ Save ₹200     │ │ Save ₹700     │ │ ₹4,500 pay-as-you-go│
 │ [Book a       │ │ [Get Bronze]  │ │ [Get Silver]  │ │ [Get Gold]         │
 │  session]     │ │ ✓ Mon–Fri     │ │ ✓ Mon–Fri     │ │ ✓ Mon–Fri          │
 └───────────────┘ └───────────────┘ └───────────────┘ └────────────────────┘

 Compare all plans (table: Hours & price · Where & when · Rules)
 Games you can play (live games strip)
 FAQ
```

- Mobile: tabs stick to the top; cards stack, the "Lowest ₹/hr" card first.
- Strength: familiar, scannable, honest anchor in the first column.
- Weakness: the buyer still works out for themselves whether a membership beats a pass.

## Concept B: "Plan finder first" (answer before choice)

```
 Find your plan in 10 seconds
 How do you play?   (•) Solo   ( ) With friends
 When?              (•) Weekdays  ( ) Weekends too
 Hours a month      [====●=====]  20 hrs
 Station            (•) PS5   ( ) Racing

 ┌ Best for you: Guild Hero ───────────────────────────────┐
 │ ₹499 + 20 hrs × ₹75 = ₹1,999 this month                  │
 │ Pay-as-you-go would cost ₹3,000 · You save ₹1,001        │
 │ [Get Guild Hero]          Next best: Silver · ₹2,300     │
 └──────────────────────────────────────────────────────────┘

 All plans (cards as in Concept A, without tabs)
 FAQ
```

- The maths runs in the browser from the same `PassOffer` data; no new prices.
- Strength: most persuasive and most honest. Each buyer sees their own number.
- Weakness: it will often recommend Guild Hero over hour passes, which the pricing team flagged as a margin leak. The calculator is new logic to test (weekend + racing + squad rules).

## Concept C: "Experience first" (Game Pass / PS Plus style)

```
 Hero: full-width game art collage, "Your PS5 and sim rig, prepaid."
 Benefit tiles: Any weekday · No daily limit · 30 days · Buy online
 Games you can play (carousel)
 Plans (cards as in A)
 Compare table
 FAQ
```

- Strength: emotional pull, feels like a gaming brand.
- Weakness: needs good game art we may not have rights to, pushes prices below the fold, and costs more on low-end phones.

## Recommended: Hybrid H = A + a compact B

```
 1. Header   "Play more. Pay less per hour."  + one trust line
 2. Plan finder (compact, 3 taps, optional)   → highlights the matching card below
 3. Tabs      PS5 · Racing · Memberships
 4. Cards     Pay-as-you-go anchor + passes, "Lowest ₹/hr" tag, full-width "Get" button
 5. Compare   one table per tab
 6. Games     live games strip (text tiles, no licensed art)
 7. FAQ       6–8 questions
 8. Your purchases  (existing PassCheckout panel, opened as a bottom sheet on the card's button)
```

Visual direction: the same black, white and single-green system as the new home popup, so the popup and page feel like one product. No per-tier colours, emoji or gradients. Every number tabular. Cards keep 44 px touch targets; the comparison table scrolls horizontally on phones with a sticky first column.

## Questions for the vote

1. Which concept: A, B, C or H? (One vote each, with a reason.)
2. Should the plan finder recommend Guild Hero when it is cheaper, even if that lowers hour-pass sales? (Yes / No / Only with a price change.)
3. Should the black popup look carry over to /passes? (Yes / No.)
4. Pay-as-you-go as the first card in each tab: yes or no?
5. One must-change for the winning concept.
