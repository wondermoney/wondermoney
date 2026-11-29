import {
  Body,
  Column,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Preview,
  Row,
  Section,
  Tailwind,
  Text,
  pixelBasedPreset,
} from "react-email";

import { brandFooterText, resolveBrandName } from "../components/Brand";
import type { InternalAlertDetail, InternalAlertEmailProps } from "../types";

export type { InternalAlertEmailProps } from "../types";

const ACCENT = { info: "#7c3aed", warning: "#b45309" } as const;

const FEEDBACK_TYPE = { bug: "Bug", feature_request: "Feature request", other: "Other" } as const;

/**
 * The team's own notices, in English only: the recipient is whoever reads the server's
 * `SUPPORT_EMAIL`, not an account holder. The signup notice keeps a Portuguese subject for a
 * Portuguese account, as it always has.
 */
export const COPY = {
  en: {
    accountDeleted: { subject: (brand: string) => `${brand} - Account deleted`, title: "Account deleted", userEmail: "User email", appuserKey: "Appuser key", deletedAt: "Deleted at" },
    userSignup: { subject: (brand: string) => `${brand} - INTERNAL User Signup`, subjectPt: (brand: string) => `${brand} - INTERNAL Registo de Utilizador`, title: "New user signup", email: "Email" },
    supportRequest: { subject: (brand: string) => `${brand} - Support`, title: "Support request", name: "Name", email: "Email" },
    feedback: { subject: (brand: string, type: string) => `${brand} - Feedback (${type})`, title: "Feedback", type: "Type", name: "Name", email: "Email", page: "Page" },
  },
} as const;

interface ResolvedAlert {
  details: InternalAlertDetail[];
  intro?: string;
  subject: string;
  title: string;
  variant: "info" | "warning";
}

function resolveAlert(props: InternalAlertEmailProps): ResolvedAlert {
  const brand = resolveBrandName(props.brandName);
  const t = COPY.en;
  switch (props.kind) {
    case "account_deleted":
      return {
        details: [
          { label: t.accountDeleted.userEmail, value: props.userEmail },
          { label: t.accountDeleted.appuserKey, value: String(props.appuserKey) },
          { label: t.accountDeleted.deletedAt, value: (props.deletedAt instanceof Date ? props.deletedAt : new Date(props.deletedAt)).toISOString() },
        ],
        subject: t.accountDeleted.subject(brand),
        title: t.accountDeleted.title,
        variant: "info",
      };
    case "user_signup":
      return {
        details: [{ label: t.userSignup.email, value: props.userEmail }],
        subject: props.accountLanguage === "pt" ? t.userSignup.subjectPt(brand) : t.userSignup.subject(brand),
        title: t.userSignup.title,
        variant: "info",
      };
    case "support_request":
      return {
        details: [
          { label: t.supportRequest.name, value: props.name },
          { label: t.supportRequest.email, value: props.email },
        ],
        intro: props.message,
        subject: t.supportRequest.subject(brand),
        title: t.supportRequest.title,
        variant: "info",
      };
    case "feedback": {
      const type = FEEDBACK_TYPE[props.feedbackType];
      return {
        details: [
          { label: t.feedback.type, value: type },
          ...(props.name ? [{ label: t.feedback.name, value: props.name }] : []),
          { label: t.feedback.email, value: props.email },
          ...(props.page ? [{ label: t.feedback.page, value: props.page }] : []),
        ],
        intro: props.message,
        subject: t.feedback.subject(brand, type),
        title: t.feedback.title,
        variant: "info",
      };
    }
  }
}

export const getInternalAlertSubject = (props: InternalAlertEmailProps) => resolveAlert(props).subject;

export const getInternalAlertPreheader = (props: InternalAlertEmailProps) => {
  const { intro, title } = resolveAlert(props);
  return intro?.trim() ? intro.trim() : title;
};

export default function InternalAlertEmail(props: InternalAlertEmailProps) {
  const { details, intro, title, variant } = resolveAlert(props);
  const brand = resolveBrandName(props.brandName);
  const accent = ACCENT[variant];

  return (
    <Html lang="en">
      <Head />
      <Preview>{getInternalAlertPreheader(props)}</Preview>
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
            <Section
              className="border-t-[3px] border-solid border-x-0 border-b-0 bg-white px-[26px] pb-[26px] pt-[20px]"
              style={{ borderTopColor: accent }}
            >
              <Text className="m-0 font-sans text-[11px] font-semibold uppercase leading-[16px] tracking-[0.06em]" style={{ color: accent }}>
                {brand} · Internal {variant === "warning" ? "alert" : "notice"}
              </Text>
              <Heading as="h1" className="m-0 mt-[8px] font-sans text-[22px] font-semibold leading-[29px] text-[#111111]">
                {title}
              </Heading>
              {intro?.trim() ? (
                <Text className="m-0 mt-[10px] whitespace-pre-line font-sans text-[14px] leading-[22px] text-[#374151]">
                  {intro}
                </Text>
              ) : null}

              {details.length > 0 ? (
                <Section className="mt-[18px] rounded-[8px] border border-solid border-[#e5e7eb] px-[16px] py-[6px]">
                  {details.map((detail, index) => (
                    <Row key={`${index}-${detail.label}`}>
                      <Column className="py-[8px] align-top" style={{ borderTop: index > 0 ? "1px solid #eef0f2" : undefined, width: "38%" }}>
                        <Text className="m-0 font-sans text-[12px] leading-[18px] text-[#6b7280]">{detail.label}</Text>
                      </Column>
                      <Column className="py-[8px] align-top" style={{ borderTop: index > 0 ? "1px solid #eef0f2" : undefined }}>
                        <Text className="m-0 break-words font-mono text-[12px] leading-[18px] text-[#111111]">{detail.value || "—"}</Text>
                      </Column>
                    </Row>
                  ))}
                </Section>
              ) : null}
            </Section>

            <Section className="px-[20px] pb-[8px] pt-[18px] text-center">
              <Hr className="my-[10px] border-[#e5e7eb]" />
              <Text className="m-0 font-sans text-[10px] leading-[16px] text-[#9ca3af]">
                Automated internal notification · {brandFooterText(brand)}
              </Text>
            </Section>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}
