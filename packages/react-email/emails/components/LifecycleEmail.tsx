import type { ReactNode } from "react";
import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Preview,
  Section,
  Tailwind,
  Text,
  pixelBasedPreset,
} from "react-email";

import { BrandHeader, resolveBrandName } from "../../src/components/Brand";
import { EmailFooter, type EmailFooterContent } from "../../src/components/EmailFooter";
import type { TransactionalEmailLanguage } from "../../src/types";

export interface LifecycleEmailLayoutProps {
  /** Copy language for the shell (greeting + footer). Defaults to `'pt'` for backward compatibility. */
  language?: TransactionalEmailLanguage;
  preview: string;
  firstName?: string;
  heading: string;
  intro: ReactNode;
  visual?: ReactNode;
  children: ReactNode;
  ctaLabel?: string;
  ctaUrl?: string;
  /** The notification footer: why it was sent, its own unsubscribe, the settings and privacy links. */
  footer: Extract<EmailFooterContent, { kind: "notification" }>;
  /** Instance name shown in the header, footer and default footer copy; defaults to WonderMoney. */
  brandName?: string;
}

export const SHELL_COPY = {
  en: { greeting: (name?: string) => (name ? `Hi ${name},` : "Hi there,") },
  pt: { greeting: (name?: string) => (name ? `Olá ${name},` : "Olá,") },
  es: { greeting: (name?: string) => (name ? `Hola ${name},` : "Hola,") },
  it: { greeting: (name?: string) => (name ? `Ciao ${name},` : "Ciao,") },
  fr: { greeting: (name?: string) => (name ? `Bonjour ${name},` : "Bonjour,") },
} as const satisfies Record<TransactionalEmailLanguage, Record<string, unknown>>;

/** The layout of the financial notifications (budget alerts, weekly insights, monthly story). */
export function LifecycleEmailLayout({
  language = "pt",
  preview,
  firstName,
  heading,
  intro,
  visual,
  children,
  ctaLabel,
  ctaUrl,
  footer,
  brandName,
}: LifecycleEmailLayoutProps) {
  const brand = resolveBrandName(brandName);
  const t = SHELL_COPY[language];
  const greeting = t.greeting(firstName?.trim() ? firstName.trim() : undefined);

  return (
    <Html lang={language}>
      <Head />
      <Preview>{preview}</Preview>
      <Tailwind
        config={{
          presets: [pixelBasedPreset],
          theme: {
            extend: {
              fontFamily: {
                sans: ["Geist", "Helvetica Neue", "Arial", "sans-serif"],
                mono: ["Geist Mono", "SFMono-Regular", "Consolas", "monospace"],
              },
            },
          },
        }}
      >
        <Body className="m-0 bg-[#f7f8fa] px-[12px] py-[28px] font-sans text-[#111111]">
          <Container className="mx-auto w-full max-w-[600px]">
            <Section className="border-t-[3px] border-solid border-x-0 border-b-0 border-[#7c3aed] bg-white px-[26px] pb-[28px] pt-[22px]">
              <BrandHeader brandName={brand} />
              <Text className="m-0 mt-[24px] font-sans text-[15px] leading-[23px] text-[#374151]">
                {greeting}
              </Text>
              <Heading as="h1" className="m-0 mt-[9px] font-sans text-[28px] font-semibold leading-[35px] text-[#111111]">
                {heading}
              </Heading>
              <Text className="m-0 mt-[12px] font-sans text-[16px] leading-[25px] text-[#374151]">
                {intro}
              </Text>

              {visual ? <Section className="mt-[22px]">{visual}</Section> : null}

              <Section className="mt-[21px] font-sans text-[14px] leading-[22px] text-[#4b5563]">
                {children}
              </Section>

              {ctaLabel && ctaUrl ? (
                <Button
                  href={ctaUrl}
                  className="mt-[22px] box-border rounded-[8px] bg-[#7c3aed] px-[22px] py-[13px] text-center font-sans text-[15px] font-semibold leading-[20px] text-white no-underline"
                >
                  {ctaLabel}
                </Button>
              ) : null}
            </Section>

            <EmailFooter brandName={brand} content={footer} language={language} />
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}
