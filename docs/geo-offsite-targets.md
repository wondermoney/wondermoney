# Off-site mention targets for AI visibility

Where WonderMoney needs to be mentioned off its own site to show up in AI answers about budgeting
apps in Portugal. These targets are the third-party posts, videos and threads that already rank for
those questions or get cited in the answers. Issue #935, part of #929.

**Why off-site.** Across 75k brands, Ahrefs found that branded web mentions (r ≈ 0.66–0.71) and
YouTube mentions (≈ 0.74) correlate with AI visibility far more than backlinks do
([Ahrefs](https://ahrefs.com/blog/ai-brand-visibility-correlations/)). AI search engines also prefer
earned, third-party media over a brand's own pages ([arXiv:2509.08919](https://arxiv.org/abs/2509.08919)).
Detail is in [`research/geo-state-of-the-art.md`](../research/geo-state-of-the-art.md) §4.2 and §4.4.

**How this was gathered (2026-12-01).** Google results come from Google.pt (`gl=pt`, `hl=pt-PT`,
top 10, in the user's own browser, so possibly personalised). The AI sample is four **Google AI Mode**
prompts, listed below as A1–A4. Perplexity asked for a sign-in, so it wasn't sampled. ChatGPT
wasn't sampled because it would have written to the user's account history. Reddit and Perplexity
pages couldn't be opened directly, so Reddit threads are known only from their Google titles. As
of that date, WonderMoney has no third-party mentions on Google or in any AI answer sampled.
Re-sample on the schedule in [`ai-referral-measurement.md`](ai-referral-measurement.md) §3.

| Id | AI Mode prompt | Sources cited |
|---|---|---|
| A1 | qual a melhor app para gerir o orçamento familiar em Portugal? (pt) | financialoptions.pt guide, r/literaciafinanceira `18sqd06`, comparaja.pt, catpoupanca.pt, navefi.com, thecaravelapp.com, YouTube `ZtsYHwFA68s` ("Best Finance Apps in 2026") |
| A2 | best budgeting app for expats living in Portugal (en) | toshl.com, budgetbakers.com, ynab.com, actualbudget.org, revolut.com best-budget-planner, edenred.pt, moneydy.com, trybica.com, wallybudgeting.app |
| A3 | alternativa gratuita ao YNAB que funcione com bancos portugueses (pt) | actualbudget.org, firefly-iii.org, enablebanking.com, spiir.com |
| A4 | best free open source self-hosted personal finance app in Europe (en) | actualbudget.org, firefly-iii.org, sure.am, fava, ssdnodes.com/learn, suprascribe.com, pare.money |

Actual Budget holds the "free, open source" slot in A1, A3 and A4. That's the slot WonderMoney
competes for, so pitch it next to Actual Budget, not against YNAB.

**Legend.** **Two-way** means a placement is realistic. **One-way** means there's no realistic path
(a competitor's or bank's own content, a stale page, or a US-only list); watch these, don't pitch
them. **The pitch, in one line:** free and open source (AGPL-3.0), self-hostable, read-only Open
Banking to European banks, net worth, budgets and investments in one place, pt-PT first, with
40+ free Portuguese money tools and datasets on wonder.money.

**Ground rules.** Every reply, post and email says the sender maintains WonderMoney. No paid or
undisclosed placements, and no sock-puppet accounts: Google warns against manufactured mentions,
and Reddit communities ban accounts that astroturf. Log each contact in the issue: date, target,
channel and outcome.

## 1. Priority two-way targets

| # | Target | Why it matters | First action |
|---|---|---|---|
| 1 | r/literaciafinanceira app threads, led by [`18sqd06`](https://www.reddit.com/r/literaciafinanceira/comments/18sqd06/recomendam_alguma_app_para_apontar_gastos/) | #1 on Google.pt for "melhor app finanças pessoais", "melhor app orçamento familiar" and "app para controlar despesas"; cited in A1 | Read the sub's self-promotion rules. Answer the newest open app thread with a disclosed, useful reply (which apps sync with which Portuguese banks), WonderMoney included. Don't bump archived threads. |
| 2 | [comparaja.pt, "As 4 melhores apps de finanças pessoais em 2026"](https://www.comparaja.pt/financas-pessoais/artigos/apps-financas-pessoais) | #2 for three PT queries; cited in A1. Lists Toshl, YNAB, Home Budget and Wally, with no free open-source or PT-first option | Email the editorial team with a short pitch to add a free, open-source, PT-first app with Open Banking, offering screenshots and a test account. |
| 3 | [catpoupanca.pt, "As melhores apps de finanças pessoais"](https://catpoupanca.pt/apps-financas-pessoais/) | #5 on Google.pt; cited in A1. An independent PT blogger with a newsletter, with a "E se preferires o Excel?" section | Personal email to the author proposing WonderMoney for the list (free, imports CSV, exports to a spreadsheet). Offer a guest piece for the newsletter. |
| 4 | [financialoptions.pt, "Apps e ferramentas para controlar despesas"](https://www.financialoptions.pt/guias/apps-ferramentas-controlar-despesas/) (July 2026) | The first source cited in A1. Its table compares Portuguese bank sync, price and best use | Use the contact form: ask to add a row (free, Open Banking to PT banks, open source), with sources for each cell. |
| 5 | Gonçalo Malheiro, [@GoncaloMalheiro_](https://www.youtube.com/@GoncaloMalheiro_) (32.5k subscribers) | Has a video titled "As Melhores Aplicações de Finanças Para Portugueses em 2026", the exact query, in PT-PT | Email through the channel's business contact: offer a walkthrough and early access for his next roundup or an update to this one. |
| 6 | [selfh.st](https://selfh.st) (weekly "Self-Host Weekly" newsletter, apps directory, [@selfhst](https://www.youtube.com/@selfhst) 3.7k subscribers) | The self-hosting community's news source. AI answers like A4 lean on self-hosting roundups | Submit WonderMoney to the selfh.st apps directory and send the newsletter a release note (Docker setup, AGPL). |
| 7 | r/selfhosted, [`1pj81nl` "best open source self-hosted money…"](https://www.reddit.com/r/selfhosted/comments/1pj81nl/what_is_the_best_open_source_selfhosted_money/) | #1 on Google.pt for "self-hosted budgeting app"; in A4, AI Mode recommends the same set this thread discusses | Check r/selfhosted's current rules for new-project posts. Post a disclosed launch post on the allowed day, and reply in the thread if it's still open. |
| 8 | Luís Pinto TekTest, [@LuisPintoTekTest](https://www.youtube.com/@LuisPintoTekTest) (51k subscribers) | A PT tech channel that covers both personal finance (mortgages, investing) and Synology, so self-hosting a finance app fits both of its audiences | Pitch a "self-host your finances on a Synology" video and supply the Docker Compose file. |
| 9 | Contas-Poupança, [contaspoupanca.pt "indexado ou fixo?"](https://contaspoupanca.pt/casa/2025-03-06-eletricidade--escolho-tarifario-indexado-ou-fixo---fever) and Pedro Andersson, [@PedroAnderssonDicasDePoupanca](https://www.youtube.com/@PedroAnderssonDicasDePoupanca) (90.6k subscribers) | #2 on Google.pt for "tarifa indexada vs fixa". The article is from March 2025, so its figures are stale, and the channel has an electricity "qual é a empresa mais barata" video | Pitch the 12-month OMIE-PT index and the indexed-vs-fixed comparison as the data for an update. See §5. |

Next in line: Finanças do Bernardo (§3), Catarina Machado (§3), pplware (§2), the
directories (§6).

## 2. Comparison posts and listicles

Positions are Google.pt, 2026-12-01. "AI" marks a source cited in A1–A4.

| URL | Why it ranks | Way | Path |
|---|---|---|---|
| comparaja.pt …/apps-financas-pessoais | Comparison-site authority, titled 2026; #2 on 3 queries; AI | Two | Priority #2 |
| catpoupanca.pt/apps-financas-pessoais | PT blog, 2026, has an Excel section; #5; AI | Two | Priority #3 |
| financialoptions.pt …/apps-ferramentas-controlar-despesas | Fresh (July 2026), with a table on PT bank sync; AI | Two | Priority #4 |
| [deco.proteste.pt, best apps 2025](https://www.deco.proteste.pt/investe/investimentos/mercados-moedas/analises/2025/04/melhores-apps-financas-pessoais) and ["3 opções seguras"](https://www.deco.proteste.pt/familia-consumo/orcamento-familiar/noticias/apps-financas-pessoais-3-opcoes-seguras-gerir-seu-dinheiro) | Consumer-association trust; #3–4, and #1 for "alternativa excel orçamento familiar" | Two (long shot) | Ask DECO's test team to include WonderMoney in the next app security test. Expect months, not weeks. |
| [pplware.sapo.pt, finance apps](https://pplware.sapo.pt/sapo/sapo-apps/gestao-financas-pessoais-melhores-apps-software-chaves/) | A large PT tech site, and it has reviewed a single PT app before (Boonzi) | Two | Send a news tip about a PT-first, open-source finance app, with screenshots |
| [4gnews.pt "apps que mostram para onde vai o teu dinheiro"](https://4gnews.pt/estas-apps-mostram-para-onde-vai-o-teu-dinheiro-e-como-poupar/) | #3 for "ynab alternativa portugal" | Two | Pitch to the editor, framed as a free YNAB alternative |
| [idealista.pt/news "apps… poupar em 2026"](https://www.idealista.pt/news/node/73222) | News-site authority, written for 2026 | Two | Combine with the §5 data pitch to the newsroom |
| [e-konomista.pt best apps](https://www.e-konomista.pt/as-melhores-apps-para-gerir-financas-pessoais/) | Evergreen finance content site | Two | Ask to add WonderMoney at the next update |
| [ssdnodes.com/learn self-hosted budgeting apps](https://www.ssdnodes.com/learn/self-hosted-budgeting-apps) | A hosting company's tutorials; AI (A4) | Two | Offer a guest tutorial: deploy WonderMoney on a VPS |
| [dev.to/selfhostingsh "Personal finance: pick the right tool"](https://dev.to/selfhostingsh/personal-finance-2mp0) | Ranks for Firefly/Actual alternatives | Two | Comment with a disclosed note, or ask the author to add it |
| [awesome-selfhosted money tag](https://awesome-selfhosted.net/tags/money-budgeting--management.html) | #6 for "self-hosted budgeting app" | Two (later) | §6 |
| navefi.com, trybica.com, thecaravelapp.com, moneydy.com, buxfer.com, visorfinance.app, budgero.app, spentio, portofelo, penge.app, getfinny, freenance | Competitors' own SEO pages (some AI) | One | Watch only |
| santander.pt/salto, cofidis, montepio, edenred.pt, revolut.com best-budget-planner | Banks' own content (edenred and revolut are AI in A2) | One | Watch only |
| [expresso.pt 2018 "11 apps"](https://expresso.pt/dossies/diario/2018-09-26-11-apps-para-gerir-o-seu-dinheiro--e-poupar-) | Ranks on domain age, #4–8 | One | Stale archive page |
| Mint alternatives (Penny Hoarder, Engadget, Rob Berger, Capterra, Which?, Finder UK) | US or UK lists built around US/UK bank sync | One | Out of market |

The English "Mint alternative europe" results are r/eupersonalfinance
[`106lb5f`](https://www.reddit.com/r/eupersonalfinance/comments/106lb5f/mint_alternative_in_europe/)
at #1, then eight vendor blogs, so the reachable target there is the Reddit thread (§4).


<!-- merged from the earlier draft: unique rows/notes -->
| comparaja.pt …/apps-financas-pessoais | Comparison-site authority, titled 2026; #2 on 3 queries; AI | Two | Top 10 #2 |
| catpoupanca.pt/apps-financas-pessoais | PT blog, 2026, has an Excel section; #5; AI | Two | Top 10 #4 |
| financialoptions.pt …/apps-ferramentas-controlar-despesas | Fresh (July 2026), with a table on PT bank sync; AI | Two | Top 10 #5 |
## 3. YouTube

Subscriber counts are YouTube's own, read on 2026-12-01. AI Mode pulls YouTube videos into
these answers: A1 cites one, in English (`ZtsYHwFA68s`).

| Channel | Language and subscribers | App roundups | Way and first action |
|---|---|---|---|
| [@GoncaloMalheiro_](https://www.youtube.com/@GoncaloMalheiro_) | PT, 32.5k | Yes: "As Melhores Aplicações de Finanças Para Portugueses em 2026" | Two: priority #5 |
| [@FinancasDoBernardo](https://www.youtube.com/@FinancasDoBernardo) | PT, 112k | Yes: "A MELHOR App de Finanças", "As APPS que os Ricos Mais Usam" | Two: pitch a segment in his next apps video |
| [@literaciafinanceirabycatarina](https://www.youtube.com/@literaciafinanceirabycatarina) (Catarina Machado) | PT, 48.6k | An Excel angle: "Este Excel gratuito mudou a forma como organizo as minhas finanças" | Two: pitch WonderMoney as the next step after the spreadsheet (CSV import, free) |
| [@LuisPintoTekTest](https://www.youtube.com/@LuisPintoTekTest) | PT, 51k | Tech, AI-app roundups, Synology | Two: priority #8 |
| [@PedroAnderssonDicasDePoupanca](https://www.youtube.com/@PedroAnderssonDicasDePoupanca) | PT, 90.6k | Electricity and mortgage how-tos, not apps | Two: data pitch, priority #9 |
| [@ThisisGabrielpt](https://www.youtube.com/@ThisisGabrielpt) | PT, 203k | "Apps que me fazem ganhar dinheiro" (cashback and broker apps), plus a free finances course | Two (low fit): pitch for the course's budgeting module |
| [@DoutorFinanças](https://www.youtube.com/@DoutorFinan%C3%A7as) | PT, 22k | "3 aplicações para gerir o seu orçamento familiar" (3 years old) | Two (long shot): pitch for a refreshed edition |
| [@SerRiquinho](https://www.youtube.com/@SerRiquinho), [@sergio-rodrigues-pt](https://www.youtube.com/@sergio-rodrigues-pt), [@C%C3%AAntimoac%C3%AAntimo915](https://www.youtube.com/@C%C3%AAntimoac%C3%AAntimo915) | PT, 53k / 10k / 7.7k | Investing tools, not budgeting | Watch; pitch the broker-fee and PPR data (§5) |
| [@DBTechYT](https://www.youtube.com/@DBTechYT) | EN, 110k | Reviews self-hosted apps one at a time | Two: send the Docker Compose file and a demo instance |
| [@TechnoTim](https://www.youtube.com/@TechnoTim), [@christianlempa](https://www.youtube.com/@christianlempa) | EN, 340k / 278k | Homelab; occasional app spotlights | Two (long shot): pitch only after the selfh.st and r/selfhosted placements land |
| [@DigibaseMediaofficial](https://www.youtube.com/@DigibaseMediaofficial) | EN, 27.9k | "Actual Budget vs Firefly III (2026)": the top search result | Two: pitch a "vs Actual Budget" review. Ask up front whether reviews are paid; if so, decline or disclose. |
| [@TravelingwithKristin](https://www.youtube.com/@TravelingwithKristin), [@ExpatsEverywhere](https://www.youtube.com/@ExpatsEverywhere) | EN expat, 311k / 100k | Cost of living, not apps | One for app reviews; possible later for the net-salary and IRS tools |


<!-- merged from the earlier draft: unique rows/notes -->
| [@GoncaloMalheiro_](https://www.youtube.com/@GoncaloMalheiro_) | PT, 32.5k | Yes: "As Melhores Aplicações de Finanças Para Portugueses em 2026" | Two: top 10 #6 |
| [@LuisPintoTekTest](https://www.youtube.com/@LuisPintoTekTest) | PT, 51k | Tech, AI-app roundups, Synology | Two: top 10 #9 |
| [@PedroAnderssonDicasDePoupanca](https://www.youtube.com/@PedroAnderssonDicasDePoupanca) | PT, 90.6k | Electricity and mortgage how-tos, not apps | Two: data pitch, top 10 #10 |
## 4. Reddit

Thread IDs come from Google.pt titles. Reddit couldn't be opened directly, so check that a thread
is still open before replying. Threads more than about six months old are usually archived; for
those, start a new, disclosed thread instead.

| Thread | Ranks for, or cited in | First action |
|---|---|---|
| r/literaciafinanceira [`18sqd06`](https://www.reddit.com/r/literaciafinanceira/comments/18sqd06/recomendam_alguma_app_para_apontar_gastos/) "Recomendam alguma app para apontar gastos?" | #1 on 3 PT queries; A1 | Priority #1 |
| r/literaciafinanceira [`1fi13gn`](https://www.reddit.com/r/literaciafinanceira/comments/1fi13gn/budget_apps_100_gratuitas/) "Budget apps 100% gratuitas" | #1 for "best budgeting app portugal" | Reply if open: a free, open-source answer is exactly what it asks for |
| r/literaciafinanceira [`1bxkt1b`](https://www.reddit.com/r/literaciafinanceira/comments/1bxkt1b/) "Alternativa equivalente ao YNAB" | #1 for "ynab alternativa portugal" | Reply if open; otherwise cover it in the new thread |
| r/literaciafinanceira [`1mc7qok`](https://www.reddit.com/r/literaciafinanceira/comments/1mc7qok/), [`1kfj4sq`](https://www.reddit.com/r/literaciafinanceira/comments/1kfj4sq/), [`1oy5xmi`](https://www.reddit.com/r/literaciafinanceira/comments/1oy5xmi/), [`1ghcyss`](https://www.reddit.com/r/literaciafinanceira/comments/1ghcyss/) | #2–6 for "budgeting app portugal reddit"; `1ghcyss` #5 for "alternativa excel" | Reply in the most recent open one |
| r/literaciafinanceira [`1c72vwr`](https://www.reddit.com/r/literaciafinanceira/comments/1c72vwr/) "Tarifa indexada na eletricidade: feedback" | #3 for "tarifa indexada vs fixa" | A data reply: what indexed cost per month over the last 12 months, from the OMIE-PT index (§5) |
| r/portugal [`1mfs12w`](https://www.reddit.com/r/portugal/comments/1mfs12w/) "Lancei uma app iOS para gestão de finanças" | #4 for "budgeting app portugal reddit" | Shows that launch posts are tolerated there and rank. Make a disclosed launch post once the iOS and Android apps are public |
| r/PortugalExpats [`1m5e32m`](https://www.reddit.com/r/PortugalExpats/comments/1m5e32m/) "Subscription tracking apps that link to…" | #8 for "budgeting app portugal reddit" | Reply in English, focused on bank linking |
| r/eupersonalfinance [`106lb5f`](https://www.reddit.com/r/eupersonalfinance/comments/106lb5f/mint_alternative_in_europe/) "Mint alternative in Europe" | #1 for "mint alternative europe" | Archived (2023). A new thread, "free open-source Mint alternative with EU Open Banking", follows the sub's rules |
| r/selfhosted [`1pj81nl`](https://www.reddit.com/r/selfhosted/comments/1pj81nl/what_is_the_best_open_source_selfhosted_money/) | #1 for "self-hosted budgeting app"; A4's set | Priority #7 |

Reddit's share of AI citations swings between platforms and quarters (research §4.2: it fell in
ChatGPT and Perplexity in late 2025, while AI Mode still cites it). Treat Reddit as Google-plus-AI-Mode
exposure, not a ChatGPT lever.


<!-- merged from the earlier draft: unique rows/notes -->
| r/literaciafinanceira [`18sqd06`](https://www.reddit.com/r/literaciafinanceira/comments/18sqd06/recomendam_alguma_app_para_apontar_gastos/) "Recomendam alguma app para apontar gastos?" | #1 on 3 PT queries; A1 | Top 10 #1 |
| r/selfhosted [`1pj81nl`](https://www.reddit.com/r/selfhosted/comments/1pj81nl/what_is_the_best_open_source_selfhosted_money/) | #1 for "self-hosted budgeting app"; A4's set | Top 10 #8 |
## 5. WonderMoney's own data as the pitch

Ahrefs found that free tools are the page type AI search sends traffic to most (36% of its own AI
referrals; research §4.3). Each pitch below offers data that is maintained, has a source and is
dated, which is what a post's author can't keep current alone. The sources and refresh schedules
are in `apps/landing/AGENTS.md`.

| Target | Our data | First action |
|---|---|---|
| contaspoupanca.pt "indexado ou fixo?" (#2, March 2025) and DECO's fixed vs indexed article (#1) | The [electricity index](https://wonder.money/pt/tools/indice-da-eletricidade): OMIE-PT for 12 months, weighted by the E-REDES profile, monthly. The raw quarter-hours are public at [`/data/omie-pt-quarter-hours.json`](https://wonder.money/data/omie-pt-quarter-hours.json). Also the [tariff comparison](https://wonder.money/pt/tools/comparador-tarifarios-eletricidade) (every ERSE offer, weekly) | Send one chart, "what an indexed tariff cost each month vs the cheapest fixed offer", free to reuse with a link back |
| idealista.pt/news and comparaja.pt energy articles ("preço kWh indexado hoje", "quanto vai baixar") | The same OMIE-PT monthly series, plus Eurostat household prices | A monthly data note for the newsroom ("the cheapest hours in November"); credit WonderMoney as the source |
| r/literaciafinanceira, the community deposit-table regulars ("JRJordao" table) | The term-deposit comparison | Offer the dataset to the table's maintainer as a cross-check, not a replacement; a link from the community table is the mention |
| Investing channels (Ser Riquinho, Sérgio Rodrigues) and rankia.pt and lucrar.pt savings and broker posts | The [broker-fee comparison](https://wonder.money/pt/tools/comparador-de-corretoras) (each broker's own price list, quarterly) and the [PPR comparison](https://wonder.money/pt/tools/comparador-ppr) (CMVM list, monthly) | Pitch "every PPR's TEC and returns in one table" for their next PPR video or post |


<!-- merged from the earlier draft: unique rows/notes -->
are in `apps/landing/AGENTS.md`. Don't use or cite tiagofelicia.pt data, which is reserved; it
ranks #3 and #6 for "preço eletricidade OMIE hoje", so it's the incumbent to beat, not a target.
| literaciafinanceira.pt deposit and savings rankings (#1 and #2) | The [term-deposit comparison](https://wonder.money/pt/tools/comparador-depositos-a-prazo) (49 offers, compiled by hand from the banks' offers, as of 2026-11-19), the [deposit-rate index](https://wonder.money/pt/tools/indice-taxas-depositos-a-prazo) (ECB, monthly, automated) and [remunerated accounts](https://wonder.money/pt/tools/contas-remuneradas) | Email: "a source to add next to Economia e Finanças and Fórum do Investidor", with the refresh cadence and methodology link |
| r/literaciafinanceira, the deposit-table regulars (the "JRJordao" table that literaciafinanceira.pt links) | The term-deposit comparison | Offer the dataset to the table's maintainer as a cross-check, not a replacement; a link from the community table is the mention |
## 6. Directories (issue #935, track 2)

Do these all at once, with one entity description: the same name, the one-line pitch above,
AGPL-3.0, and `https://wonder.money` as the canonical link.

| Directory | Status (2026-12-01) | First action |
|---|---|---|
| [awesome-selfhosted](https://github.com/awesome-selfhosted/awesome-selfhosted-data) | Not eligible yet: a project's first release must be more than 4 months old. WonderMoney's first release (v1.0.0) was 2026-10-13, so it's eligible from **2027-02-13** | Open the PR on 2027-02-13 |
| [OpenAlternative](https://openalternative.co/alternatives/actual) | Not listed. It ranks for "alternatives to Actual, Firefly III, Monarch, Maybe" | Submit, linked as an alternative to YNAB, Monarch and Mint |
| [AlternativeTo](https://alternativeto.net/software/firefly-iii/) | Not listed (no result for WonderMoney) | Create the listing, mark it as an alternative to YNAB, Firefly III, Actual and Wallet, and set the EU-origin filter |
| selfh.st apps directory | Not listed | Priority #6 |
| Product Hunt | Not listed | Launch once the iOS and Android apps are public, at the same time as the r/portugal post |
| Wikidata | No item | Wait until at least two independent articles exist (notability) |

<!-- merged from the earlier draft: unique rows/notes -->
| selfh.st apps directory | Not listed | Top 10 #7 |
