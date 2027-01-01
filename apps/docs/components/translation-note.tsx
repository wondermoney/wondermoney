import type { Locale } from '@/lib/i18n';
import { supportUrl } from '@/lib/shared';

const issuesUrl = 'https://github.com/wondermoney/wondermoney/issues';
const link = 'underline underline-offset-4 hover:text-fd-foreground';

/** The locales no native speaker has read yet. */
const copy: Partial<Record<Locale, { note: string; github: string; or: string; email: string }>> = {
  de: {
    note: 'Diese Übersetzung hat noch niemand mit Deutsch als Muttersprache gelesen. Korrekturen sind willkommen:',
    github: 'auf GitHub',
    or: 'oder',
    email: 'per E-Mail',
  },
  fr: {
    note: 'Cette traduction n’a pas encore été relue par une personne de langue maternelle française. Les corrections sont les bienvenues :',
    github: 'sur GitHub',
    or: 'ou',
    email: 'par e-mail',
  },
};

/** Below a German or French page, until a native speaker has read the translation. */
export function TranslationNote({ locale }: { locale: Locale }) {
  const text = copy[locale];
  if (!text) return null;
  return (
    <p className="text-sm leading-6 text-fd-muted-foreground">
      {text.note} <a href={issuesUrl} className={link}>{text.github}</a> {text.or}{' '}
      <a href={supportUrl} className={link}>{text.email}</a>.
    </p>
  );
}
