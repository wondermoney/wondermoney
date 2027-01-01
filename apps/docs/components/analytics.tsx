'use client';

import { useEffect, useId, useState } from 'react';
import type { PostHog } from 'posthog-js';
import type { Locale } from '@/lib/i18n';
import {
  clearPostHogStorage,
  DOCS_ANALYTICS_CHOICE_EVENT,
  isDocsAnalyticsBuild,
  POSTHOG_HOST,
  POSTHOG_KEY,
  POSTHOG_UI_HOST,
  prepareDocsEvent,
  readAnalyticsChoice,
  writeAnalyticsChoice,
} from '@/lib/analytics';

function storage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

let client: PostHog | null = null;
let loading = false;

/**
 * Loads PostHog once analytics is on (the default), never while it is off: `posthog-js` is imported
 * only then, so a visitor who turned it off never downloads it. Set up as on the website, so the
 * two share PostHog's cookie on `.wonder.money` and with it one visitor. Page views are captured
 * on every client-side navigation. Turning it off stops capturing and storing, and deletes
 * PostHog's cookie and storage; `before_send` re-reads the choice per event as well.
 */
export function applyDocsAnalyticsChoice(enabled: boolean): void {
  if (!enabled) {
    if (client) {
      client.reset();
      client.opt_out_capturing();
      client.set_config({ disable_persistence: true });
    }
    clearPostHogStorage();
    return;
  }
  if (client) {
    client.set_config({ disable_persistence: false });
    client.opt_in_capturing();
    return;
  }
  if (loading || !isDocsAnalyticsBuild()) return;
  loading = true;
  import('posthog-js')
    .then(({ default: posthog }) => {
      // Turned off while the module was on its way: start nothing.
      if (!readAnalyticsChoice(storage())) return;
      posthog.init(POSTHOG_KEY, {
        api_host: POSTHOG_HOST,
        ui_host: POSTHOG_UI_HOST,
        // Next.js routes client-side, so a page view per history change.
        capture_pageview: 'history_change',
        // Time on page and bounce rate need the matching page-leave event.
        capture_pageleave: true,
        autocapture: false,
        disable_session_recording: true,
        disable_surveys: true,
        before_send: (event) => prepareDocsEvent(event, readAnalyticsChoice(storage())),
      });
      client = posthog;
    })
    .catch(() => {
      // Blocked by an extension, offline, or the CDN is down: stay silent and retryable.
    })
    .finally(() => {
      loading = false;
    });
}

/** Mounted once per root layout: starts analytics unless the visitor turned it off. */
export function DocsAnalytics() {
  useEffect(() => {
    applyDocsAnalyticsChoice(readAnalyticsChoice(storage()));
    const onChoice = () => applyDocsAnalyticsChoice(readAnalyticsChoice(storage()));
    window.addEventListener(DOCS_ANALYTICS_CHOICE_EVENT, onChoice);
    window.addEventListener('storage', onChoice);
    return () => {
      window.removeEventListener(DOCS_ANALYTICS_CHOICE_EVENT, onChoice);
      window.removeEventListener('storage', onChoice);
    };
  }, []);
  return null;
}

const copy: Record<Locale, { title: string; description: string; analytics: string; save: string; saved: string }> = {
  en: {
    title: 'Analytics settings',
    description: 'Page views help us see which pages people read. Turning this off deletes the analytics identifier from your browser.',
    analytics: 'Analytics',
    save: 'Save choice',
    saved: 'Saved',
  },
  pt: {
    title: 'Definições de análise',
    description: 'As visualizações de página ajudam-nos a ver que páginas são lidas. Desligar apaga do teu browser o identificador de análise.',
    analytics: 'Análise',
    save: 'Guardar escolha',
    saved: 'Guardado',
  },
  es: {
    title: 'Ajustes de analítica',
    description: 'Las visitas a las páginas nos ayudan a ver qué páginas se leen. Desactivarlo elimina de tu navegador el identificador de analítica.',
    analytics: 'Analítica',
    save: 'Guardar elección',
    saved: 'Guardado',
  },
  it: {
    title: 'Impostazioni di analisi',
    description: "Le visualizzazioni di pagina ci aiutano a capire quali pagine vengono lette. Se disattivi l'analisi, il suo identificativo viene eliminato dal tuo browser.",
    analytics: 'Analisi',
    save: 'Salva la scelta',
    saved: 'Salvata',
  },
  de: {
    title: 'Einstellungen zur Nutzungsstatistik',
    description: 'Seitenaufrufe zeigen uns, welche Seiten gelesen werden. Wenn Sie die Nutzungsstatistik ausschalten, wird ihre Kennung aus Ihrem Browser gelöscht.',
    analytics: 'Nutzungsstatistik',
    save: 'Auswahl speichern',
    saved: 'Gespeichert',
  },
  fr: {
    title: 'Réglages des statistiques',
    description: 'Les pages vues nous montrent quelles pages sont lues. Si vous désactivez les statistiques, leur identifiant est supprimé de votre navigateur.',
    analytics: 'Statistiques',
    save: 'Enregistrer le choix',
    saved: 'Enregistré',
  },
};

export const ANALYTICS_SETTINGS_HASH = '#analytics-settings';

/**
 * The visitor's switch: a link that opens a small panel with one switch and a save button. Also
 * opens from `#analytics-settings` in the address, as on the website.
 */
export function AnalyticsSettings({ locale }: { locale: Locale }) {
  const text = copy[locale];
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [saved, setSaved] = useState(false);

  const show = () => {
    setEnabled(readAnalyticsChoice(storage()));
    setSaved(false);
    setOpen(true);
  };

  useEffect(() => {
    const fromHash = () => {
      if (window.location.hash === ANALYTICS_SETTINGS_HASH) show();
    };
    // Opened straight from a link to `#analytics-settings`, or later by one on the page.
    const initial = window.setTimeout(fromHash, 0);
    window.addEventListener('hashchange', fromHash);
    return () => {
      window.clearTimeout(initial);
      window.removeEventListener('hashchange', fromHash);
    };
  }, []);

  const save = () => {
    writeAnalyticsChoice(storage(), enabled);
    window.dispatchEvent(new Event(DOCS_ANALYTICS_CHOICE_EVENT));
    setSaved(true);
  };

  return (
    <div id="analytics-settings" className="text-sm text-fd-muted-foreground">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => (open ? setOpen(false) : show())}
        className="hover:text-fd-foreground"
      >
        {text.title}
      </button>
      {open ? (
        <div id={panelId} className="mt-2 flex flex-col gap-3 rounded-lg border border-fd-border bg-fd-background p-3 text-fd-foreground">
          <p className="text-xs leading-5 text-fd-muted-foreground">{text.description}</p>
          <label className="flex items-center justify-between gap-3">
            <span>{text.analytics}</span>
            <input
              type="checkbox"
              role="switch"
              checked={enabled}
              onChange={(event) => {
                setEnabled(event.target.checked);
                setSaved(false);
              }}
              className="h-4 w-4 accent-fd-primary"
            />
          </label>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={save}
              className="rounded-full border border-fd-border px-3 py-1 text-xs font-medium hover:bg-fd-accent/40"
            >
              {text.save}
            </button>
            <span role="status" className="text-xs text-fd-muted-foreground">
              {saved ? text.saved : ''}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
