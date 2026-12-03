# Forge Reels: Armory replacement proposal

Status: proposal, 28 November 2026. Not implemented. It replaces the once-a-day Daily Forge tap with a free-to-play reel game, in the same family as Spin, Tower and Guild Expedition (Guess 36). **Everything players already own keeps working**: inventory, loadouts, 3:1 crafting, set claims, the marketplace and Guild Gems.

## Why the current forge fails

- One random piece per day. The median perfect daily player needs **17–18 days** for a first set, and only **4%** finish one within a week.
- Headgear drops 10% of the time. It is the missing piece in about 75% of stalled players.
- There is no decision and no thrill: one tap, one result.

## Where it sits among the other games

| Game | Feel |
|---|---|
| Daily Spin | One wheel result, streak and pity guarantees |
| Tower | Card-flip ladder: push your luck, loss protection |
| Guild Expedition (Guess 36) | Mines grid: push your luck under a timer |
| **Forge Reels (new)** | **3-reel slot match plus a Reforge gamble, with a free choice of piece on big wins** |

It doesn't duplicate any of them: no wheel, no ladder, no grid.

## Rules

**Pulls**
- **3 free pulls per IST day.** Unused pulls bank up to 6, so one missed day isn't punished.
- A pull spins 3 reels. Each reel lands on an **Ember** (a blank) or a tier crest: **Bronze, Silver, Gold or Platinum**.

**Outcomes**

| Result | Reward |
|---|---|
| **3 matching crests: Masterwork** | One piece of that tier, and **the player picks the slot**. This fixes the headgear wall. 3 Platinum is the **Jackpot**, with a big reveal and +2 Guild Gems. |
| **2 matching crests** | One piece of that tier, random slot (current 10/20/30/40 slot odds). **Platinum pairs let the player pick the slot** (see tuning). |
| No match | +1 Ember |

**Reforge (the gamble, optional, once per pull)**
- On a 2-match, the player may re-spin the odd reel.
- If it matches, they get a **Masterwork** and pick the slot.
- If it misses, they lose the pair prize and get only 1 Ember.
- This is the push-your-luck moment: take the random piece now, or gamble for the exact piece you need.

**Ember meter**
- 10 Embers give a **Lucky Strike**: the player picks any Bronze or Silver piece.
- Losing streaks therefore always build towards something, so there is never a dead day.

**Melt (gives old players a use for duplicates)**
- 2 spare, unequipped duplicates of the same tier become **+1 pull**.
- Maximum 3 melts per day.
- Players with piles of duplicate boots and gloves get extra pulls immediately.
- Each pull is worth less than 2 pieces on average, so melting removes pieces from the economy and doesn't create value.

Unchanged: crafting (3 → 1 next tier), equipping, set claims and their rewards, the marketplace, and the Guild Gem ledger.

## Tuning (simulation: perfect daily player, 90 days, 4,000 players; planning model, not a forecast)

Cost counts each set reward in station-minutes: Bronze 30, Silver 30 (racing), Gold 60 (one station, squad), Platinum 600 (10-hour Bronze Pass).

| Variant (Ember / B / S / G / P reel weights) | Median days to first set | Set within 7 days | Sets per 30 days (B / S / G / P) | Station-min per 30 days |
|---|---:|---:|---|---:|
| **Current Daily Forge** | 17 | 4% | 1.05 / 0.83 / 0.54 / 0.23 | **227** |
| **A, Fast start (recommended):** 40/30/17/9/4, Platinum pair picks slot | **7** | **60%** | 4.99 / 1.59 / 0.13 / 0.03 | **223** |
| B, Rich chase: 40/24/18/12/6, Platinum pair picks slot | 9 | 37% | 3.83 / 1.74 / 0.33 / 0.16 | 283 (+25%) |

**Variant A** costs about the same as today, but most of the payout moves from rare Platinum passes to frequent small wins. Players feel a win every few days. Platinum becomes a true jackpot, roughly once every few years for one player, although with many players someone in the guild hits it regularly.

**Variant B** keeps Platinum sets about as common as today, for 25% more cost.

Melt and banked pulls were **not** simulated. `game-economy` must rerun the model with melt, a 3-melt/day cap and realistic attendance before the odds are approved.

## Migration: old players continue as they are

1. **Fix the set-ticket expiry bug first.** Set-reward tickets currently expire at the IST midnight after the claim, even though 7/10/14-day validity is configured.
2. Launch day: Daily Forge switches off and Forge Reels switches on. **No inventory is touched.**
3. Old players' first-day welcome: their banked pulls start full (6), so they can play at once and melt duplicates for more.
4. Existing equipped loadouts and partial sets carry straight on. Masterwork choices let veterans finish the sets they have been stuck on.

## Safeguards (as in the other reward games)

- Server-side randomness. Each pull has an idempotent request ID and a saved receipt. Serializable transactions. The pull bank and the Ember meter are updated in the same transaction as the reward.
- The admin page shows the reel weights and an on/off switch, matching Tower and Spin settings.
- **Free entry only.** Pulls are never sold for money, and never for EMIC if EMIC ever becomes purchasable. Adding paid entry would turn this into real-money gaming. **Any such change needs legal review first.**
- Low-end mobile: three CSS-animated reels, no canvas, no polling. Reduced motion shows the results without animation.

## Next steps

1. Founder picks variant A or B.
2. `game-economy`: simulate melt, banking and realistic attendance; confirm the final weights.
3. `review-board` challenge, then build behind a feature flag.
4. `qa-adversarial`: replayed pull receipts, melting equipped or listed copies, bank overflow, midnight boundaries.
5. Real-gamer playtest before full launch.
