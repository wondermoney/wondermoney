import type { Locale } from '@/lib/i18n';
import { supportUrl } from '@/lib/shared';

const issuesUrl = 'https://github.com/wondermoney/wondermoney/issues';
const link = 'underline underline-offset-4 hover:text-fd-foreground';

/** Below a German page, until a native speaker has read the translation. */
export function TranslationNote({ locale }: { locale: Locale }) {
  if (locale !== 'de') return null;
  return (
    <p className="text-sm leading-6 text-fd-muted-foreground">
      Diese Übersetzung hat noch niemand mit Deutsch als Muttersprache gelesen. Korrekturen sind willkommen:{' '}
      <a href={issuesUrl} className={link}>auf GitHub</a> oder{' '}
      <a href={supportUrl} className={link}>per E-Mail</a>.
    </p>
  );
}
