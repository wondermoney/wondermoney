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

import { emailStyles } from "../../src/components/email-styles";
import { BrandHeader, resolveBrandName } from "../../src/components/Brand";
import { EmailFooter, type EmailFooterContent } from "../../src/components/EmailFooter";

import type { TransactionalEmailLanguage } from "../../src/types";

export type { TransactionalEmailLanguage } from "../../src/types";

export interface TransactionalEmailLayoutProps {
  language: TransactionalEmailLanguage;
  preview: string;
  firstName?: string;
  heading: string;
  intro: ReactNode;
  children?: ReactNode;
  ctaLabel?: string;
  ctaUrl?: string;
  /** The footer: an account email's reason and settings link, or a notification's unsubscribe. */
  footer: EmailFooterContent;
  /** Instance name shown in the header and footer; defaults to WonderMoney. */
  brandName?: string;
}

function greetingFor(language: TransactionalEmailLanguage, firstName?: string): string {
  const name = firstName?.trim();
  if (language === "pt") return name ? `Olá ${name},` : "Olá,";
  if (language === "es") return name ? `Hola ${name},` : "Hola,";
  if (language === "it") return name ? `Ciao ${name},` : "Ciao,";
  if (language === "fr") return name ? `Bonjour ${name},` : "Bonjour,";
  if (language === "de") return name ? `Guten Tag ${name},` : "Guten Tag,";
  return name ? `Hi ${name},` : "Hi there,";
}

/**
 * The plain layout: greeting, heading, intro, one button and the template's own content, with no
 * tracking. Backs the account emails (verification, reset, invite, API token expiry) and the
 * short notices (bank connection alerts, card reminders); the footer says which it is.
 */
export function TransactionalEmailLayout({
  language,
  preview,
  firstName,
  heading,
  intro,
  children,
  ctaLabel,
  ctaUrl,
  footer,
  brandName,
}: TransactionalEmailLayoutProps) {
  const brand = resolveBrandName(brandName);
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
        <Body className={emailStyles.body}>
          <Container className="mx-auto w-full max-w-[600px]">
            <Section className={emailStyles.brandedFrame}>
              <BrandHeader brandName={brand} />
              <Text className="m-0 mt-[24px] font-sans text-[15px] leading-[23px] text-[#374151]">
                {greetingFor(language, firstName)}
              </Text>
              <Heading as="h1" className="m-0 mt-[8px] font-sans text-[28px] font-semibold leading-[35px] text-[#111111]">
                {heading}
              </Heading>
              <Text className="m-0 mt-[12px] font-sans text-[16px] leading-[25px] text-[#374151]">
                {intro}
              </Text>

              {ctaLabel && ctaUrl ? (
                <Button
                  href={ctaUrl}
                  className={emailStyles.action}
                >
                  {ctaLabel}
                </Button>
              ) : null}

              {children ? (
                <Section className="mt-[24px] font-sans text-[14px] leading-[22px] text-[#4b5563]">
                  {children}
                </Section>
              ) : null}
            </Section>

            <EmailFooter brandName={brand} content={footer} language={language} />
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}
