# French terms

The French words for WonderMoney's terms, for the web app, the mobile app, the emails, the
API's own text and the help pages. They come from the marketing site's French
(`apps/landing/src/locales/fr`) wherever it has the term. How French copy is written (vous, typography, numbers) is in
[CONTRIBUTING.md](../CONTRIBUTING.md#making-a-change). A number in brackets points to a note at the
end.

## Accounts and transactions

| English | French | Use |
|---|---|---|
| account (WonderMoney sign-in) | compte WonderMoney | "votre compte" when the context is clear |
| bank account | compte bancaire | |
| current account | compte courant | |
| savings account | compte d’épargne | "livret" only for a product that has that name (Livret A) |
| credit card | carte de crédit | |
| manual account | compte manuel | |
| balance | solde | a loan's is "capital restant dû"; "solde" stays in a sentence about adjusting it |
| opening balance | solde initial | |
| card statement | relevé de carte | its balance is "solde du relevé" |
| card statement to pay | relevé de carte à payer | "paiement de carte" reads as a purchase by card |
| due date | échéance | "date d’échéance" in a form |
| minimum payment | paiement minimum | |
| transaction | transaction | never "opération" |
| pending | en attente | |
| booked, posted | comptabilisée | agrees with "transaction" |
| income | revenus | one entry is "un revenu" |
| expense, spending | dépense, dépenses | |
| transfer | virement | "transfert" only for moving securities between brokers |
| category | catégorie | |
| uncategorised | sans catégorie | |
| assign a category | attribuer une catégorie | (1) |
| tag | étiquette | (2) |
| merchant | commerçant | (3) |
| attachment | pièce jointe | |
| rule | règle | |
| to review | à vérifier | |
| reviewed, mark as reviewed | vérifiée, marquer comme vérifiée | |
| split (a transaction) | diviser, une division | (4) |
| refund, reimbursement | remboursement | |
| duplicate | doublon | |
| import | import, importer | never "importation" |
| bank statement (file) | relevé bancaire | |
| bill | facture | |
| subscription | abonnement | |
| recurring | récurrent | |
| example data | données d’exemple | the household in it is "foyer fictif" |
| returned payment | paiement rejeté | |
| chargeback | rétrofacturation | a disputed payment, not one the bank rejected |
| ready-made rules | règles prédéfinies | |
| categorization confidence | fiabilité de la catégorie | |
| transaction fingerprint | empreinte de transaction | |
| ghost-pending | attente fantôme | a pending transaction the bank never books |
| audit log | journal d’audit | |

## Budget and cash flow

| English | French | Use |
|---|---|---|
| budget | budget | the feature is "Budgets" |
| over budget | budget dépassé | "{amount} over budget" is "{amount} de dépassement" |
| overspent, overspending | dépassement | |
| left, remaining (in a budget) | restant | in a sentence, "il reste {amount}" |
| roll over, rollover | reporter, report | |
| envelope method | méthode des enveloppes | |
| usual pace | rythme habituel | |
| savings rate | taux d’épargne | |
| cash flow | flux de trésorerie | |
| money in, money out (totals) | entrées, sorties | |
| left over (income minus spending) | reste après dépenses | not "ce qui est resté" |
| forecast | prévision | |
| emergency fund | épargne de précaution | (5) |
| monthly story | résumé du mois | the email |
| weekly insights | résumé de la semaine | the email |
| monthly review, weekly review | bilan mensuel, bilan hebdomadaire | the cards on Reports and Home, and the reminder; "bilan" is only ever one of these |
| overview | vue d’ensemble | |
| dashboard | tableau de bord | |
| alert, notification | alerte, notification | |

## Goals, loans and assets

| English | French | Use |
|---|---|---|
| goal | objectif | |
| target amount | montant cible | |
| contribution | versement | |
| available to assign | disponible à affecter | account money not yet given to a goal |
| loan | prêt | (6) |
| mortgage | prêt immobilier | (6) |
| instalment (loan, monthly) | mensualité | "échéance" for a row of the schedule |
| instalment (card plan, tax) | échéance | |
| card purchase in instalments, its plan | achat en plusieurs fois, échéancier | never "plan" |
| principal | capital | |
| outstanding balance | capital restant dû | |
| interest rate | taux d’intérêt | |
| nominal rate (yearly, without fees) | taux nominal, taux nominal annuel | the rate a debt goal and a loan use; "TAEG" includes the fees |
| pay off, payoff date | rembourser, date de fin de remboursement | |
| early repayment | remboursement anticipé | |
| down payment | apport | |
| asset | actif | |
| liability | passif | the total; a single one is "une dette" |
| net worth | patrimoine net | |
| balance sheet (the section of Home) | actifs et dettes | "bilan" is a monthly or weekly review |

## Portfolio

| English | French | Use |
|---|---|---|
| investments | investissements | (7) |
| holding | position | |
| share, unit (of a fund) | action, part | |
| price (market) | cours | the price paid is "prix d’achat" |
| market value | valeur de marché | |
| cost basis | prix de revient | the total; (8) |
| average cost | prix de revient unitaire (PRU) | (8) |
| average cost (the method) | prix moyen pondéré | (8) |
| gain, loss | gain, perte | |
| capital gain, capital loss | plus-value, moins-value | |
| unrealised, realised gain | plus-value latente, plus-value réalisée | |
| return | rendement | total return is "rendement total" |
| time-weighted, money-weighted | pondéré par le temps, pondéré par les capitaux | |
| allocation | répartition | |
| rebalance | rééquilibrer | |
| benchmark | indice de référence | |
| watchlist | liste de suivi | |
| broker | courtier | |
| trade | ordre exécuté; achat, vente | name the kind when it is known |
| fee | frais | always plural |
| tax | impôt | "taxe" only for one named so |
| financial statements | états financiers | |
| currency | devise | never "monnaie" |
| exchange rate | taux de change | |

## Household and shared expenses

| English | French | Use |
|---|---|---|
| household | foyer | never "ménage" (9) |
| owner, admin, member, viewer | propriétaire, administrateur, membre, lecteur | role names keep this form for everyone |
| shared account, private account | compte partagé, compte privé | |
| expense group | groupe de dépenses | |
| split (between people) | partager, un partage | (4) |
| settle up | régler les comptes | |
| settlement | règlement | (10) |
| settled up | tout est réglé | "comptes à jour" reads as synced bank accounts |
| ownership (shares of an account) | part de chaque membre | never "propriété", which reads as real estate |
| you owe, you are owed | vous devez, on vous doit | |

## Bank connections

| English | French | Use |
|---|---|---|
| bank connection | connexion bancaire | |
| connect, reconnect, disconnect a bank | connecter, reconnecter, déconnecter une banque | |
| sync | synchronisation, synchroniser | |
| bank access, consent | autorisation | it "expire" or "a expiré"; never "votre accès à {bank}", which reads as the customer losing their bank |
| expired | expiré | agrees with "connexion" or "autorisation": expirée |
| read-only | lecture seule | |
| bank key | clé Enable Banking | "clé de connexion bancaire" where the provider can’t be named; never "clé bancaire", which reads as the clé RIB of an account number |
| bank provider | fournisseur de connexion bancaire | |

## Account, security and settings

| English | French | Use |
|---|---|---|
| sign up | créer un compte | "s’inscrire" only where space is short |
| sign in, sign out | se connecter, se déconnecter | always reflexive, so it is not mistaken for connecting a bank |
| email | e-mail | the address is "adresse e-mail"; never "email", "mail" or "courriel" |
| passkey | clé d’accès | "clé d’accès (passkey)" at first mention, never "clé" alone |
| two-factor authentication | authentification à deux facteurs | |
| backup codes | codes de secours | |
| device | appareil | |
| settings | réglages | (11) |
| privacy | confidentialité | |
| unsubscribe | se désabonner | |
| app | application | never "appli" |
| self-hosted | auto-hébergé | |
| instance, server | serveur | |
| API token | jeton d’API | |
| tips to get started (emails) | conseils de prise en main | |
| account recovery emails | e-mails sur les synchronisations incomplètes | |
| calendar feed | flux de calendrier | |
| export | export, exporter | never "exportation" |
| AI, assistant | IA, assistant | |
| preview features | fonctionnalités expérimentales | |

## Notes

"Landing" is the marketing site. Where it uses two words for one thing, the table picks one.

1. Landing also says "assigner", a borrowing from English.
2. One comparison page calls another product's tags "libellés".
3. Landing says "marchand" once. "Bénéficiaire" is what other products call their payees.
4. Landing says "diviser", "scinder" and "fractionner" for a transaction. "Diviser" is one
   transaction across categories; "partager" is one expense between people.
5. Landing also says "fonds d’urgence", a word-for-word translation.
6. Landing also says "crédit" and "crédit immobilier", and "hypothèque" in a few labels. The
   "hypothèque" is the bank's security on the home, not the loan.
7. Landing says "placements" about half as often. In the app, "investissements" is the name of the
   section and of what is in it.
8. Landing also says "coût d’acquisition" and "coût d’achat". French brokers show the average as the
   "PRU"; "coût moyen pondéré" is stock-accounting language. The French tax rule is a weighted
   average purchase price ("prix moyen pondéré", CGI article 150-0 D); the app's figure is not a
   tax figure, so copy never calls it one. "Prix moyen pondéré" is the name of the cost method in the
   portfolio settings.
9. Landing says "ménage" for statistics and for some household pages. "Foyer fiscal" is a tax
   term and is not what the app means.
10. Landing says "remboursement" once. The app also has refunds and reimbursements on transactions,
    so a payment that settles a group has its own word.
11. Landing says "paramètres" only in its analytics banner.
