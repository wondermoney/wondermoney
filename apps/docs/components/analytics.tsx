'use client';

import { useEffect, useId, useState } from 'react';
import type { PostHog } from 'posthog-js';
import type { Locale } from '@/lib/i18n';
import {
  DOCS_ANALYTICS_CHOICE_EVENT,
  isDocsAnalyticsBuild,
  POSTHOG_HOST,
  POSTHOG_KEY,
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
 * only then, so a visitor who turned it off never downloads it. Page views are captured on every
 * client-side navigation. Turning it off drops every later event (`before_send` re-reads the
 * choice) and forgets the in-memory identifier; PostHog stores nothing in the browser either way.
 */
function applyChoice(enabled: boolean): void {
  if (!enabled) {
    client?.reset();
    return;
  }
  if (client || loading || !isDocsAnalyticsBuild()) return;
  loading = true;
  import('posthog-js')
    .then(({ default: posthog }) => {
      // Turned off while the module was on its way: start nothing.
      if (!readAnalyticsChoice(storage())) return;
      posthog.init(POSTHOG_KEY, {
        api_host: POSTHOG_HOST,
        // Cookieless: the identifier lives in memory for this page load only.
        persistence: 'memory',
        person_profiles: 'identified_only',
        capture_pageview: 'history_change',
        capture_pageleave: false,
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
    applyChoice(readAnalyticsChoice(storage()));
    const onChoice = () => applyChoice(readAnalyticsChoice(storage()));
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
    description: 'Anonymous page views help us see which pages people read. Nothing is kept in your browser but this choice.',
    analytics: 'Analytics',
    save: 'Save choice',
    saved: 'Saved',
  },
  pt: {
    title: 'Definições de análise',
    description: 'As visualizações de página anónimas ajudam-nos a ver que páginas são lidas. O teu browser guarda apenas esta escolha.',
    analytics: 'Análise',
    save: 'Guardar escolha',
    saved: 'Guardado',
  },
  es: {
    title: 'Ajustes de analítica',
    description: 'Las visitas anónimas a las páginas nos ayudan a ver qué páginas se leen. Tu navegador solo guarda esta elección.',
    analytics: 'Analítica',
    save: 'Guardar elección',
    saved: 'Guardado',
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
