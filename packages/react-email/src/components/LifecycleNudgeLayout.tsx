import { Fragment } from "react";
import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Link,
  Preview,
  Section,
  Tailwind,
  Text,
  pixelBasedPreset,
} from "react-email";

import { BrandFooterLine, BrandHeader, resolveBrandName } from "./Brand.js";
import { StepFlow, type StepItem } from "./LifecycleVisuals.js";
import type { TransactionalEmailLanguage } from "../types";

export const FOOTER = {
  en: { note: (brand: string) => `You're receiving this as part of your ${brand} account.`, unsubscribe: "Unsubscribe", settings: "Notification settings" },
  pt: { note: (brand: string) => `Recebes este email por teres uma conta ${brand}.`, unsubscribe: "Cancelar subscrição", settings: "Definições de notificações" },
  es: { note: (brand: string) => `Recibes este correo porque tienes una cuenta de ${brand}.`, unsubscribe: "Cancelar la suscripción", settings: "Ajustes de notificaciones" },
  it: { note: (brand: string) => `Ricevi questa email perché hai un account ${brand}.`, unsubscribe: "Annulla l'iscrizione", settings: "Impostazioni delle notifiche" },
} as const satisfies Record<TransactionalEmailLanguage, Record<string, unknown>>;

function greetingFor(language: TransactionalEmailLanguage, firstName?: string): string {
  const name = firstName?.trim();
  if (language === "pt") return name ? `Olá ${name},` : "Olá,";
  if (language === "es") return name ? `Hola ${name},` : "Hola,";
  if (language === "it") return name ? `Ciao ${name},` : "Ciao,";
  return name ? `Hi ${name},` : "Hi there,";
}

export interface LifecycleNudgeLayoutProps {
  /** Instance name printed in the header and footer; defaults to WonderMoney. */
  brandName?: string;
  language: TransactionalEmailLanguage;
  /** Inbox preview text. */
  preview: string;
  firstName?: string;
  heading: string;
  /** Body paragraphs, in the template's own copy. */
  body: string[];
  /** Optional step-by-step visual rendered after the first body paragraph. */
  steps?: StepItem[];
  ctaLabel?: string;
  ctaUrl?: string;
  /** One-click unsubscribe link (the API also sends it as List-Unsubscribe). */
  unsubscribeUrl: string;
  settingsUrl?: string;
}

/**
 * The branded shell of the lifecycle and account notices (welcome, data export ready, bank
 * recovery): greeting, heading, paragraphs, an optional step list, one button, and a footer with
 * an unsubscribe and a settings link. Each template supplies its own copy; the API never does.
 */
export function LifecycleNudgeLayout({
  language,
  preview,
  firstName,
  heading,
  body,
  steps,
  ctaLabel,
  ctaUrl,
  unsubscribeUrl,
  settingsUrl,
  brandName,
}: LifecycleNudgeLayoutProps) {
  const t = FOOTER[language];
  const brand = resolveBrandName(brandName);

  return (
    <Html lang={language}>
      <Head />
      <Preview>{preview}</Preview>
      <Tailwind
        config={{
          presets: [pixelBasedPreset],
          theme: { extend: { fontFamily: { sans: ["Geist", "Helvetica Neue", "Arial", "sans-serif"], mono: ["Geist Mono", "SFMono-Regular", "Consolas", "monospace"] } } },
        }}
      >
        <Body className="m-0 bg-[#f7f8fa] px-[12px] py-[28px] font-sans text-[#111111]">
          <Container className="mx-auto w-full max-w-[600px]">
            <Section className="border-t-[3px] border-solid border-x-0 border-b-0 border-[#7c3aed] bg-white px-[26px] pb-[28px] pt-[22px]">
              <BrandHeader brandName={brand} />
              <Text className="m-0 mt-[24px] font-sans text-[15px] leading-[23px] text-[#374151]">
                {greetingFor(language, firstName)}
              </Text>
              <Heading as="h1" className="m-0 mt-[9px] font-sans text-[26px] font-semibold leading-[33px] text-[#111111]">
                {heading}
              </Heading>

              {body.map((paragraph, index) => (
                <Fragment key={index}>
                  <Text className="m-0 mt-[13px] font-sans text-[16px] leading-[25px] text-[#374151]">
                    {paragraph}
                  </Text>
                  {steps && index === 0 ? (
                    <Section className="mt-[16px]">
                      <StepFlow steps={steps} />
                    </Section>
                  ) : null}
                </Fragment>
              ))}

              {ctaLabel && ctaUrl ? (
                <Button
                  href={ctaUrl}
                  className="mt-[22px] box-border rounded-[8px] bg-[#7c3aed] px-[22px] py-[13px] text-center font-sans text-[15px] font-semibold leading-[20px] text-white no-underline"
                >
                  {ctaLabel}
                </Button>
              ) : null}
            </Section>

            <Section className="px-[20px] pb-[8px] pt-[20px] text-center">
              <Text className="m-0 font-sans text-[11px] leading-[18px] text-[#6b7280]">{t.note(brand)}</Text>
              <Text className="m-0 mt-[5px] font-sans text-[11px] leading-[18px] text-[#6b7280]">
                <Link href={unsubscribeUrl} className="text-[#6b7280] underline">{t.unsubscribe}</Link>
                {settingsUrl ? (
                  <>
                    {" · "}
                    <Link href={settingsUrl} className="text-[#6b7280] underline">{t.settings}</Link>
                  </>
                ) : null}
              </Text>
              <Hr className="my-[15px] border-[#e5e7eb]" />
              <BrandFooterLine brandName={brand} />
            </Section>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}
