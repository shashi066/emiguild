# EMI's Guild — company and team architecture

Status: proposed framework, 28 November 2026. The founder keeps final decision-making authority. This is not a hiring commitment: headcount follows workload, budget and revenue. Fill the blank `Assigned to` cells before using the gates.

AI agents that carry out the digital roles are in [`.claude/agents/`](../../.claude/agents/). They are listed in [section 8](#8-roles-for-ai-agents).

---

## 0. Where this pushes back on the original brief

The brief lists about 70 roles. A single café with a growing web platform cannot fund or coordinate that many people, and adding people this early slows decisions down more than it improves quality. So the design follows four rules.

1. **Roles are hats, not hires.** Every role exists so that ownership is clear, but at the current stage about 7 people wear all of them.
2. **Independence is the one thing that is never consolidated.** Whoever builds a change cannot test or approve it. Most other roles can be combined.
3. **Simulated feedback is never a substitute for real gamers.** The AI gamer personas are a cheap filter to use before real playtesting. They are labelled `SIMULATED` and cannot satisfy the gamer gate on their own.
4. **Physical operations stay human:** the café floor, hardware, cash, safety and real-device testing.

There are also two risks the brief does not mention, and both need an owner now.

- **Legal exposure of reward mechanics.** Spin, Draws, Happy Tickets, Vault and any prize that has cash value can fall under Indian rules on games of chance and lotteries. Real-money online gaming is restricted by central law, which matters for how emiguildwars.in makes money. Before adding any prize with cash value or any paid entry to a chance-based mechanic, get a written opinion from a lawyer. The Legal and Compliance hat owns this.
- **Reward liability is a financial number, not just a game-design number.** Every EMIC, ticket and free hour in circulation is future revenue given away. The CFO hat tracks it monthly next to cash.

---

## 1. Organisational chart

```
                          FOUNDER / CEO  (final authority)
              also acting CPO + Game Director + CMO at current stage
                                     │
   ┌──────────────┬──────────────┬───┴──────────┬──────────────┬──────────────┐
TECHNOLOGY     GAME STUDIO    OFFLINE OPS     MARKETING      FINANCE     CUSTOMER EXP.
(CTO hat)      (Game Dir.)    (COO hat)       (CMO hat)      (CFO hat)   (CX lead hat)
Lead Engineer  Founder +      Store Manager   Content lead   Founder +   Store Manager
+ engineers    AI studio      + floor staff   + freelancers  external CA + front desk
               agents         + technician    + AI studio    + AI analyst + AI drafter

 ─────────────────────── INDEPENDENT (report to Founder, not to CTO) ───────────────────────
   QA TEAM (3 gates)              GAMER PANEL (3 real humans)        SENIOR REVIEW BOARD
   T1 Functional                  G1 Casual                          5 lenses: technical,
   T2 Adversarial/Security        G2 Competitive                     business, game design,
   T3 Performance/UX              G3 Hardcore/Progression            security/risk, CX
```

QA, the gamer panel and the review board report **directly to the founder**. Engineering cannot overrule a QA block, and a QA block can be lifted only by fixing the issue or by an explicit, written founder decision to accept the risk. Sev-1 issues cannot be waived (see section 14).

---

## 2–3. Departments, roles and responsibilities

Each table maps the full role list from the brief to the **hat** that covers it now.

### Executive

| Role | Hat now | Core responsibility |
|---|---|---|
| CEO | Founder | Vision, final decisions, capital allocation |
| COO | Store Manager (ops) + Founder (strategy) | Café operations, staffing, SOPs |
| CTO | Lead Engineer | Architecture, infrastructure, engineering quality, on-call |
| CFO | Founder + external CA | Cash, profit and loss, pricing, reward liability, tax |
| Chief Product Officer | Founder | Roadmap, deciding what *not* to build |
| Game Director | Founder (AI studio assists) | Gameplay direction, economy sign-off |
| CMO | Founder (content lead executes) | Brand, growth budget |

### Technology (emiguild.in, emiguildwars.in)

| Roles from brief | Hat now | Human / AI |
|---|---|---|
| Principal Architect, Database Engineer, Performance Engineer | Lead Engineer, assisted by `architect` agent | Hybrid |
| Senior Full-Stack, Frontend, Backend, Payment and Integration | Lead Engineer + Engineer 2 (Claude Code implements) | Hybrid |
| UI/UX Designer, Accessibility and Mobile Specialist | Engineer 2, with `qa-performance-ux` reviewing | Hybrid |
| DevOps and Infrastructure | Lead Engineer (Vercel, Postgres, migrations) | Human-owned |
| Cybersecurity Engineer | `qa-adversarial` agent + Lead Engineer | Hybrid |
| Data Analytics Engineer | `business-analyst` agent | AI, human-reviewed |

Responsibilities: both sites stay secure and fast on low-end Android over 4G. Production migrations follow the coordinated rollout in [november-release-checklist.md](../november-release-checklist.md). One engineer is on call during opening hours.

### Game studio

| Roles from brief | Hat now | Human / AI |
|---|---|---|
| Senior Game Designer, Gameplay Mechanics Architect, Character and Ability Designer, Narrative and Lore Writer, Player Retention Specialist | `game-designer` agent → Founder approves | AI drafts, human decides |
| Game Balance, Economy and Monetization, Rewards and Progression | `game-economy` agent + `scripts/simulate-*.ts` → Founder | AI drafts, human decides |
| Competitive Gaming and Matchmaking | `game-designer` (Wars) + Tournament Coordinator (café) | Hybrid |
| Anti-Cheat and Exploit Prevention | `qa-adversarial` + `game-economy` | AI |
| Game UI/UX, Animation and VFX | Engineer 2 + freelance artist per project | Human |

Every mechanic is judged on five things: fairness, fun, sustainability (reward cost per active player), replayability and abuse potential. Monetisation that makes the game worse for non-payers needs review-board sign-off.

### Offline café operations

| Roles from brief | Hat now | Human / AI |
|---|---|---|
| Store Manager, Inventory and Asset Manager, Customer Experience Executive | **Store Manager** | Human |
| Shift Supervisor, Front Desk and Booking, Gaming Floor Assistant | **Floor Executive** ×2 (one per shift; the senior one supervises) | Human |
| PS5 and Hardware Technician, Network and IT Support | **Technician** on part-time or on-call retainer | Human |
| Tournament and Event Coordinator | Store Manager, with Content lead promoting | Human |
| Housekeeping and Hygiene | Part-time housekeeping | Human |

### Marketing and creative

| Roles from brief | Hat now | Human / AI |
|---|---|---|
| Growth Strategist, Content Strategist, Scriptwriter, Copywriter | `marketing-studio` agent drafts → Content lead edits | Hybrid |
| Instagram and Social Media Manager, Community Manager | **Content lead** (part-time or freelance) | Human (the voice must be real) |
| Graphic Designer, Video Editor, Trailer Director | Freelance per piece; AI for drafts and storyboards | Human final |
| Performance Ads Specialist | Founder runs small Meta and Google tests; specialist once spend passes the trigger in section 11 | Human |
| Brand Quality Reviewer | `marketing-studio` review mode + Founder | Hybrid |
| Marketing Analytics | `business-analyst` agent | AI |

Rule: any post that promises rewards, prizes or prices is checked against the live rules by the `game-economy` owner before it goes out.

### Finance and business

| Roles from brief | Hat now | Human / AI |
|---|---|---|
| Financial Controller, Pricing Strategist, Revenue Optimisation | Founder (CFO hat), `business-analyst` supplies analysis | Hybrid |
| Business Intelligence, Fraud and Risk Analyst | `business-analyst` agent | AI, human-reviewed |
| Accountant | External CA on retainer (GST, books, filings) | Human |
| Legal and Compliance | External lawyer for each engagement (T&Cs, reward mechanics, privacy) | Human |

### Customer experience

| Responsibility | Owner |
|---|---|
| First-line support (desk, WhatsApp, Instagram DMs) | Floor Executive on shift; `cx-support` drafts replies |
| Booking and payment disputes, refunds | Store Manager, within the limits in section 5 |
| Loyalty and reward issues | Store Manager → Lead Engineer if a data fix is needed |
| Feedback collection, satisfaction, retention | Store Manager (monthly summary prepared with `cx-support`) |
| Community moderation | Content lead |

---

## 4. Reporting hierarchy

- Store Manager → Founder. Floor Executives, Technician and Housekeeping → Store Manager.
- Engineers → Lead Engineer → Founder.
- Content lead and freelancers → Founder.
- External CA and lawyer → Founder.
- **QA countersigners, gamer panel and review board → Founder directly.** None of them report to the person whose work they check.

## 5. Decision-making authority

| Decision | Proposes | Must review | Can block | Decides |
|---|---|---|---|---|
| Production deploy or migration | Lead Engineer | T1, T2, T3 (+ gamer panel if gameplay changes) | Any QA gate | Founder |
| Reward or economy change (weights, EMIC, tickets, Tower, Draws, pity) | `game-economy` / Founder | Simulation run, T2, CFO hat | T2 on any exploit | Founder |
| New game or mechanic | Game studio | Review board, gamer panel | Review board (block needs evidence) | Founder |
| Price change | CFO hat | `business-analyst`, Store Manager | — | Founder |
| Refund ≤ ₹500 *(proposed)* | Floor Executive | — | — | Floor Executive |
| Refund ≤ ₹2,000 *(proposed)* | Floor Executive | — | — | Store Manager |
| Refund > ₹2,000 or a chargeback | Store Manager | — | — | Founder |
| Take a station offline (fault or safety) | Anyone on the floor | — | — | Immediate, then report |
| Pause a reward feature flag in an incident | On-call engineer | — | — | Immediate, then tell the Founder within 30 min |
| Public post that mentions prizes or prices | Content lead | `game-economy` owner checks facts | Fact check | Content lead |
| Hiring | Department head | CFO hat | — | Founder |
| Paid ad spend above the monthly budget | Content lead / ads | CFO hat | — | Founder |

## 6. Mandatory and optional roles

**Mandatory now:** Founder/CEO · Lead Engineer · Store Manager · Floor Executive ×2 · Technician (on call) · Housekeeping (part-time) · external CA · three QA gates · three real gamers · review board (as the AI agent plus a monthly human pass).

**Optional now, needed at expansion:** full-time QA engineer · dedicated designer · performance ads specialist · community manager for Wars · game designer (human) · BI analyst · lawyer on retainer · shift supervisor as a separate role.

**Not needed until multi-store or a large Wars player base:** separate CTO/COO/CFO/CPO executives · cybersecurity engineer · matchmaking specialist · trailer director · animation/VFX staff · fraud analyst as a person.

## 7. Roles that can be combined

| Combination | Why it is safe |
|---|---|
| Store Manager = COO (ops) + Inventory + CX Executive + Event Coordinator | Same physical location, same daily cadence |
| Floor Executive = Front Desk + Floor Assistant + Shift Supervisor (senior) | One person can run a single-floor café shift |
| Technician = PS5/Hardware + Network/IT | Same skills, low weekly volume |
| Lead Engineer = Architect + Backend + DevOps + DB | Small codebase; the AI architect agent adds a second view |
| Content lead = Social + Community + Copy + Content Strategy | One brand voice |
| Founder = CEO + CPO + Game Director + CMO + CFO | Normal at this stage; the review board offsets the concentration |

**Never combine:** implementer + tester of the same change · implementer + final approver · cash handling + revenue reconciliation (the Store Manager reconciles the Floor Executive's cash; the Founder spot-checks the Store Manager) · an economy designer approving their own economy without a simulation.

## 8. Roles for AI agents

These live in `.claude/agents/` and are called from Claude Code. Each one starts with a fresh context, which is what makes it useful as an independent check.

The Prompt Engineer reviews intake first and hands a short brief to the full-stack lead. The lead coordinates the first review and defines the evidence QA needs to verify the outcome.

| Agent | Covers | Can edit code? |
|---|---|---|
| `prompt-engineer` | First review of intent, scope, existing product patterns, and acceptance checks | No |
| `design-editor` | First-pass review of generic copy, templated UI, and visual clutter | No |
| `color-design` | First-pass palette, contrast, and visual hierarchy alongside psychology | No |
| `architect` | Architecture, DB, performance, payments design review | No |
| `qa-functional` | Tester 1 | No (runs tests) |
| `qa-adversarial` | Tester 2, anti-cheat, security | No (runs tests) |
| `qa-performance-ux` | Tester 3 (code and throttled-browser level) | No |
| `gamer-casual-sim`, `gamer-competitive-sim`, `gamer-hardcore-sim` | **Simulated** gamer perspectives, before real playtests | No |
| `game-designer` | Mechanics, balance, characters, progression, lore, retention | Docs only |
| `game-economy` | Economy, rewards, monetisation, simulations | Docs only |
| `review-board` | Five-lens independent challenge | No |
| `release-manager` | Release record, gate evidence check | Docs only |
| `marketing-studio` | Scripts, captions, copy, brand review | Drafts only, never posts |
| `business-analyst` | KPIs, pricing, fraud and risk analysis | No |
| `cx-support` | Reply drafts, complaint triage, FAQ | Drafts only, never issues refunds |

The main Claude Code session, directed by an engineer, does the implementation.

## 9. Roles that need actual humans

- All café staff: floor, cash, hardware, hygiene, safety, events.
- The **three gamers.** Genuine playtesting means real people. Recruit regular customers, not staff or developers' friends, and pay them in play hours.
- The **Tester 3 real-device pass** on an actual low-end Android phone. The current verification docs already note that physical low-end Android performance remains unmeasured.
- A **named human countersigner** for each QA gate who did not implement the change.
- Anything with legal or tax weight: the CA and the lawyer.
- The public voice of the brand: Content lead and community moderation.
- Final decisions: the Founder.

## 10. Minimum viable team (now)

| # | Person | Hats | Assigned to |
|---|---|---|---|
| 1 | Founder | CEO, CPO, Game Director, CMO, CFO | |
| 2 | Lead Engineer | CTO, architect, backend, DevOps | |
| 3 | Engineer 2 | Frontend, UI/UX, mobile; **functional QA countersigner** for changes they did not write | |
| 4 | Engineer 3 / contributor *(if available)* | Adversarial and performance QA countersigner; real-device testing | |
| 5 | Store Manager | COO-ops, CX lead, inventory, events | |
| 6–7 | Floor Executives ×2 | Desk, floor, shift supervision | |
| 8 | Technician (retainer) | PS5, controllers, network | |
| 9 | Housekeeping (part-time) | Hygiene | |
| 10 | Content lead (part-time or freelance) | Instagram, community, copy | |
| — | External CA | Accounts, GST | |
| — | Gamer panel ×3 | Casual / Competitive / Hardcore | |
| — | AI agents | Section 8 | in repo |

Git history shows several active code contributors. If only two humans write code, they countersign each other's changes, and any change that touches rewards or payments additionally needs the Founder to read the `qa-adversarial` report.

## 11. Recommended team for expansion

Add these roles when the trigger is met, not before.

| Add | Trigger |
|---|---|
| Full-time QA engineer | Releases every week, or Wars has active daily players |
| Shift Supervisor (separate role) | Open more than 12 hours a day, or more than 10 stations |
| Performance ads specialist | Ad spend above ₹30k/month for 2 consecutive months |
| Community manager (Wars) | Wars Discord or community above about 1,000 members |
| Human game designer | Wars reaches its first monetised season |
| Designer / video editor (in-house) | More than 20 creative pieces a month |
| BI analyst (human) | Second café, or about ₹10L/month revenue |
| Separate COO / CTO executives | Second café, or more than 15 staff |

## 12. Daily, weekly and monthly responsibilities

| Cadence | Ops | Tech | Game studio | Marketing | Finance / CX |
|---|---|---|---|---|---|
| **Daily** | Opening checklist (power, consoles, controllers charged, network, hygiene). Reconcile online and walk-in bookings. Closing cash reconciliation. Shift handover note. | Check error logs, failed payments and stuck bookings. On call during opening hours. | Watch reward issuance for anomalies (spikes, retries, receipt conflicts). | 1 post or story. Reply to DMs within 2 hours during opening hours. | Front desk logs complaints. Store Manager reviews refunds. |
| **Weekly** | Deep-clean controllers and headsets. Hardware inspection log. Staff roster. | Release window (only if all gates pass). Dependency and security review. Backup restore spot-check. | Read the week's economy numbers. Bring proposals to the review board. | Plan the content calendar. Review ad results. | KPI snapshot via `business-analyst`. Complaint trends. |
| **Monthly** | Asset audit (consoles, controllers, games). Plan maintenance and replacements. Tournament or event. | Performance audit on a real low-end device. Access review (who has admin or DB rights). | Rerun economy simulation with live configuration. Gamer panel session. | Monthly growth review: cost per booking, repeat-visit rate. | Profit and loss with the CA. Reward-liability report. Pricing review. Review-board pass on the roadmap. |

## 13. KPIs by department

| Dept | KPIs (set targets after one month of baseline data) |
|---|---|
| Technology | Booking success rate · payment failure rate · uptime during opening hours · p75 load time on throttled 4G mobile · escaped Sev-1/Sev-2 defects · changes rolled back |
| Game studio | D1/D7/D30 return rate · daily active users per feature · EMIC/tickets issued vs redeemed (inflation) · reward cost as % of revenue · exploit incidents |
| Offline ops | Station utilisation % by hour (peak and off-peak) · station downtime hours · controller failures/month · cash reconciliation variance · checklist completion |
| Marketing | Cost per booking · new-customer bookings/month · follower→booking conversion · repeat-visit rate · content pieces shipped |
| Finance | Gross margin · revenue per station-hour · opex/revenue · ad ROI · outstanding reward liability (₹ equivalent) |
| Customer exp. | First response time · resolution time · refund rate · Google rating · complaints per 100 bookings |
| QA | Defects found before release vs after · gate turnaround time · real-device pass completed (yes/no) |

## 14. Quality assurance and release approval

**Severity**

- **Sev-1:** money or rewards can be wrongly created, lost or duplicated · data loss or leak · authorisation bypass · booking or payments down. *Cannot be waived.*
- **Sev-2:** a core journey is broken for a group of users · wrong availability or price shown · a serious low-end-device failure. *Waived only by a written Founder decision with a fix date.*
- **Sev-3/4:** cosmetic or minor. Logged, does not block.

**Gates for every production release**

1. **Independent code review** by someone other than the author (`/code-review` plus a human reviewer on the PR).
2. **T1 Functional:** the `qa-functional` report, countersigned by a non-implementer.
3. **T2 Adversarial:** the `qa-adversarial` report, countersigned. Mandatory for anything touching rewards, payments, bookings, auth or admin.
4. **T3 Performance/UX:** the `qa-performance-ux` report plus a real low-end Android check for UI changes.
5. **Gamer panel** (gameplay changes only): feedback from three real gamers. Simulated persona feedback may be attached but is labelled and does not count.
6. **Release record** compiled by `release-manager`, then Founder approval.

**Evidence rules** (inherited from the existing release docs)

- Only claim results from checks that were actually run in this cycle. Local screenshots are not evidence of a deployment, and mocked browser results are not transaction evidence.
- Local compile check: `npx next build --webpack`. **Never use `npm run build` as a check**, because it runs production migrations.
- Tests run against disposable databases only.

**Release record template** (save as `docs/releases/YYYY-MM-DD-<name>.md`)

```
Change / PR:                Author(s):
Code review:   reviewer ____  result ____
T1 Functional: agent report link ____  countersigned by ____ (not author)  PASS/BLOCK
T2 Adversarial: ____  countersigned by ____  PASS/BLOCK
T3 Performance/UX: ____  real device: model ____ network ____  PASS/BLOCK
Gamer panel (if gameplay): G1 ____ G2 ____ G3 ____ (real humans, dates)
Open Sev-2 waivers (Founder-signed, fix date):
Rollback plan:
Founder approval: ____  date ____
Post-release check (24h): ____
```

## 15. Emergency response and escalation

| Incident | First action (within minutes) | Owner | Escalate to Founder |
|---|---|---|---|
| Reward exploit or duplication | Pause the relevant flag (e.g. `happy_tickets_enabled`). Keep receipts. **Do not wipe balances.** | On-call engineer | Immediately |
| Double charge or payment failure spike | Stop new payments if systemic. List affected orders. | Lead Engineer | Immediately |
| Booking site down | Switch to the paper/Excel booking log at the desk. Status note on Instagram story. | Engineer + Floor Executive | Within 15 min |
| Café internet outage | Offline booking log. Re-enter bookings when back online. Check for double bookings. | Floor Executive → Technician | Within 30 min |
| Suspected data breach or leaked credentials | Rotate secrets. Revoke sessions. Preserve logs. | Lead Engineer | Immediately. The lawyer decides on notification duties. |
| Electrical, hardware or safety hazard | Power off the station and clear the area. | Anyone on the floor | Immediately |
| Customer injury, fight or harassment | Ensure safety. Call emergency services if needed. Record the incident. | Store Manager | Immediately |
| Social media crisis or viral complaint | No public argument. One holding reply. Gather facts. | Content lead | Within 1 hour |

After any Sev-1 incident, hold a no-blame review within 3 days: what happened, why the gates missed it, and one concrete prevention step.

## 16. Hiring priorities (in order)

1. **Store Manager.** The café's revenue and reputation depend on how each day is run.
2. **Floor Executives ×2.** Cover every opening hour.
3. **Technician retainer.** Station downtime directly costs revenue.
4. **Three real gamers.** Cheap, and the only source of genuine player feedback.
5. **Content lead (part-time).** Brings in customers.
6. **A non-implementing QA countersigner** if fewer than two humans write code.
7. Everything in section 11, by trigger.

## 17. Estimated monthly costs

**Assumptions:** one café in an Indian city, 2026 market ranges, about 6–10 stations, part-time where noted. **These are rough ranges, not quotes.** Check local rates before you budget. Engineering pay, AI tooling and hosting are left as fill-ins because they depend on your arrangements and current plans.

| Item | ₹/month (low – high) |
|---|---|
| Store Manager | 25,000 – 40,000 |
| Floor Executives ×2 | 26,000 – 40,000 |
| Housekeeping (part-time) | 6,000 – 10,000 |
| Technician (retainer) | 5,000 – 10,000 |
| Content lead (part-time or freelance) | 15,000 – 30,000 |
| Video editing (about 8 reels at ₹1.5k–3k) | 12,000 – 24,000 |
| CA retainer | 3,000 – 8,000 |
| Gamer panel (3 × 4 play-hours as store credit, mostly off-peak) | ~1,200 – 1,800 (opportunity cost) |
| **Subtotal (cash)** | **≈ 93,000 – 1,64,000** |
| Engineering pay | fill in: ₹0 for unpaid partners, or ₹40k–1.2L per paid developer |
| AI tooling (Claude plan) and hosting/DB | fill in from current invoices |
| Ad spend | budgeted separately; start small and scale on cost per booking |

One-time: a low-end Android test phone (₹7,000–10,000) and a legal opinion on T&Cs and reward mechanics (₹15,000–50,000 per engagement).

Expansion roles (section 11) would add roughly ₹2.1L–3.9L/month all-in at the same market ranges.

## 18. Communication and collaboration

- **Code:** every change goes through a GitHub PR, `Development` → `main`. No direct pushes to `main`. Release records live in `docs/releases/`.
- **Chat:** separate WhatsApp groups for Ops (shift handovers, issues), Tech, and **Incidents**. The Incidents group is for incidents only, and every incident gets a closing message.
- **Shift handover:** a written note covering cash, faulty stations, pending bookings and complaints.
- **Weekly 30-minute sync** (Founder, Lead Engineer, Store Manager, Content lead): KPIs, blockers, next release.
- **Decision log:** major decisions go in `docs/team/decision-log.md`, one line each with the date, the decision, who decided, and the reason or the challenge it overrode.
- **Review board:** monthly roadmap review, plus a review on demand for any major feature before implementation starts (workflow step 4–5).
- **Feedback independence:** gamer panel sessions are run by the Store Manager, not by engineers. Raw feedback is recorded before anyone from development responds.

---

## Mandatory execution workflow (summary)

Identify → requirements → proposal → **feasibility (architect, game-economy, business-analyst)** → **challenge (review-board)** → approve → build → **independent code review** → **T1/T2/T3** → **gamer panel** if gameplay changes → fix → **release record and Founder approval** → marketing prep (`marketing-studio`, fact-checked) → release → monitor 24 h / 7 d → improve from measured evidence.

No critical issue is shipped just to meet a deadline.
