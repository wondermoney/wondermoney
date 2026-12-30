# What should count as a win in WonderMoney?

Research brief · 29 December 2026 · Design follow-up on 30 December 2026

## First answer and Weekly review

[Open the four-page OpenPencil design](gamification/first-week.fig) · [Read the implementation plan for web, iOS, Android and the API](../docs/first-answer-weekly-review.md)

Since the Atlas walkthrough, `develop` has added a [weekly check-in for a waiting transaction](../docs/user-journeys.md#weekly-home-check-in). The proposed spending summary uses that space for participating members. The inbox stays available, and finishing the summary leaves individual transactions untouched.

[Try the combined web and mobile prototype](gamification/first-week.html). The same fictional account moves through setup and three Mondays. Use the date control to advance after finishing or skipping a review. All dates in the walkthrough are simulated.

1. Choose **See my spending** on web, then **See groceries** and **Done** on mobile. Seeing the report completes setup. Done clears the card on both devices.
2. Advance to **5 Jan**. The first new Monday–Sunday period is complete. Read the €82 breakdown, choose **Finish review**, then optionally enable weekly reminders on the phone.
3. Advance to **12 Jan**. Leave the phone notification alone and finish on web. Open the alert afterwards. The same €94 summary reopens, with two completed reviews.
4. Advance to **19 Jan** and skip the week. Earlier reviews still count. Reopening the skipped week is optional.

This proposal waits for a complete week of new activity before showing a review. Comparing periods makes the second review useful. Push permission is separate from progress and starts off. The prototype simulates time, permission, notifications and shared state within one browser tab.

## Original exploration

[Try the six concepts](gamification/concepts.html) · [See the overview](gamification/preview.png) · [Edit the design board](gamification/home-concepts.fig)

**Start with a finish line people can choose.** A person who came to understand spending could finish setup by seeing where their first transactions went. Opening a portfolio should have no bearing on that success. Test whether the reward is useful enough to revisit before adding points, reminders or a daily streak.

Open the HTML file locally. Choose **Compare today** and open **Build a budget from your spending**. Compare the first questions. Select **Try just the link**, open the report and go back to Home. Progress stays at 2/4. Then select **Back to concept**. Select **See my spending** on web, then **See groceries** on mobile. Finish on either. In **Weekly review**, preview a push, finish on web, then tap the old notification. Both previews use the same simulated state. On narrow screens, switch devices above the preview. All money is fictional. No account, network or notification permission is needed.

## What Home rewards today

**WonderMoney already personalizes the next action. The remaining opportunity is to personalize the finish line.** On `develop` at `2be2b3c1c`, [one shared rule](../packages/shared/lib/onboarding-goals/index.ts) uses up to two onboarding choices once transactions arrive. Spending, budgeting, seeing everything together and exploring all point to a budget. A credit card or a savings goal can add another task. A budget and a portfolio still count toward completion for everyone. The app already recognizes a first budget and a reached goal on [web](../apps/web/components/activation/MilestoneNotice.tsx) and [mobile](../apps/mobile/src/features/milestones/milestone-notice.tsx).

### What the Atlas walkthrough showed

One fictional member selected “See everything in one place” and “Understand where my money goes.” Their Everyday account had a €1,280 balance, 18 posted payments, no budget and no investments. We followed the same path on desktop web, phone web, an iPhone 16e simulator and an Android emulator. All four used English and light mode. The comparison stops at the first budget question. The [Atlas journey](../.atlas/modules/home/journeys.yaml) and [fixture notes](../.atlas/SETUP.md#spending-checklist-on-home) describe how the comparison was made. The interactive examples simplify surrounding navigation and charts.

| Moment | Desktop and phone web | iOS and Android | Design implication |
| --- | --- | --- | --- |
| [Home on web](../apps/web/components/activation/SetupChecklistCard.tsx) and [native](../apps/mobile/src/features/net-worth/home-sections.tsx) | “Finish setup” shows 2/4 with “Build a budget from your spending” underneath. | A net worth trend comes first. Scroll to see the action under “2 of 4 steps complete.” | Try one compact invitation beside the balance on desktop and directly below it on smaller screens. Keep the trend reachable. |
| Expanded checklist | Budget and investments remain. The account and transactions are complete. | The same tasks appear in the same order. | The payments already answer the person’s question. Leave “Create a budget” in This month, where all four clients already offer it. |
| First tap on the budget action | [Step 1 of 5](../apps/web/app/%5Blocale%5D/%28no-layout%29/budgets/wizard/visibility/page.tsx) asks who the budget is for. | [Step 1 of 4](../apps/mobile/src/features/budgets/budget-create-screen.tsx) asks how many people live in the household. Visibility comes at review. | Give spending the same first tap on every device. Budget creation can stay a separate, optional path. Never imply that a draft can move between these two wizards. |

**The smallest intervention** changes just the next action to “See my spending” and leaves the count alone. **First answer** also changes the count to 2 of 3, with the last step earned by viewing the result. Test them separately to learn whether the clearer link is enough. An explicit spending choice should be eligible even if it is the second goal. Keep the other goal accessible.

**One dependency surfaced during the walkthrough.** For the spending-only fixture, the category API returned €184 for seven grocery payments, €132 for dining and €100 for transport, totaling €416. Opening Reports on desktop web produced a runtime error in the flow chart. Reproduce this with no income and verify a direct category view before routing people there. The proposed Home reveal can use the category data on its own. If the result cannot load, preserve progress, explain why and allow a retry.

Today a 14-day dismissal is local to [web](../apps/web/lib/utils/useDismissibleActivation.ts) or [mobile](../apps/mobile/src/features/net-worth/use-setup-checklist-dismissal.ts). The prototype shares the proposed completion and dismissal across devices. That would require shared storage.

## Six directions, in order of ambition

![Six proposed Home experiences showing the spending report, branching questions, a forgiving weekly calendar, a category guess, a simulated month and a private constellation.](gamification/preview.png)

| Idea | How it feels | First thing to test |
| --- | --- | --- |
| **1. First answer** | “Two steps already done. What did I spend?” The last segment turns into a real breakdown. In the example, groceries account for €184 of €416 across 18 total payments. Tap through to the seven grocery payments. | Can a person name their largest recorded category, the account and the period? Can they find the report again once setup disappears? |
| **2. Money map** | Start at an account. Follow “What came in?” or “Where did it go?” Each visited branch shows its answer and becomes a shortcut. Stop after either one. | Compare with a plain list of the same two questions. Keep the map if it helps people navigate back independently. |
| **3. Weekly review** | “Three weeks reviewed in December.” An empty week stays neutral. Review a short summary, check anything unexpected and finish. One missed Monday creates no backlog. | Do people voluntarily check another week after a gap? Track unwanted reminders alongside return visits. |
| **4. Take a guess** | “How much went to groceries?” Guess 30%, see 44%, then look at where the money went. **Just show me** goes straight to the same breakdown. | Test recall against simply showing the chart. [Kim, Reinecke and Hullman, CHI 2017](https://www.hullmanlab.northwestern.edu/paper%20bayesian-perspective/2017/01/01/explaining-the-gap.html) found benefits from prediction and explanation in visualization studies. Personal finance remains an open question. |
| **5. Month replay** | Change one assumption in a closed month. With everything else fixed, reducing dining out by 25% would change recorded spending from €416 to €383. Slide either way. The original ledger never changes. | Can people explain which number is historical and which is hypothetical? Stop if anyone mistakes the difference for available money. |
| **6. Night sky** | Reveal three facts about a completed month to light up a private constellation. Collect one postcard per month. Any month can be revisited. Everyone gets the same sky regardless of wealth. | Offer this separately from a plain recap. Do people choose to keep and revisit their postcards? Never send a reminder about an uncollected star. |

The [web design guide](../apps/web/DESIGN.md) and [mobile guide](../apps/mobile/DESIGN.md) set a calm visual standard and explicitly discourage gamified styling. Keep core Home quiet. Use real figures, clear labels and a brief chart transition that respects reduced motion. **Night sky** deliberately tests an exception on an optional recap screen. All six ideas are alternatives. Home would show one at a time.

## What “done” could mean for each onboarding goal

| Stated interest | Smallest useful result | Optional next action |
| --- | --- | --- |
| See everything together | Show the recorded balance, its source and what the total includes. One account is enough to get started. | Add a missing account or explore spending. |
| Understand spending | Show the first recorded purchase and category. Use the actual breakdown once there is more to show. | Inspect the items behind a category. |
| Build a budget | Compare a chosen category’s plan with actual spending. A manual plan can stand on its own until data arrives. | Set another category or choose a budget alert. |
| Manage a credit card | Identify the next statement due date and amount if known. Explain what is missing if the statement is still open. | Request a private payment reminder. |
| Track investments and net worth | Import existing history or record an existing holding, then see the holdings already owned. | Inspect coverage and valuation dates. Never prompt for a new trade. |
| Plan for long-term goals | Name one goal and see how recorded progress relates to the target, including an unknown starting amount. | Choose when to look again. |
| Just explore | Finish a short tour with the existing [example household](../apps/web/components/example/ExampleShell.tsx), clearly separated from personal data. | Start with real data whenever ready. Demo activity never counts towards financial activation. |

With two goals, pick the result already supported by the available data. Let the person switch and keep the second path optional. With no goal, offer a question directly on Home without another onboarding form. Maintain the [existing entry choices](../apps/web/components/activation/NoAccountsCard.tsx) where available. Imported and synced data earn the same credit as manual work.

## One experience across web, iOS and Android

| Moment | Shared behavior | Platform detail |
| --- | --- | --- |
| First visit | Put one action beside or below the balance, ahead of the trend. Preserve urgent bank alerts. Credit data already present and skip any duplicate account prompt. | Web uses the space for a wider chart and keyboard access. Native stacks content vertically and keeps touch targets at least 44 points high. |
| Getting data | An opening balance can show net worth. Only qualifying spending can populate a spending chart. A pending sync stays pending. Show a recovery action for an error. | Allow someone to import a statement at a desk and see the result on a phone. Keep file, bank and manual paths available where supported. |
| First reveal | Present the same amount, dates, currency, included accounts, completeness and drill-down. Provide text equivalents and respect hidden amounts. | Use the category data behind the existing [web report](../apps/web/components/reports/reports/SpendingByCategoryReport.tsx) and [mobile report](../apps/mobile/src/features/reports/spending-by-category-report-route.tsx). An optional light haptic can accompany completion. |
| Finish, pause or resume | Keep the result accessible from Reports. Sync completion, a 14-day snooze and a permanent off switch per person and household. Refresh on focus and after a write. | Web may open details alongside the summary. Native can use a sheet. Closing either returns to the same step. |
| Shared household | Recompute financial facts from authorized data. Viewers get read-only discovery paths. A member can explore shared data without earning credit for someone else’s work. | No hidden account names, totals or reminders from a previous household after a switch. Check permissions again when opening a deep link. |

Extend the current shared checklist rule for Home. Keep the [existing plan links](../packages/shared/lib/onboarding-goals/index.ts) consistent with any emails that reuse them. Derive account and transaction facts from the product. Store only the decisions and milestones that cannot be derived, such as a viewed report, review period or snooze. A completed step should survive a device switch or a temporary outage. If the underlying data is removed, retire the old result and offer an explanation. The user should never see an obsolete total.

### A mobile advantage worth testing

The backend already [calculates weekly insights](../apps/api/src/services/budget/tenant-financial-aggregation.service.ts) and [supports weekly and monthly emails](../apps/api/src/services/email/financial-email-candidate.repository.ts). Use the same [complete Monday–Sunday period](../apps/api/src/services/budget/aggregation-periods.ts) and authorized facts. Today the [push settings](../apps/mobile/src/features/notifications/push-contract.ts) support budget, card and bank alerts. A weekly review needs a separate opt-in and an [approved destination](../apps/mobile/src/features/notifications/push-deep-link.ts).

1. After a useful review, offer **Get weekly reminders**. Explain timing and existing email settings. Ask for OS permission only after a person chooses push. Leave reminders off by default. Keep the same review on Home if permission is denied.
2. Before sending, check for useful new activity, current access, snooze, completion on either device and an existing reminder for that period. Offer email or push as alternatives. Preserve existing email choices and use both only if deliberately selected.
3. Use “Your weekly review is ready.” No amounts, merchants, account names, scores or urgency. A tap opens the authenticated review. If web already finished it, show the summary. If access changed, take the person safely to Home.

### Three more ideas to keep in reserve

- **Household handoff.** Two people privately review their own items, then meet on a shared summary limited to jointly visible data. Never expose who is behind or what an unshared transaction was.
- **The recurring payment detective.** Ask whether three similar charges are one subscription. A confirmation explains the detected pattern and previews where it would appear in the calendar. Rejecting a suggestion is an equally good outcome.
- **Teach WonderMoney once.** Correct one merchant, preview the other items a rule would affect, and choose whether to save it. A future review reports how many corrections the rule avoided. Count only matches the person can inspect and undo.

## What the experiments tell us

### Make the first win small and visible

- [Duolingo’s 2020 A/B test](https://blog.duolingo.com/improving-the-streak/) let one lesson extend a streak independently of a larger daily target. Day 14 retention rose **3.3% relative**. Fewer learners reached their full daily targets. Count a small, meaningful action and check what gets displaced.
- [Nunes and Drèze, 2006, study 1](https://faculty.wharton.upenn.edu/wp-content/uploads/2012/04/PSC.pdf) randomly distributed 300 car wash cards. With eight purchases remaining in both groups, 34% redeemed cards showing 2/10 stamps versus 19% showing 0/8. This was a loyalty promotion. For WonderMoney, give honest credit for work already done during sign-up, import or sync.
- [Duolingo’s 2022 design report](https://blog.duolingo.com/how-duolingo-streak-builds-habit/) associates a new streak animation with a 1.7% increase in new learners returning seven days later. The report offers limited methodological detail. A brief transition from an empty chart to someone’s actual breakdown is worth testing separately from the tasks themselves.

### Make returning easy after a gap

[Duolingo’s 2017 weekend experiment](https://blog.duolingo.com/how-streaks-keep-duolingo-learners-committed-to-their-language-goals/) found that learners offered a weekend break were 4% more likely to return a week later. In the last of [Silverman and Barasch’s seven studies](https://www.jackiesilverman.com/_files/ugd/0399b5_58713e2052ca4148891dbb00b30a8597.pdf?index=true), 85% of participants offered a chance to repair a broken streak picked the same game again. Without that option, 69% did. These results concern language practice and games. For money, try “Three weeks reviewed this month” and let people resume at any time.

### Measure user outcomes separately from app activity

| Evidence | What happened | Implication |
| --- | --- | --- |
| [Hashim, Scopelliti and Steinmetz, 2021, §4](https://cepr.org/system/files/2022-08/Hashim%20-%20Gamification_Can_Help_Consumers_Reach_Their_Saving_Goals.pdf) | In a four-week randomized savings study, 330 participants in the main analysis logged an average of **108.9% of their goal** with a progress bar, badges and leaderboard versus **91.4%** with the control. The effect was small (d = 0.22). Enjoyment and usage frequency showed no significant difference. | Participants entered their own savings. The study tested the whole bundle, so the value of any one feature remains unknown. |
| [Irrational Labs, 2019 budgeting trial](https://irrationallabs.com/case-studies/budgeting/) | Among 9,035 people who opted in, budget tools increased engagement over a spending summary during 13 weeks. Average spending showed no significant difference. Drop-off differed across groups. | Ask what someone learned before interpreting more visits as evidence of financial benefit. |
| [Palazzolo and Blanchard, 2024](https://www.ucdavis.edu/curiosity/gap/game-over-how-customers-respond-when-mobile-banking-app-rewards-go-dark) | During a 50-day rewards interruption at a bank, the researchers estimated a 20% drop in logins. The [natural experiment](https://poverty.ucdavis.edu/article/new-paper-affiliate-mike-palazzolo) found larger effects on newer customers. | Test what happens after the checklist disappears. |
| [UK Financial Conduct Authority, 2024, executive summary](https://www.fca.org.uk/publication/research-notes/research-note-digital-engagement-practices-trading-apps-experiment.pdf) | In a simulated trading app, points plus a prize draw produced 12% more trades and a 6% higher share of risky trades. Final portfolio risk showed no significant difference. | Keep rewards away from buying, selling, spending, money moved and investment returns. |

## UK fintech patterns to borrow

These are first-party descriptions of designs. They do not establish an effect on retention or financial wellbeing.

| Product | What a person sees | WonderMoney variation |
| --- | --- | --- |
| [Emma Quests, 2021](https://emma-app.com/blog/emma-quests-how-to-unlock-emma-features) | The historical design replaced padlocks with emoji as people tried features such as editing a category or checking a report. | Turn one real task into a discovery. After a category correction, show the revised total immediately. Leave correctly classified items alone. |
| [Monzo’s 1p Saving Challenge, 2025](https://monzo.com/blog/building-the-1p-saving-challenge) | A coin drops on the first penny. The year-long challenge can pause. | Give the first useful insight a moment of its own. Preserve it when someone takes a break. |
| [Plum’s 52-Week Challenge](https://help.withplum.com/en/articles/8707844-52-week-challenge) | A preview calendar shows each week’s commitment before opt-in. | Show all steps of an optional four-week review plan before anyone starts. Let people skip a week without a backlog. |
| [Starling Spaces](https://www.starlingbank.com/features/spaces/) | People can name and arrange spaces and optionally add a savings target. | Let someone name a goal and choose what appears first. No savings target required. |
| [Year in Monzo, 2024](https://monzo.com/blog/writing-year-in-monzo-2024) | People choose a tone for a personalized annual spending story. | Offer a private, playful monthly recap by request. Keep the default factual and avoid jokes about financial circumstances. |

## A first test

**Start with a usability test.** Give people the same fictional statement in the current flow and First answer, alternating which they try first. Ask “Which category was largest, and which payments are included?” Let them finish on the other device. Include a separate task with just an opening balance. If they can answer with less help and understand the limits of the data, test the change with new signups.

**Then compare the current checklist with First answer.** Start with people who selected spending. Assign the variant once per person across clients before the first eligible Home view. Keep the same entry options, the same ability to dismiss and the same reminder policy. Check the [existing nudge events](../packages/shared/lib/analytics/catalogue.ts) arrive from both clients before relying on them. A click alone cannot establish that the report displayed usable data.

| Question | Measure |
| --- | --- |
| Did they reach the answer? | Primary outcome for this path. Share of assigned people who see a populated spending breakdown within 24 hours of their first eligible Home view, via any entry point. Count the equivalent existing report in the control. Give both groups the full observation window. |
| Did first data arrive? | Keep the [existing 24-hour activation definition](../docs/analytics/activation-reporting.md) for eligible new signups. A booked transaction on an account of their own or a transaction in their own portfolio counts. Record data present at first exposure separately so the design gets no credit for earlier imports. |
| Did it last? | Among people with the full follow-up window, compare a voluntary report revisit during days 7–13 after signup. Ask a small sample what they remember. Test Weekly review later, with push off first. |
| Did the change get in anyone’s way? | Look at dismissals, repeated prompts, failed imports, slower Home loads, and whether someone felt judged. Check manual entry, bank sync, imports, and each platform separately. Test read-only household access without asking viewers to create data. |

Use the [analytics catalogue and consent rules](../packages/shared/lib/analytics/README.md) for any new events. Keep amounts, merchant names, guesses, text and account identifiers out of analytics. Decide the sample size from actual eligible traffic and a meaningful minimum improvement before running a split test. If evidence is limited, keep the finding qualitative.

None of these studies estimates the effect of replacing WonderMoney’s checklist. Weekly timing, goal-specific steps and the visual reward are hypotheses to test independently.
