import { Fragment } from "react";
import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Link,
  Preview,
  Section,
  Tailwind,
  Text,
  pixelBasedPreset,
} from "react-email";

import { emailStyles } from "./email-styles.js";
import { BrandHeader, resolveBrandName } from "./Brand.js";
import { EmailFooter, type EmailFooterContent } from "./EmailFooter.js";
import { StepFlow, type StepItem } from "./LifecycleVisuals.js";
import type { TransactionalEmailLanguage } from "../types";

function greetingFor(language: TransactionalEmailLanguage, firstName?: string): string {
  const name = firstName?.trim();
  if (language === "pt") return name ? `Olá ${name},` : "Olá,";
  if (language === "es") return name ? `Hola ${name},` : "Hola,";
  if (language === "it") return name ? `Ciao ${name},` : "Ciao,";
  if (language === "fr") return name ? `Bonjour ${name},` : "Bonjour,";
  if (language === "de") return name ? `Guten Tag ${name},` : "Guten Tag,";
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
  alternative?: { label: string; href: string };
  ctaLabel?: string;
  ctaUrl?: string;
  /** The footer: an account email's reason and settings link, or a notification's unsubscribe. */
  footer: EmailFooterContent;
}

/**
 * The branded shell of the lifecycle and account notices (welcome, data export ready, bank
 * recovery): greeting, heading, paragraphs, an optional step list, one button, and the footer the
 * template asks for. Each template supplies its own copy; the API never does.
 */
export function LifecycleNudgeLayout({
  language,
  preview,
  firstName,
  heading,
  body,
  steps,
  alternative,
  ctaLabel,
  ctaUrl,
  footer,
  brandName,
}: LifecycleNudgeLayoutProps) {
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
        <Body className={emailStyles.body}>
          <Container className="mx-auto w-full max-w-[600px]">
            <Section className={emailStyles.brandedFrame}>
              <BrandHeader brandName={brand} />
              <Text className="m-0 mt-[24px] font-sans text-[15px] leading-[23px] text-[#374151]">
                {greetingFor(language, firstName)}
              </Text>
              <Heading as="h1" className="m-0 mt-[8px] font-sans text-[26px] font-semibold leading-[33px] text-[#111111]">
                {heading}
              </Heading>

              {body.map((paragraph, index) => (
                <Fragment key={index}>
                  <Text className="m-0 mt-[12px] font-sans text-[16px] leading-[25px] text-[#374151]">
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
                  className={emailStyles.action}
                >
                  {ctaLabel}
                </Button>
              ) : null}
              {alternative ? (
                <Text className="m-0 mt-[16px] font-sans text-[14px] leading-[20px]">
                  <Link href={alternative.href} className="text-[#6044b5] underline">
                    {alternative.label}
                  </Link>
                </Text>
              ) : null}
            </Section>

            <EmailFooter brandName={brand} content={footer} language={language} />
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}
