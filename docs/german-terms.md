# German terms

The German words for WonderMoney's terms, for the web app, the mobile app, the emails and the
API's own text. They come from the marketing site's German (`apps/landing/src/locales/de`) wherever
it has the term. How German copy is written (Sie, buttons, compounds, typography, numbers) is in
[CONTRIBUTING.md](../CONTRIBUTING.md#making-a-change). A number in brackets points to a note at the
end. Nouns have their article, and their plural after a comma where it is not obvious.

## Accounts and transactions

| English | German | Use |
|---|---|---|
| account (WonderMoney sign-in) | das WonderMoney-Konto | never "Ihr Konto" alone where a bank account could be meant |
| bank account | das Bankkonto | "Konto" when the context is clear |
| current account | das Girokonto | |
| savings account | das Sparkonto | "Tagesgeldkonto" only for a product that has that name |
| credit card | die Kreditkarte | "Karte" in compounds and tight spaces |
| manual account | das manuelle Konto | |
| investment, pension, cash account (types) | Depot, Altersvorsorge, Bargeld | "Konto" is left out of a type |
| balance | der Saldo, Salden | (1); a loan's is "Restschuld" |
| opening balance, closing balance | der Anfangssaldo, der Endsaldo | |
| expected balance | der erwartete Saldo | |
| balance adjustment | die Saldokorrektur | on a loan "Korrektur der Restschuld" |
| card statement | die Kartenabrechnung | "Abrechnung" on a card's own page; its balance is "Abrechnungsbetrag" |
| card statement to pay | offene Kartenabrechnung | "Kartenzahlung" is a purchase by card |
| statement day (card) | der Abrechnungstag | |
| due date | die Fälligkeit | "Fällig am" in a form or before a date |
| overdue | überfällig | |
| minimum payment | die Mindestrate | (2) |
| credit limit | der Kreditrahmen | available credit is "Noch verfügbar" as a label beside the limit |
| transaction | die Transaktion | (3); never "Buchung" or "Umsatz" |
| payment | die Zahlung | |
| pending | vorgemerkt | a payment the bank has not booked; an invitation is "offen" |
| booked, posted | gebucht | |
| credit, debit (direction of a transaction) | der Eingang, der Ausgang | never "Haben/Soll"; a bank file's column can be "Soll/Haben" |
| income | die Einnahmen | one entry is "eine Einnahme"; (4) |
| salary, net salary | das Gehalt, das Nettogehalt | |
| expense, spending | die Ausgabe, Ausgaben | |
| transfer (between own accounts) | die Umbuchung | (5) |
| transfer (a bank payment to someone) | die Überweisung | (5) |
| deposit, withdrawal | die Einzahlung, die Auszahlung | at a cash machine "Bargeldabhebung" |
| direct debit | die Lastschrift | |
| category, subcategory | die Kategorie, die Unterkategorie | |
| uncategorised | ohne Kategorie | never "unkategorisiert" |
| assign a category | eine Kategorie zuweisen | (6) |
| tag | das Schlagwort, Schlagwörter | (7); never "Tag" |
| merchant | der Händler | the payee of a transfer is "Empfänger" |
| spent by | ausgegeben von | |
| note | die Notiz | |
| attachment | der Anhang, Anhänge | |
| receipt | der Beleg | "Beleg scannen" |
| rule | die Regel | |
| to review, needs review | zu prüfen | |
| reviewed, mark as reviewed | geprüft, als geprüft markieren | never "überprüft" |
| split (a transaction) | aufteilen, die Aufteilung | "auf Kategorien aufteilen"; (8) |
| split line | der Posten, Posten | "Posten der Aufteilung" as a heading |
| refund, reimbursement | die Erstattung | never "Rückerstattung"; reimbursed is "erstattet" |
| duplicate | das Duplikat | |
| possible match | möglicher Treffer | |
| confidence (of a match) | die Übereinstimmung | never "Sicherheit" |
| import | der Import, importieren | |
| resume import | Import fortsetzen | a button |
| column mapping | die Zuordnung | |
| bank statement (file) | der Kontoauszug, Kontoauszüge | |
| bill | die Rechnung | |
| subscription | das Abo | never "Abonnement" |
| recurring | wiederkehrend | "nicht wiederkehrend"; (9) |
| amount per occurrence | Betrag pro Zahlung | |
| suggestion, candidate | der Vorschlag | never "Kandidat" |
| example data | die Beispieldaten | the household in it is "fiktiver Haushalt" |
| returned payment | die Rücklastschrift | |
| chargeback | die Rückbuchung | a disputed card payment, not one the bank returned |
| card credit | die Kartengutschrift | |
| ready-made rules | fertige Regeln | "Regelvorlagen" in a title |
| preset rules | die Regelvorlagen | |
| parent category | die Oberkategorie | |

## Budget and cash flow

| English | German | Use |
|---|---|---|
| budget | das Budget | the feature is "Budgets" |
| over budget | über dem Budget | "{amount} over budget" is "{amount} über dem Budget" |
| over plan, on track | über Plan, im Plan | |
| shortfall | der Fehlbetrag | |
| overspent, overspending | überschritten, die Überschreitung | the budget is "überschritten", not the reader |
| left, remaining (in a budget) | übrig | "noch {amount} übrig"; the label is "Übrig" |
| planned | geplant | |
| roll over, rollover | übertragen, der Übertrag | |
| envelope method | die Umschlagmethode | |
| usual pace | das übliche Tempo | "{percent} % über dem üblichen Tempo" |
| above, below normal | mehr als üblich, weniger als üblich | |
| usually (before an amount) | meist | never "sonst" |
| savings rate | die Sparquote | "Sparrate" is a monthly amount |
| cash flow | der Cashflow | |
| money in, money out (totals) | Eingänge, Ausgänge | |
| left over (income minus spending) | nach Ausgaben übrig | |
| forecast | die Prognose | |
| emergency fund | der Notgroschen | (10) |
| monthly story | der Monatsrückblick | the email and the page |
| weekly insights | der Wochenrückblick | the email |
| monthly review, weekly review | der Monatscheck, der Wochencheck | the cards on Reports and Home, and the reminder; (22) |
| weekly check-in (one transaction to check) | Diese Woche zu prüfen | the prompt on Home; (22) |
| insight | der Hinweis | never "Einblick" or "Insight" |
| overview | die Übersicht | |
| dashboard | das Dashboard | |
| report | der Bericht | |
| alert | die Warnung | "Budgetwarnung" |
| notification | die Benachrichtigung | "Push-Benachrichtigung"; the phone's own settings screen is "Mitteilungen" on iOS |
| reminder | die Erinnerung | |

## Goals, loans and assets

| English | German | Use |
|---|---|---|
| goal, savings goal | das Ziel, das Sparziel | |
| target amount, target date | der Zielbetrag, das Zieldatum | |
| contribution | die Einzahlung | a fixed monthly one is "Sparrate" |
| assign money (to a goal) | Geld zuweisen | |
| available to assign | für Ziele verfügbar | account money not yet given to a goal |
| reserve, buffer | die Rücklage | for taxes "Steuerrücklage" |
| fund a transaction from a goal | aus einem Ziel bezahlen | |
| funded (a goal) | erreicht | |
| loan | der Kredit | (11) |
| mortgage | der Immobilienkredit | (12) |
| car loan, personal loan, student loan | der Autokredit, der Privatkredit, der Studienkredit | |
| lender | die Bank | "Kreditgeber" where it may not be one |
| instalment (loan, monthly) | die Rate, die Monatsrate | (13) |
| instalment (card plan, tax) | die Rate | |
| upcoming instalment | die anstehende Rate | |
| card purchase in instalments, its plan | der Ratenkauf, der Ratenplan | |
| schedule (of a loan) | der Tilgungsplan | |
| amount borrowed | der Kreditbetrag | |
| principal (part of an instalment) | die Tilgung | against "Zinsen"; never "Kapital" |
| outstanding balance | die Restschuld | |
| interest | die Zinsen | always plural |
| interest rate, fixed, variable | der Zinssatz, fester Zinssatz, variabler Zinssatz | never "Rate" (13) |
| nominal rate (yearly, without fees) | der Sollzins | the rate a debt goal and a loan use; "Effektivzins" includes the fees |
| pay off, paid off | abbezahlen, abbezahlt | |
| payoff date | abbezahlt am | "Abbezahlt bis {date}" for a plan |
| repayment (a payment recorded on a loan) | die Kreditrate | |
| early repayment | die Sondertilgung | the fee for it is "Vorfälligkeitsentschädigung" |
| down payment | das Eigenkapital | for a car "Anzahlung" |
| term | die Laufzeit | |
| time to payoff | die Restlaufzeit | |
| snowball, avalanche | die Schneeballmethode, die Lawinenmethode | |
| asset | der Vermögenswert | in a portfolio table "das Wertpapier"; a supported one is "unterstützter Vermögenswert" |
| asset class | die Anlageklasse | |
| savings certificate | das Sparzertifikat | |
| liability | die Schulden | the total and a single one; (14) |
| net worth | das Nettovermögen | never "Vermögen" alone |
| equity (of an asset) | der Nettowert | the value minus the loans secured by it; "Eigenkapital" is the down payment |
| balance sheet (the section of Home) | Vermögen und Schulden | "Bilanz" is a company's |
| valuation | die Bewertung | |

## Portfolio

| English | German | Use |
|---|---|---|
| investments | die Investments | (15); what is put in is "angelegt" ("Angelegter Betrag") |
| portfolio | das Portfolio, Portfolios | "Depot" is the account at a broker |
| holding | die Position | |
| share, unit (of a fund) | die Aktie, der Anteil | a number of them is "Stück" ("12 Stück") |
| quantity | die Anzahl | |
| bond, mutual fund | die Anleihe, der Fonds | |
| cash (in a portfolio) | das Guthaben | banknotes are "Bargeld" |
| price (market) | der Kurs | the price paid is "Kaufkurs"; for a home or a car "Preis" and "Kaufpreis" |
| market value | der Marktwert | |
| market cap | die Marktkapitalisierung | |
| cost basis | der Einstandswert | the total; (16) |
| average cost | der Einstandskurs | per share; (16) |
| average cost (the method) | der Durchschnittskurs | the other method is "FIFO"; (16) |
| lot | die Kaufposition | (17) |
| opening buy | der Anfangskauf | |
| gain, loss | der Gewinn, der Verlust | |
| capital gain, capital loss | der Kursgewinn, der Kursverlust | |
| unrealised, realised gain | unrealisierter Gewinn, realisierter Gewinn | |
| return | die Rendite | total return is "Gesamtrendite" |
| performance | die Wertentwicklung | |
| time-weighted, money-weighted | zeitgewichtet, geldgewichtet | |
| allocation | die Verteilung | "Zielverteilung" for the target; (18) |
| drift (from the target) | die Abweichung | |
| rebalance | das Rebalancing | the verb is "neu gewichten" |
| benchmark | die Benchmark | |
| largest fall, maximum drawdown | der größte Rückgang, der maximale Rückgang | |
| watchlist | die Watchlist | |
| ticker | der Ticker | |
| sector | der Sektor | |
| financials, earnings | die Finanzkennzahlen, die Quartalszahlen | |
| P/E ratio, EPS | das KGV, der Gewinn je Aktie | |
| dividend, dividend yield | die Dividende, die Dividendenrendite | |
| broker | der Broker, Broker | |
| trade | die Order, Orders | "Kauf" or "Verkauf" when the kind is known |
| corporate action | die Kapitalmaßnahme | a stock split is "Aktiensplit" |
| fee | die Gebühr | |
| tax, withheld tax | die Steuer, die Quellensteuer | the Portuguese "IRS" keeps its name: "die IRS" |
| financial statements | die Finanzberichte | |
| tax review | die Schätzung | the app only estimates; never "Steuerprüfung", which is an audit |
| currency, primary currency | die Währung, die Hauptwährung | |
| as-of date | der Stichtag | |
| exchange rate | der Wechselkurs | |

## Household and shared expenses

| English | German | Use |
|---|---|---|
| household | der Haushalt | |
| owner, admin, member, viewer | Inhaber, Admin, Mitglied, Betrachter | role names keep this form for everyone; (19) |
| invitation, invite | die Einladung, einladen | |
| shared account, private account | geteiltes Konto, privates Konto | the bank's joint account is "Gemeinschaftskonto" |
| share (give access) | teilen | "Konto teilen"; (8) |
| sharing settings | die Freigabe | |
| no access | Sie haben keine Berechtigung, … | never "Sie können … nicht" |
| expense group | die Ausgabengruppe | "Gruppe" when the context is clear |
| split (between people) | aufteilen | "unter Mitgliedern aufteilen"; equally is "zu gleichen Teilen" in a sentence and "Gleichmäßig" on a control; (8) |
| share (someone's part) | der Anteil | |
| paid by | bezahlt von | |
| settle up | ausgleichen | |
| settlement | der Ausgleich | the list is "Ausgleichszahlungen"; never "Abrechnung" |
| settled up | alles ausgeglichen | |
| ownership (shares of an account) | der Anteil je Mitglied | never "Eigentum", which reads as real estate |
| Shared (whom an amount counts for) | Gemeinsam | beside the names of the members; an account someone gave access to is "geteilt" |
| you owe, you are owed | Sie schulden, Sie bekommen | "{name} schuldet Ihnen {amount}" |

## Bank connections

| English | German | Use |
|---|---|---|
| bank connection | die Bankanbindung | never "Bankverbindung" (20); "Verbindung" when the context is clear |
| connect, reconnect, disconnect a bank | eine Bank verbinden, neu verbinden, trennen | |
| sync | die Synchronisierung, synchronisieren | never "Synchronisation" |
| fetch, read (balances) | abrufen, der Abruf | never "lesen"; files are read |
| bank access, consent | die Einwilligung | "Ihre Einwilligung für {bank}"; it "läuft ab" or "ist abgelaufen"; never "Ihr Zugang zu {bank}", which reads as the customer losing their bank |
| expires, expired | läuft ab, abgelaufen | |
| read-only | nur Lesezugriff | for a person in the household, "nur ansehen" |
| bank key | der Enable-Banking-Schlüssel | "Schlüssel für die Bankanbindung" where the provider can’t be named; never "Bankschlüssel" |
| bank provider | der Anbieter der Bankanbindung | |
| certificate, application (at Enable Banking) | das Zertifikat, die Anwendung | the screens of Enable Banking keep their English names, in quotation marks |
| application ID (at Enable Banking) | die ID der Anwendung | |

## Account, security and settings

| English | German | Use |
|---|---|---|
| sign up | registrieren | "Create account" too; "Konto hinzufügen" is for a bank account |
| sign in, sign out | anmelden, abmelden | never "einloggen" or "Login" |
| session | die Anmeldung | in the list of signed-in devices "Sitzung" |
| email | die E-Mail | the address is "E-Mail-Adresse"; never "Email" or "Mail" |
| password | das Passwort, Passwörter | |
| passkey | der Passkey | |
| two-factor authentication | die Zwei-Faktor-Authentifizierung | "2FA" only where the English has it |
| authenticator app | die Authentifizierungs-App | |
| backup codes | die Backup-Codes | |
| device | das Gerät | |
| app lock | die App-Sperre | |
| pairing code | der Kopplungscode | |
| phone | das Smartphone | never "Telefon"; (21) |
| settings | die Einstellungen | |
| appearance | die Darstellung | dark mode is "Dunkelmodus", light mode "Hellmodus" |
| preferences | die Einstellungen | the group in Settings is "Allgemein" |
| privacy | der Datenschutz | |
| usage analytics, crash reports | die Nutzungsstatistik, die Absturzberichte | |
| subscribe (a calendar), unsubscribe (emails) | abonnieren, abbestellen | never "abmelden", which is signing out |
| app | die App | never "Anwendung", except at Enable Banking |
| self-hosted | selbst gehostet | the subject is "Self-Hosting" |
| instance, server | der Server | |
| server operator | die Person, die diesen Server betreibt | |
| API token | das API-Token, API-Tokens | |
| setup token | das Einrichtungs-Token | |
| revoke (a token, an invitation) | widerrufen | |
| tips to get started (emails) | Tipps für den Einstieg | |
| account recovery emails | Hilfe bei Import und Synchronisierung | one email after an unfinished first import or an incomplete first sync |
| calendar feed | der Kalender-Feed | |
| export | der Export, exportieren | |
| AI, assistant | die KI, der Assistent | |
| preview features | experimentelle Funktionen | "Vorschau" is the preview of an import or a rule |
| in English (a link to an English page) | auf Englisch | |

## Buttons and common words

| English | German | Use |
|---|---|---|
| Home | Startseite | |
| Accounts, Transactions, Budgets, Portfolio, More | Konten, Transaktionen, Budgets, Portfolio, Mehr | |
| Bills & subscriptions | Rechnungen und Abos | |
| Review (the page) | Zu prüfen | |
| Explorer | Explorer | |
| Add, Create | Hinzufügen, Erstellen | |
| Edit, Save, Cancel | Bearbeiten, Speichern, Abbrechen | |
| Delete, Remove | Löschen, Entfernen | "Löschen" is for good; "Entfernen" takes something off a list |
| Continue, Back, Skip, Close, Done | Weiter, Zurück, Überspringen, Schließen, Fertig | |
| Not now, Later | Nicht jetzt, Später | |
| Got it | Verstanden | |
| Confirm, Dismiss (a suggestion) | Bestätigen, Ablehnen | |
| Dismiss (a card), Hide, Show | Ausblenden, Ausblenden, Einblenden | |
| Discard (changes) | Verwerfen | |
| Link, Unlink | Verknüpfen, Verknüpfung lösen | "Trennen" is for a bank |
| Archive, Restore | Archivieren, Wiederherstellen | |
| Select, Choose | Auswählen | |
| Search, Filter | Suchen, Filtern | the field is "Suche" |
| Turn on, Turn off | Einschalten, Ausschalten | |
| Try again, Refresh | Erneut versuchen, Aktualisieren | |
| Copy, Download, Upload | Kopieren, Herunterladen, Hochladen | |
| Learn more, View all | Mehr erfahren, Alle anzeigen | |
| tap, click | tippen auf, klicken auf | web and emails that open on both say "wählen" |
| Loading accounts… | Konten werden geladen… | |
| Accounts couldn’t be loaded | Konten konnten nicht geladen werden | never "Fehler beim Laden" |
| Something went wrong | Etwas ist schiefgelaufen | |
| unavailable, not available | nicht verfügbar | |
| optional, required | optional, erforderlich | |
| per month, a month | pro Monat | "/Monat" in a tight space |
| 1D, 1W, 1M, 1Y, YTD, Max (chart ranges) | 1 T, 1 W, 1 M, 1 J, Lfd. Jahr, Max. | no-break space after the number |
| year to date (in a sentence) | seit Jahresbeginn | |
| percentage points, pp | Prozentpunkte, Pp. | |

## Category names

The built-in categories, by their key in `apps/web/messages/en/categories.json` and in the API's
`category-label.ts`. The mobile app uses the same names.

| Key | German |
|---|---|
| `accounting-and-financial-planning` | Buchhaltung und Finanzplanung |
| `administrative-violations` | Bußgelder |
| `alimony-and-child-support` | Unterhalt |
| `association-memberships-fees` | Mitgliedsbeiträge |
| `bailiffs` | Pfändungen |
| `bank-fees` | Bankgebühren |
| `beauty-cosmetics` | Schönheit und Kosmetik |
| `books-newspapers-magazines` | Bücher, Zeitungen, Zeitschriften |
| `cafe-restaurants-bars` | Cafés, Restaurants und Bars |
| `cafes-restaurants-bars` | Cafés, Restaurants und Bars |
| `car-leasing` | Autoleasing |
| `car-rental` | Mietwagen |
| `cash` | Bargeld |
| `charity` | Spenden |
| `cheque` | Schecks |
| `childcare` | Kinderbetreuung |
| `children` | Kinder |
| `clothing-and-shoes` | Kleidung und Schuhe |
| `condominium` | Hausgeld |
| `consulting-and-legal` | Beratung und Recht |
| `consumer-loans` | Konsumkredite |
| `credit-cards` | Kreditkarten |
| `credit-line` | Rahmenkredit |
| `debt-collection` | Inkasso |
| `dependents` | Angehörige |
| `education` | Bildung |
| `education-and-courses` | Bildung und Kurse |
| `electricity` | Strom |
| `entertainment` | Unterhaltung |
| `events-museums-and-amusement-parks` | Events, Museen und Freizeitparks |
| `flights` | Flüge |
| `food` | Essen |
| `food-and-drinks` | Essen und Trinken |
| `food-delivery` | Lieferdienste |
| `fuel` | Tanken |
| `gambling` | Glücksspiel |
| `gas` | Gas |
| `general-merchandise` | Sonstige Einkäufe |
| `gifts` | Geschenke |
| `government-and-non-profit` | Behörden und Gemeinnütziges |
| `groceries` | Lebensmittel |
| `gym-and-sports` | Fitness und Sport |
| `gyms-and-fitness` | Fitnessstudio |
| `health` | Gesundheit |
| `health-and-pharmaceuticals` | Gesundheit und Apotheke |
| `heating` | Heizung |
| `hobbies-and-leisure` | Hobbys und Freizeit |
| `household-goods` | Haushaltswaren |
| `housing` | Wohnen |
| `income` | Einnahmen |
| `income-from-rent` | Mieteinnahmen |
| `insurance` | Versicherungen |
| `interest-received` | Erhaltene Zinsen |
| `investments` | Investments |
| `investments-and-savings` | Investments und Sparen |
| `leasing` | Leasing |
| `leisure` | Freizeit |
| `loans` | Kredite |
| `lodging` | Unterkunft |
| `maintenance` | Instandhaltung |
| `mortgage` | Immobilienkredit |
| `music` | Musik |
| `mycustomcategory` | Eigene Kategorie |
| `natural-gas` | Erdgas |
| `online-marketplaces` | Online-Shopping |
| `other` | Sonstiges |
| `other-entertainment` | Sonstige Unterhaltung |
| `other-food-and-drinks` | Sonstiges Essen und Trinken |
| `other-investments` | Sonstige Investments |
| `other-loans` | Sonstige Kredite |
| `other-rent-and-utilities` | Sonstige Wohnkosten |
| `other-services` | Sonstige Dienstleistungen |
| `other-travel` | Sonstige Reisekosten |
| `overdraft` | Dispokredit |
| `parking` | Parken |
| `payday-loans` | Minikredite |
| `pension` | Rente |
| `pension-capital-pay-out` | Kapitalauszahlung der Rente |
| `personal-and-healthcare` | Körperpflege und Gesundheit |
| `pets` | Haustiere |
| `postal-services` | Post und Versand |
| `public-transport` | Bus und Bahn |
| `rent-and-maintenance` | Miete und Instandhaltung |
| `rent-and-utilities` | Miete und Nebenkosten |
| `rent-mortgage` | Miete und Immobilienkredit |
| `returned-payments` | Rücklastschriften |
| `salary` | Gehalt |
| `savings` | Sparen |
| `savings-and-investments` | Sparen und Investments |
| `scholarships` | Stipendien |
| `security` | Sicherheit |
| `services` | Dienstleistungen |
| `social-security-benefits` | Sozialleistungen |
| `sporting-goods` | Sportartikel |
| `streaming-services` | Streaming |
| `student-loans` | Studienkredite |
| `tax-return` | Steuererstattung |
| `taxes-and-government-fees` | Steuern und Behördengebühren |
| `taxi-and-ride-sharing-services` | Taxi und Fahrdienste |
| `telephone-internet-tv` | Telefon, Internet und TV |
| `tobacco-and-alcohol` | Tabak und Alkohol |
| `transportation` | Verkehr |
| `transportation-expenses` | Fahrtkosten |
| `travel` | Reisen |
| `tv-and-movies` | TV und Filme |
| `tv-phone-internet` | TV, Telefon und Internet |
| `uncategorized` | Ohne Kategorie |
| `unknown` | Unbekannt |
| `utilities` | Nebenkosten |
| `vehicle-insurance` | Kfz-Versicherung |
| `vehicle-maintenance` | Kfz-Wartung |
| `vehicle-purchase-maintenance` | Kfz-Kauf und -Wartung |
| `water` | Wasser |
| `wellness` | Wellness |
| `work-on-demand` | Gelegenheitsjobs |

## Notes

"Landing" is the marketing site. Where it uses two words for one thing, the table picks one.

1. Landing says "Saldo" about twice as often as "Kontostand". "Saldo" is shorter and also fits a
   card, a wallet or a person in an expense group.
2. Landing's word for the least a debt asks for each month. "Mindestbetrag" is the lowest amount in
   a filter.
3. Landing also says "Buchung" and "Umsatz". "Gebucht" is the state of a transaction the bank has
   booked, and an "Umsatz" is also a company's revenue.
4. "Einkommen" is what a person earns, as in the calculators; "Einkünfte" is a tax term.
5. Landing uses both. An "Umbuchung" stays inside the household and is not spending; an
   "Überweisung" is any payment by bank transfer, rent included. Securities moved between brokers
   are a "Depotübertrag".
6. Landing also says "zuordnen".
7. "Tag" is the German word for day, so "Tag hinzufügen" reads as "add a day". Landing uses "Tags"
   when it describes other products, "verschlagworten" for the verb, and "Label" for energy labels.
8. "Aufteilen" divides an amount, between categories or between people; say which. "Teilen" gives
   someone access. Landing also says "teilen" for splitting costs.
9. Landing also says "regelmäßig". "Regelmäßig" is fine in a sentence ("jeden Monat" is better); the
   status and the page use "wiederkehrend".
10. Landing also says "Notfallfonds", a word-for-word translation.
11. Landing says "Darlehen" about twice as often, mostly in the mortgage calculators. "Kredit" is
    the everyday word, is shorter and is landing's name for the section. Money a card gives back is
    a "Gutschrift", never "Kredit".
12. Landing mostly says "Hypothek", and "Baufinanzierung" or "Immobilienkredit" now and then. In
    Germany the "Hypothek" is the bank's security on the home, not the loan. A link to landing's
    calculator keeps its title, "Hypothekenrechner".
13. A "Rate" is a payment, never a percentage. An interest rate is "Zinssatz", an exchange rate
    "Wechselkurs", a success rate "Quote".
14. Landing also says "Verbindlichkeiten", which is longer and belongs to a company's accounts.
    "Schulden" has no singular: one liability is "Schuldposten" where a count needs it.
15. Landing also says "Investitionen", "Anlagen" and "Geldanlagen". "Investitionen" are what a
    company spends on machines, and "Anlagen" are also attachments.
16. Landing says "Kostenbasis" (a word-for-word translation), "Einstandskosten" and
    "Anschaffungskosten", the tax term. German brokers show "Einstandswert" for the total and
    "Einstandskurs" per share. The app's figure is not a tax figure, so copy never calls it one.
17. Landing's Portuguese tax calculator says "Los", which reads as a lottery ticket.
18. Landing says "Portfolioverteilung", "Allokation" and "Aufteilung". "Aufteilung" is a split.
19. Landing also says "Eigentümer". In a sentence about the reader, say what they can do: "Sie
    können alles ansehen, aber nichts ändern", "Dieser Haushalt gehört Ihnen".
20. Landing says "Bankverbindung" and "Bankanbindung" about equally often. In Germany a
    "Bankverbindung" is an account's IBAN and bank.
21. Landing also says "Handy", which is less formal than the rest of the copy.
22. The review, the email and the prompt are three different things, so their names must not be close.
    "Wochenüberblick" next to "Wochenrückblick" would read as the same one.
