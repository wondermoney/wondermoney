import { Callout } from 'fumadocs-ui/components/callout';
import type { Locale } from '@/lib/i18n';

/** Only the locales that ship before all of their pages are translated need one. */
const copy: Partial<Record<Locale, string>> = {
  it: 'Questa pagina non è ancora disponibile in italiano: qui sotto trovi il testo in inglese.',
  de: 'Diese Seite gibt es noch nicht auf Deutsch. Hier steht der englische Text.',
  fr: 'Cette page n’existe pas encore en français. Voici le texte anglais.',
};

/** Shown above another language's page that stands in for one `locale` does not have yet. */
export function UntranslatedNotice({ locale }: { locale: Locale }) {
  const text = copy[locale];
  return text ? <Callout type="info" className="my-0">{text}</Callout> : null;
}
