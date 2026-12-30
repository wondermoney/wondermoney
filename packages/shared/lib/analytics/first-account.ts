import type { AnalyticsEventProperties } from './catalogue';

export type FirstAccountOffer = AnalyticsEventProperties<'first_account_choices_viewed'>;
type Selection = AnalyticsEventProperties<'first_account_choice_selected'>;

type Send = (
  ...event:
    | ['first_account_choices_viewed', FirstAccountOffer]
    | ['first_account_choice_selected', Selection]
) => void;

function choiceFor(action: string): Selection['choice'] | undefined {
  if (action === 'connect') return 'bank';
  if (action === 'manual' || action === 'import') return action;
  return undefined;
}

/** Only the visible account actions. Keep the goal and unrelated starting points local. */
export function firstAccountOffer(
  actions: readonly string[],
  primary?: string | null,
  alternative?: string,
): FirstAccountOffer {
  const visible = primary
    ? [primary, ...(alternative && actions.includes(alternative) ? [alternative] : [])]
    : actions;
  return {
    presentation: primary ? 'suggested' : 'list',
    choices: visible.map(choiceFor).filter((choice) => choice !== undefined),
  };
}

/** One mounted Home. Only leaving the card or seeing a different offer starts a new exposure. */
export function firstAccountExposure(send: Send) {
  let shown: FirstAccountOffer | undefined;
  function show(offer: FirstAccountOffer) {
    if (shown?.presentation === offer.presentation && shown.choices.join() === offer.choices.join()) return;
    shown = offer;
    if (offer.choices.length) send('first_account_choices_viewed', offer);
  }
  return {
    show,
    leave: () => { shown = undefined; },
    select(offer: FirstAccountOffer, action: string) {
      const choice = choiceFor(action);
      if (!choice || !offer.choices.includes(choice)) return;
      // A press can beat the first visibility callback.
      show(offer);
      send('first_account_choice_selected', { presentation: offer.presentation, choice });
    },
  };
}
