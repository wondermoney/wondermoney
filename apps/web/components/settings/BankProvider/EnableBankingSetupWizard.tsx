"use client";

import type { AnalyticsBankKeySetupEntry } from "@wondermoney/shared/analytics";
import { looksLikePem } from "@wondermoney/shared/enable-banking";
import {
  ArrowLeft,
  Check,
  CircleCheck,
  Copy,
  Download,
  ExternalLink,
  PictureInPicture2,
  TriangleAlert,
  X,
} from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { type ClipboardEvent, useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";

import AccountAddOfflineModal from "@/components/account/AccountCreateOfflineModal";
import StatementImportFlow, {
  useStatementImportAvailable,
} from "@/components/account/StatementImportFlow";
import { Alert } from "@/components/ui/Alert";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/Label";
import { Spinner } from "@/components/ui/Spinner";
import { Text } from "@/components/ui/Typography";
import { useRouter } from "@/i18n/navigation";
import { writableAccounts } from "@/lib/account/account-access";
import { createdAccountHref } from "@/lib/account/offline-account-success";
import { useOpenCreatedAccount } from "@/lib/account/useOpenCreatedAccount";
import { track } from "@/lib/analytics/track";
import { useSetupImpression } from "@/lib/analytics/use-setup-impression";
import useAccounts from "@/lib/api/account/useAccounts";
import { API_ERROR_CODE, getApiErrorCode } from "@/lib/api/errors";
import { useConfirmedFeature, useEnableBankingSetup } from "@/lib/api/instance/useInstance";
import useEnableBankingCredential, {
  type EnableBankingCertificate,
  useActivateEnableBankingCredential,
  useCreateEnableBankingCertificate,
} from "@/lib/api/user/useEnableBankingCredential";
import useProfile from "@/lib/api/user/useProfile";
import { useRateLimitToast } from "@/lib/api/useRateLimitToast";
import { authClient } from "@/lib/auth/client";
import { enableBankingSetupDocsUrl } from "@/lib/docs-links";
import { useFloatingWindow } from "@/lib/hooks/use-floating-window";
import { usePageStart } from "@/lib/hooks/use-page-start";

import AuthenticatorCodeField from "./AuthenticatorCodeField";
import {
  type EnableBankingErrorKey,
  enableBankingErrorKey,
} from "./enable-banking-errors";
import {
  type ActivationRetries,
  ENABLE_BANKING_SETUP_STEP as STEP,
  ENABLE_BANKING_SETUP_STEPS,
  type EnableBankingSetupStep,
  extractApplicationId,
  forgetRememberedStep,
  isTotpError,
  landingStepForError,
  readRememberedStep,
  rememberStep,
  resolveOpeningStep,
  retriesRefusedActivation,
  revisitStepForError,
  startActivationRetries,
  stepNumber,
} from "./enable-banking-setup-steps";
import EnableBankingKeySetupDialog from "./EnableBankingKeySetupDialog";
import {
  useReopenAfterSignIn,
  useSensitiveSession,
  useSignInAgain,
} from "./sign-in-again";

const CERTIFICATE_FILE_NAME = "wondermoney-enable-banking.crt";
export const ENABLE_BANKING_SIGN_IN_URL = "https://enablebanking.com/sign-in/";
export const ENABLE_BANKING_APPLICATIONS_URL =
  "https://enablebanking.com/cp/applications";

/** The message key, under `bankProvider.wizard`, of each step's title. */
const TITLE_KEY = {
  [STEP.signIn]: "signIn.title",
  [STEP.createApplication]: "create.title",
  [STEP.activate]: "activate.title",
  [STEP.applicationId]: "applicationId.title",
  [STEP.done]: "done.title",
} as const satisfies Record<EnableBankingSetupStep, string>;

/** The floating window's size: one column of steps beside Enable Banking's form. */
const FLOATING_SIZE = { width: 420, height: 680 };

/** In the floating window, the link is made in its own document, where the click happened. */
function downloadCertificate(
  certificatePem: string,
  owner: Document = document,
) {
  const url = URL.createObjectURL(
    new Blob([certificatePem], { type: "application/x-pem-file" }),
  );
  const link = owner.createElement("a");
  link.href = url;
  link.download = CERTIFICATE_FILE_NAME;
  link.click();
  URL.revokeObjectURL(url);
}

interface Props {
  /** Where it was opened from, for analytics (`bank_key_setup_started`). */
  entry: AnalyticsBankKeySetupEntry;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * The key is active (or a pasted one was saved): the caller shows the bank list. The wizard
   * has closed itself by then.
   */
  onChooseBank: () => void;
  /** First run can use its own manual form; other entries reuse the account dialog. */
  onChooseManual?: () => void;
  /** As `onChooseManual`, for "Import a statement": a caller with its own import flow opens it. */
  onChooseImport?: () => void;
  /**
   * The step a link asked for (`?bankKeyStep=`), in place of the one this browser remembers. The
   * server's pending key still decides, as it does for a remembered step (`resolveOpeningStep`).
   */
  requestedStep?: EnableBankingSetupStep | null;
}

/**
 * The guided Enable Banking setup: sign in, create the application with this server's values,
 * activate it by linking an account, paste its ID, then on to the bank list. WonderMoney
 * generates the key pair (the private key never leaves the server) and hands out only the
 * certificate. Every place that needs a key before it can list banks opens this; a server whose
 * own application covers the household never does.
 *
 * Where it opens is the server's pending credential first (a certificate waiting for its ID
 * means steps 2 to 4), then the step this browser remembers. The step ids are stable
 * (`ENABLE_BANKING_SETUP_STEP`), for analytics to name: each opening sends
 * `bank_key_setup_started`, then `bank_key_setup_step_viewed` once for each step it shows.
 *
 * Where the browser has Document Picture-in-Picture (desktop Chrome and Edge), the steps can move
 * into a small window that stays on top of Enable Banking's tab, so the values to copy and what to
 * press next stay in sight while the person fills in Enable Banking's form. It is this page,
 * rendered into that window: WonderMoney never reads or touches Enable Banking's page.
 */
export default function EnableBankingSetupWizard({
  entry,
  open,
  onOpenChange,
  onChooseBank,
  onChooseManual,
  onChooseImport,
  requestedStep = null,
}: Props) {
  const t = useTranslations("bankProvider.wizard");
  const tGenerated = useTranslations("bankProvider.generated");
  const format = useFormatter();
  const locale = useLocale();
  const id = useId();
  const notifyIfRateLimited = useRateLimitToast();
  const { data: session } = authClient.useSession();
  const userId = session?.user?.id;
  const userEmail = session?.user?.email ?? null;
  const floating = useFloatingWindow();
  const floatingWindow = floating.window;
  // Both server calls need a session from the last 24 hours: say so before step 1, not at step 2.
  const { sessionFresh, twoFactorEnabled } = useSensitiveSession();
  const signInAgain = useSignInAgain();
  const setup = useEnableBankingSetup();
  const credentialQuery = useEnableBankingCredential({ enabled: open });
  const createCertificate = useCreateEnableBankingCertificate();
  const activate = useActivateEnableBankingCredential();

  // Null until the person moves: the wizard then opens where the server and this browser say.
  const [chosenStep, setChosenStep] = useState<EnableBankingSetupStep | null>(
    null,
  );
  // The certificate created here, kept while this stays mounted so closing and reopening still
  // offers the download, but shown only while it is still the server's pending key (below).
  const [certificate, setCertificate] =
    useState<EnableBankingCertificate | null>(null);
  const [applicationId, setApplicationId] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [totpAsked, setTotpAsked] = useState(false);
  const [certificateError, setCertificateError] = useState<string | null>(null);
  const [manualFailures, setManualFailures] = useState(0);
  const profile = useProfile({ fetch: false });
  const providerEnabled = useConfirmedFeature(features =>
    features.bankSyncProviders?.includes("enable_banking") ?? features.bankSync,
  );
  // This local scope changes with the signed-in person and household. It never leaves the app.
  const scope = profile.isSuccess && profile.data.demo === false && providerEnabled
    ? profile.data.reviewScope : undefined;
  // Only the next manual attempt in this setup can follow an actionable refusal.
  const recovery = useRef<{ scope: string; expiry: string | null; until: number } | null>(null);
  const [activateError, setActivateError] = useState<{
    scope?: string;
    kind: "invalid" | EnableBankingErrorKey;
    message: string;
    revisit: EnableBankingSetupStep | null;
    signInAgain: boolean;
  } | null>(null);
  // What was copied on this visit to the step, so the person sees what's left; and a copy that
  // failed, said on its row (a toast would not show in the floating window).
  const [copiedFields, setCopiedFields] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [copyFailedField, setCopyFailedField] = useState<string | null>(null);
  // Null when closed. Pass only a recognised ID to the existing-key form in memory.
  const [pasteId, setPasteId] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const importAvailable = useStatementImportAvailable();
  const [importOpen, setImportOpen] = useState(false);
  // Replacing a waiting certificate is confirmed first: the one already uploaded stops working.
  const [replaceOpen, setReplaceOpen] = useState(false);
  // A refusal of a just-created key, retried on its own for a few minutes (#1591): the run, and
  // whether one is under way (shown on the application-ID step, with Cancel).
  const retries = useRef<ActivationRetries | null>(null);
  const [retrying, setRetrying] = useState(false);
  useEffect(() => () => retries.current?.dispose(), []);

  const credentialKnown = credentialQuery.isSuccess || credentialQuery.isError;
  const step: EnableBankingSetupStep | null =
    chosenStep ??
    (credentialKnown
      ? resolveOpeningStep(
          credentialQuery.data,
          requestedStep,
          readRememberedStep(userId),
        )
      : null);
  const pendingExpiresAt = credentialQuery.data?.pending?.expiresAt ?? null;
  // Removed, lapsed or replaced since it was created: then it registers nothing, so it is not
  // offered, and step 2 offers a new one instead.
  const liveCertificate =
    certificate &&
    pendingExpiresAt &&
    new Date(certificate.expiresAt).getTime() ===
      new Date(pendingExpiresAt).getTime()
      ? certificate
      : null;
  // The waiting key's certificate: the one made here, or the one the server keeps for it, so a
  // reload or another visit downloads the same certificate again rather than making a new one.
  const certificatePem =
    liveCertificate?.certificatePem ??
    credentialQuery.data?.pending?.certificatePem ??
    null;
  const showTotp = twoFactorEnabled || totpAsked;
  // A step behind the "sign in again" notice is not shown yet.
  const needsSignIn = Boolean(step && step !== STEP.done && !sessionFresh);
  const shownStep = open && !needsSignIn ? step : null;

  const actionableError = activateError?.kind === "errorApplicationNotFound" || activateError?.kind === "errorRefused";
  const canMeasureHelp = Boolean(scope && userId && shownStep && !retrying && !replaceOpen);
  const beginRecovery = useCallback(() => {
    if (scope) recovery.current = { scope, expiry: pendingExpiresAt, until: Date.now() + 30 * 60_000 };
  }, [pendingExpiresAt, scope]);
  const helpRef = useSetupImpression("bank_setup_help", activateError, canMeasureHelp && actionableError && activateError?.scope === scope, beginRecovery);
  const chooseRecovery = (choice: "retry" | "existing_key" | "add" | "import") => {
    const attempt = recovery.current;
    recovery.current = null;
    if (canMeasureHelp && attempt && attempt.scope === scope && attempt.expiry === pendingExpiresAt && Date.now() < attempt.until) {
      track("in_app_nudge_interacted", { nudge: "bank_setup_help", action: "clicked", choice });
    }
  };

  // Once per opening, then once per step shown in it: a re-render, or coming back to a step,
  // sends nothing more. Closing starts the count again.
  const tracked = useRef<{
    started: boolean;
    steps: Set<EnableBankingSetupStep>;
  }>({
    started: false,
    steps: new Set(),
  });
  useEffect(() => {
    if (!open) {
      recovery.current = null;
      tracked.current = { started: false, steps: new Set() };
      return;
    }
    if (!tracked.current.started) {
      tracked.current.started = true;
      track("bank_key_setup_started", { entry });
    }
    if (shownStep && !tracked.current.steps.has(shownStep)) {
      tracked.current.steps.add(shownStep);
      track("bank_key_setup_step_viewed", { step: shownStep });
    }
  }, [entry, open, shownStep]);
  const docsUrl = enableBankingSetupDocsUrl(locale);

  // Leaving the step, or the wizard, ends the retries without a word.
  const disposeRetries = () => {
    retries.current?.dispose();
    retries.current = null;
    setRetrying(false);
  };

  const goTo = (next: EnableBankingSetupStep) => {
    disposeRetries();
    setChosenStep(next);
    setActivateError(null);
    setCertificateError(null);
    setCopiedFields(new Set());
    setCopyFailedField(null);
    if (next === STEP.done) forgetRememberedStep(userId);
    else rememberStep(userId, next);
  };

  const signInAgainHere = () => {
    if (step) rememberStep(userId, step);
    void signInAgain("wizard", entry === "home_card" && step ? step : undefined);
  };
  // Back from signing in again: open where the person left off.
  useReopenAfterSignIn("wizard", () => onOpenChange(true));

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      disposeRetries();
      recovery.current = null;
      setChosenStep(null);
      setManualFailures(0);
      setApplicationId("");
      setTotpCode("");
      setActivateError(null);
      setCertificateError(null);
      setCopiedFields(new Set());
      setCopyFailedField(null);
      floating.close();
    }
    onOpenChange(next);
  };

  // The code is used once: whatever the answer, the next attempt asks for a fresh one.
  const takeTotpInput = () => {
    const code = totpCode.trim();
    setTotpCode("");
    return code ? { totpCode: code } : {};
  };

  const onCreateCertificate = () => {
    recovery.current = null;
    setCertificateError(null);
    createCertificate.mutate(takeTotpInput(), {
      onSuccess: (created) => {
        setCertificate(created);
        setManualFailures(0);
        setReplaceOpen(false);
        rememberStep(userId, STEP.createApplication);
        // Opened by a link to a later step with no certificate: the certificate just made must be
        // registered first, so its arrival does not move them on to the link's step.
        setChosenStep(STEP.createApplication);
      },
      onError: (err) => {
        if (notifyIfRateLimited(err)) return;
        if (isTotpError(err)) setTotpAsked(true);
        setCertificateError(tGenerated(enableBankingErrorKey(err)));
      },
    });
  };

  /** How an activation that did not go through is shown, and where. */
  const showActivateError = (err: unknown) => {
    if (notifyIfRateLimited(err)) return;
    if (isTotpError(err)) setTotpAsked(true);
    const code = getApiErrorCode(err);
    // The key it was checking is gone: drop its certificate too (the credential refetches).
    if (code === API_ERROR_CODE.ENABLE_BANKING_PENDING_CREDENTIAL_MISSING) {
      setCertificate(null);
    }
    // A refusal is explained where it is fixed. The ID stays in its field for the retry.
    const landing = landingStepForError(err);
    if (landing) {
      setChosenStep(landing);
      rememberStep(userId, landing);
    }
    const errorKey = enableBankingErrorKey(err);
    setActivateError({
      kind: errorKey,
      scope,
      message: tGenerated(errorKey),
      revisit: revisitStepForError(err),
      signInAgain: code === "session_not_fresh",
    });
  };

  const onActivated = () => {
    setApplicationId("");
    goTo(STEP.done);
  };

  // Enable Banking may not accept a just-registered application for a few minutes: the same ID is
  // sent again on its own, marked `automatic`, until it is accepted, something else goes wrong, the
  // time is up or the person cancels. Only then is the refusal explained.
  const retryRefusedActivation = (id: string, refusal: unknown) => {
    setRetrying(true);
    const finished = () => {
      retries.current = null;
      setRetrying(false);
    };
    retries.current = startActivationRetries({
      firstRefusal: refusal,
      attempt: () => activate.mutateAsync({ applicationId: id, automatic: true }),
      isRefusal: (err) =>
        getApiErrorCode(err) === API_ERROR_CODE.ENABLE_BANKING_CREDENTIAL_REFUSED,
      onActivated: () => {
        finished();
        onActivated();
      },
      onGaveUp: (err) => {
        finished();
        showActivateError(err);
      },
    });
  };

  const onActivate = (value = applicationId) => {
    if (!value.trim() || activate.isPending || retrying) return;
    const extracted = extractApplicationId(value);
    // Nothing that looks like an ID: said here, without asking the server.
    if (!extracted) {
      setActivateError({
        kind: "invalid",
        message: t(
          looksLikePem(value) ? "applicationId.pem" : "applicationId.invalid",
        ),
        revisit: null,
        signInAgain: false,
      });
      return;
    }
    chooseRecovery("retry");
    setApplicationId(extracted);
    setActivateError(null);
    const totp = takeTotpInput();
    // When the key was created, as the server said before this attempt.
    const createdAt =
      liveCertificate?.createdAt ??
      credentialQuery.data?.pending?.createdAt ??
      null;
    activate.mutate(
      { applicationId: extracted, ...totp },
      {
        onSuccess: onActivated,
        onError: (err) => {
          // Count only this submission. The automatic retry loop has its own callbacks.
          const code = getApiErrorCode(err);
          if (
            code === API_ERROR_CODE.ENABLE_BANKING_CREDENTIAL_REFUSED ||
            code === API_ERROR_CODE.ENABLE_BANKING_APPLICATION_NOT_FOUND
          ) {
            setManualFailures((count) => count + 1);
          }
          if (retriesRefusedActivation(err, createdAt, Boolean(totp.totpCode))) {
            retryRefusedActivation(extracted, err);
            return;
          }
          showActivateError(err);
        },
      },
    );
  };

  // A pasted ID is checked straight away; typed, it waits for Activate or Enter. With the
  // authenticator code still to enter, the paste only fills the field. The ID is taken out of
  // the text pasted with it; a paste without one is said to be no ID, and sends nothing.
  const onPasteApplicationId = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text").trim();
    if (!pasted) return;
    event.preventDefault();
    const extracted = extractApplicationId(pasted);
    if (!looksLikePem(pasted) || extracted)
      setApplicationId(extracted ?? pasted);
    if (!extracted) {
      onActivate(pasted);
      return;
    }
    setActivateError(null);
    if (!showTotp || totpCode.trim()) onActivate(extracted);
  };

  const chooseBank = () => {
    handleOpenChange(false);
    onChooseBank();
  };

  const openPasteForm = () => {
    if (actionableError) chooseRecovery("existing_key");
    handleOpenChange(false);
    setPasteId(extractApplicationId(applicationId) ?? "");
  };

  // From the floating window, its own clipboard: the click that allows the copy happened there.
  const copy = async (field: string, value: string) => {
    try {
      await (floatingWindow ?? window).navigator.clipboard.writeText(value);
      setCopiedFields((copied) => new Set(copied).add(field));
      setCopyFailedField(null);
      if (!floatingWindow) toast.success(tGenerated("copied"));
    } catch {
      setCopyFailedField(field);
    }
  };

  const copyFailedNote = (field: string) =>
    copyFailedField === field ? (
      <p role="alert" className="text-destructive-text text-xs">
        {tGenerated("copyFailed")}
      </p>
    ) : null;

  const copyIcon = (field: string) =>
    copiedFields.has(field) ? (
      <Check className="size-4" aria-hidden />
    ) : (
      <Copy className="size-4" aria-hidden />
    );

  // In the order of Enable Banking's form, labelled as its fields are (it is in English only). The
  // data protection email is the person's own: the application is theirs.
  const controlPanelValues: {
    field: string;
    label: string;
    value: string;
    hint?: string;
  }[] = setup
    ? [
        {
          field: "name",
          label: tGenerated("fieldName"),
          value: setup.applicationName,
        },
        {
          field: "redirectUrl",
          label: tGenerated("fieldRedirectUrl"),
          value: setup.redirectUrl,
        },
        {
          field: "description",
          label: tGenerated("fieldDescription"),
          value: setup.applicationDescription,
        },
        ...(userEmail
          ? [
              {
                field: "dataProtectionEmail",
                label: tGenerated("fieldDataProtectionEmail"),
                value: userEmail,
                hint: tGenerated("dataProtectionEmailHint"),
              },
            ]
          : []),
        {
          field: "privacyUrl",
          label: tGenerated("fieldPrivacyUrl"),
          value: setup.privacyUrl,
        },
        {
          field: "termsUrl",
          label: tGenerated("fieldTermsUrl"),
          value: setup.termsUrl,
        },
      ]
    : [];

  const totpField = showTotp ? (
    <AuthenticatorCodeField
      id={`${id}-totp`}
      value={totpCode}
      onChange={setTotpCode}
    />
  ) : null;

  const guideLink = (
    <a
      href={docsUrl}
      target="_blank"
      rel="noreferrer"
      className="text-primary inline-flex items-center gap-1 self-start text-sm underline-offset-4 hover:underline focus-visible:underline"
    >
      {t("guide")}
      <ExternalLink className="size-3.5" aria-hidden />
    </a>
  );

  const openFloating = async () => {
    if (!step) return;
    if (await floating.open(FLOATING_SIZE)) {
      track("bank_key_setup_floating_guide_opened", { step });
    }
  };

  // Offered beside each way out to Enable Banking, where the steps are about to go out of sight.
  const floatingButton =
    floating.supported && !floatingWindow ? (
      <div className="flex flex-col gap-1">
        <Button
          type="button"
          variant="ghost"
          className="min-h-11 self-start"
          onClick={() => void openFloating()}
        >
          <PictureInPicture2 className="size-4" aria-hidden />
          {t("floating.open")}
        </Button>
        <Text variant="mutedText" className="text-xs">
          {t("floating.openHint")}
        </Text>
      </div>
    ) : null;

  const controlPanelLink = (
    <>
      <Button asChild variant="secondary" className="min-h-11 self-start">
        <a
          href={ENABLE_BANKING_APPLICATIONS_URL}
          target="_blank"
          rel="noreferrer"
        >
          <ExternalLink className="size-4" aria-hidden />
          {t("handoff.openControlPanel")}
        </a>
      </Button>
      {floatingButton}
    </>
  );

  const certificateButtons = (pem: string, again: boolean) => (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        variant="secondary"
        onClick={() => downloadCertificate(pem, floatingWindow?.document)}
      >
        <Download className="size-4" aria-hidden />
        {again ? tGenerated("downloadAgain") : tGenerated("download")}
      </Button>
      <Button
        type="button"
        variant="secondary"
        onClick={() => void copy("certificate", pem)}
      >
        {copyIcon("certificate")}
        {tGenerated("copyCertificate")}
      </Button>
      {copyFailedNote("certificate")}
    </div>
  );

  /** A list of checks or causes under an explanation, as the two activation errors give them. */
  const checkList = (items: React.ReactNode[]) => (
    <ul className="text-foreground flex list-disc flex-col gap-1 pl-5 text-sm">
      {items.map((item, index) => (
        <li key={index}>{item}</li>
      ))}
    </ul>
  );

  const chooseImport = () => {
    if (actionableError) chooseRecovery("import");
    handleOpenChange(false);
    if (onChooseImport) onChooseImport();
    else setImportOpen(true);
  };

  const chooseManual = () => {
    if (actionableError) chooseRecovery("add");
    handleOpenChange(false);
    if (onChooseManual) onChooseManual();
    else setManualOpen(true);
  };

  const errorId = `${id}-application-id-error`;
  const unknownId = activateError?.kind === "errorApplicationNotFound";
  const refused = activateError?.kind === "errorRefused";
  const inputError = activateError?.kind === "invalid" || unknownId;

  const firstRecovery = actionableError && manualFailures < 2;
  const alternative = firstRecovery ? (
    <Button
      type="button"
      variant="ghost"
      className="h-auto min-h-11 self-start text-left whitespace-normal"
      onClick={importAvailable ? chooseImport : chooseManual}
    >
      {t(importAvailable ? "troubleshooting.import" : "manual.action")}
    </Button>
  ) : null;
  const troubleshooting = manualFailures >= 2 && actionableError ? (
    <Alert ref={helpRef} role="status" className="flex flex-col gap-2 text-sm">
      <p id={errorId} className="font-medium">{t("troubleshooting.title")}</p>
      {checkList([
        t("troubleshooting.delay"),
        t("troubleshooting.environment"),
        t("troubleshooting.link"),
      ])}
      <Button
        type="button"
        variant="ghost"
        className="h-auto min-h-11 self-start text-left whitespace-normal"
        onClick={openPasteForm}
      >
        {t("troubleshooting.paste")}
      </Button>
      {importAvailable ? (
        <Button
          type="button"
          variant="ghost"
          className="h-auto min-h-11 self-start text-left whitespace-normal"
          onClick={chooseImport}
        >
          {t("troubleshooting.import")}
        </Button>
      ) : null}
    </Alert>
  ) : null;

  const stepIndex = step ? stepNumber(step) : 0;
  const backTo =
    step && step !== STEP.signIn && step !== STEP.done
      ? ENABLE_BANKING_SETUP_STEPS[stepIndex - 2]
      : null;

  // Not while a refusal is being retried: leaving the step would end the retries, and an attempt
  // under way that succeeds would then be lost.
  const backButton = backTo ? (
    <Button
      type="button"
      variant="ghost"
      disabled={activate.isPending || retrying}
      onClick={() => goTo(backTo)}
    >
      <ArrowLeft className="size-4" aria-hidden />
      {t("back")}
    </Button>
  ) : null;

  const footerFor = (primary: React.ReactNode) => (
    <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-between">
      {backButton ?? <span className="hidden sm:block" />}
      {primary}
    </div>
  );

  const nextButton = (next: EnableBankingSetupStep, disabled = false) => (
    <Button type="button" disabled={disabled} onClick={() => goTo(next)}>
      {t(refused ? "applicationId.review" : "next")}
    </Button>
  );

  let body: React.ReactNode = (
    <div className="flex justify-center py-8">
      <Spinner />
    </div>
  );
  let footer: React.ReactNode = undefined;

  if (needsSignIn) {
    body = (
      <Text variant="mutedText" className="text-sm">
        {t("signInAgain.body")}
      </Text>
    );
    footer = (
      <Button
        type="button"
        className="w-full sm:w-auto"
        onClick={signInAgainHere}
      >
        {t("signInAgain.action")}
      </Button>
    );
  } else if (step === STEP.signIn) {
    body = (
      <div className="flex flex-col gap-4">
        <Text className="text-sm">{t("signIn.why")}</Text>
        <Text variant="mutedText" className="text-sm">
          {t("signIn.body")}
        </Text>
        <Button asChild variant="secondary" className="self-start">
          <a href={ENABLE_BANKING_SIGN_IN_URL} target="_blank" rel="noreferrer">
            <ExternalLink className="size-4" aria-hidden />
            {t("signIn.open")}
          </a>
        </Button>
        {floatingButton}
        <Text variant="mutedText" className="text-sm">
          {t("handoff.signInReturn")}
        </Text>
        {guideLink}
      </div>
    );
    footer = footerFor(nextButton(STEP.createApplication));
  } else if (step === STEP.createApplication) {
    const hasCertificate = Boolean(pendingExpiresAt);
    body = (
      <div className="flex flex-col gap-6">
        <Text variant="mutedText" className="text-sm">
          {t("create.body")}
        </Text>
        {controlPanelLink}
        <Text variant="mutedText" className="text-sm">
          {t("handoff.createReturn")}
        </Text>

        <Alert variant="warning" role="note">
          <TriangleAlert className="size-4" aria-hidden />
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium">{t("create.environment")}</p>
            <p className="text-sm">{t("create.environmentWhy")}</p>
          </div>
        </Alert>

        <dl className="flex flex-col gap-4">
          {controlPanelValues.map(({ field, label, value, hint }) => (
            <div key={field} className="flex flex-col gap-1">
              <dt className="text-muted-foreground flex items-center gap-2 text-xs">
                {label}
                {copiedFields.has(field) ? (
                  <span className="text-success-text inline-flex items-center gap-1">
                    <Check className="size-3" aria-hidden />
                    {tGenerated("copiedShort")}
                  </span>
                ) : null}
              </dt>
              <dd className="flex items-center gap-2">
                <Input
                  readOnly
                  value={value}
                  aria-label={label}
                  className="font-mono text-xs"
                  onFocus={(event) => event.currentTarget.select()}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  className="shrink-0"
                  aria-label={tGenerated("copyValue", { field: label })}
                  onClick={() => void copy(field, value)}
                >
                  {copyIcon(field)}
                </Button>
              </dd>
              {hint ? (
                <Text variant="mutedText" className="text-xs">
                  {hint}
                </Text>
              ) : null}
              {copyFailedNote(field)}
            </div>
          ))}
        </dl>
        {setup ? (
          <Text variant="mutedText" className="-mt-2 text-xs">
            {t("create.allFieldsRequired")}
          </Text>
        ) : null}

        <section className="flex flex-col gap-3" aria-labelledby={`${id}-cert`}>
          <p id={`${id}-cert`} className="text-sm font-medium">
            {t("create.certificate")}
          </p>
          <Text variant="mutedText" className="text-sm">
            {t("create.certificateHint")}
          </Text>
          {certificatePem ? (
            <>
              {certificateButtons(certificatePem, !liveCertificate)}
              {!liveCertificate && pendingExpiresAt ? (
                <Text variant="mutedText" className="text-sm">
                  {t("create.waitingSame", {
                    date: format.dateTime(new Date(pendingExpiresAt), {
                      dateStyle: "medium",
                    }),
                  })}
                </Text>
              ) : null}
            </>
          ) : pendingExpiresAt ? (
            <Text variant="mutedText" className="text-sm">
              {t("create.waiting", {
                date: format.dateTime(new Date(pendingExpiresAt), {
                  dateStyle: "medium",
                }),
              })}
            </Text>
          ) : (
            <>
              {totpField}
              <Button
                type="button"
                variant="secondary"
                className="self-start"
                loading={createCertificate.isPending}
                disabled={createCertificate.isPending}
                onClick={onCreateCertificate}
              >
                {tGenerated("create")}
              </Button>
            </>
          )}
          {/* Its confirmation is a dialog on the page, out of sight from the floating window. */}
          {pendingExpiresAt && !floatingWindow ? (
            <Button
              type="button"
              variant="link"
              className="h-auto self-start p-0"
              onClick={() => {
                setCertificateError(null);
                setReplaceOpen(true);
              }}
            >
              {tGenerated("recreate")}
            </Button>
          ) : null}
          {certificateError && !replaceOpen ? (
            <Alert variant="destructive" className="text-sm">
              {certificateError}
            </Alert>
          ) : null}
        </section>

        <div className="flex flex-col gap-2">
          {floatingWindow ? null : (
            <Button
              type="button"
              variant="link"
              className="h-auto self-start p-0"
              onClick={openPasteForm}
            >
              {t("create.haveKey")}
            </Button>
          )}
          {guideLink}
        </div>
      </div>
    );
    footer = footerFor(nextButton(STEP.activate, !hasCertificate));
  } else if (step === STEP.activate) {
    body = (
      <div className="flex flex-col gap-4">
        {/* First, since the step opens at its top: it is why the person is back here. */}
        {troubleshooting ?? (refused ? (
          <Alert ref={helpRef} variant="destructive" className="text-sm">
            <div className="flex flex-col gap-2">
              <p className="font-medium">{t("activate.refused.title")}</p>
              {checkList([
                t("activate.refused.unfinished"),
                t("activate.refused.requested"),
                t("activate.refused.linking"),
              ])}
              <p>{t("activate.refused.then")}</p>
            </div>
          </Alert>
        ) : null)}
        {alternative}
        <Text variant="mutedText" className="text-sm">
          {t("activate.body")}
        </Text>
        {controlPanelLink}
        {!refused ? (
          <Text variant="mutedText" className="text-sm">
            {t("handoff.activateReturn")}
          </Text>
        ) : null}
        {/* The two buttons the application's page shows, drawn with our own parts: the one to
            press, and the one to skip. */}
        <ul className="divide-border divide-y">
          <li className="flex items-start gap-3 py-3">
            <Check
              className="text-success-text mt-0.5 size-4 shrink-0"
              aria-hidden
            />
            <div className="min-w-0">
              <p className="text-sm font-medium">{t("activate.link")}</p>
              <p className="text-muted-foreground text-xs leading-5">
                {t("activate.linkHint")}
              </p>
            </div>
          </li>
          <li className="flex items-start gap-3 py-3">
            <X
              className="text-muted-foreground mt-0.5 size-4 shrink-0"
              aria-hidden
            />
            <div className="min-w-0">
              <p className="text-muted-foreground text-sm font-medium">
                {t("activate.request")}
              </p>
              <p className="text-muted-foreground text-xs leading-5">
                {t("activate.requestHint")}
              </p>
            </div>
          </li>
        </ul>
        {guideLink}
      </div>
    );
    footer = footerFor(nextButton(STEP.applicationId));
  } else if (step === STEP.applicationId) {
    body = (
      <form
        id={`${id}-activate`}
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          onActivate();
        }}
      >
        <Text variant="mutedText" className="text-sm">
          {t("handoff.applicationIdReturn")}
        </Text>
        {controlPanelLink}
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-application-id`}>
            {t("applicationId.label")}
          </Label>
          <Input
            id={`${id}-application-id`}
            value={applicationId}
            autoComplete="off"
            spellCheck={false}
            disabled={activate.isPending || retrying}
            placeholder={tGenerated("applicationIdPlaceholder")}
            className="font-mono"
            aria-invalid={inputError || undefined}
            aria-describedby={inputError ? errorId : undefined}
            onPaste={onPasteApplicationId}
            onChange={(event) => {
              setApplicationId(event.target.value);
              setActivateError(null);
            }}
          />
          <Text variant="mutedText" className="text-xs">
            {t("applicationId.hint")}
          </Text>
        </div>
        {totpField}
        {retrying ? (
          <div className="flex flex-col gap-2">
            <div
              role="status"
              aria-live="polite"
              className="text-muted-foreground flex items-center gap-2 text-sm"
            >
              <Spinner />
              <span>{t("applicationId.retrying")}</span>
            </div>
            <Button
              type="button"
              variant="secondary"
              className="self-start"
              onClick={() => retries.current?.stop()}
            >
              {t("applicationId.stopRetrying")}
            </Button>
          </div>
        ) : activate.isPending ? (
          <div
            aria-live="polite"
            className="text-muted-foreground flex items-center gap-2 text-sm"
          >
            <Spinner />
            <span>{t("applicationId.checking")}</span>
          </div>
        ) : null}
        {troubleshooting ?? (activateError ? (
          <div ref={helpRef} className="flex flex-col gap-2">
            <p
              id={errorId}
              role="alert"
              className="text-destructive-text text-sm"
            >
              {unknownId
                ? t("applicationId.notFound.title")
                : activateError.message}
            </p>
            {unknownId ? (
              <>
                {checkList([
                  t("applicationId.notFound.id"),
                  // "Download it again below" only when there is a certificate to download.
                  certificatePem
                    ? `${t("applicationId.notFound.certificate")} ${t("applicationId.notFound.certificateAgain")}`
                    : t("applicationId.notFound.certificate"),
                  t("applicationId.notFound.production"),
                  t("applicationId.notFound.clock"),
                ])}
                {certificatePem
                  ? certificateButtons(certificatePem, true)
                  : null}
                {/* Registered with "Generate in the browser", the application has the key in that
                    file, not this certificate: it works as it is, with no bank to link again. */}
                <p className="text-sm">{t("applicationId.notFound.pem")}</p>
                {floatingWindow ? null : (
                  <Button
                    type="button"
                    variant="secondary"
                    className="self-start"
                    onClick={openPasteForm}
                  >
                    {t("create.haveKey")}
                  </Button>
                )}
              </>
            ) : null}
            {alternative}
            {activateError.signInAgain ? (
              <Button
                type="button"
                variant="secondary"
                className="self-start"
                onClick={signInAgainHere}
              >
                {t("signInAgain.action")}
              </Button>
            ) : null}
            {activateError.revisit ? (
              <Button
                type="button"
                variant="secondary"
                className="self-start"
                onClick={() => goTo(activateError.revisit!)}
              >
                {t("applicationId.revisit", {
                  step: stepNumber(activateError.revisit),
                  title: t(TITLE_KEY[activateError.revisit]),
                })}
              </Button>
            ) : null}
          </div>
        ) : null)}
        {guideLink}
      </form>
    );
    footer = footerFor(
      <Button
        type="submit"
        form={`${id}-activate`}
        loading={activate.isPending || retrying}
        disabled={
          applicationId.trim().length === 0 || activate.isPending || retrying
        }
      >
        {manualFailures > 0 || activateError?.kind === "errorUnavailable"
          ? t("applicationId.retry")
          : tGenerated("activate")}
      </Button>,
    );
  } else if (step === STEP.done) {
    body = (
      <div className="flex items-start gap-3">
        <CircleCheck
          className="text-success-text mt-0.5 size-5 shrink-0"
          aria-hidden
        />
        <Text className="text-sm">{t("done.body")}</Text>
      </div>
    );
    footer = (
      <Button type="button" className="w-full sm:w-auto" onClick={chooseBank}>
        {t("done.chooseBank")}
      </Button>
    );
  }

  const title = needsSignIn
    ? t("signInAgain.title")
    : step
      ? t(TITLE_KEY[step])
      : t("title");
  const progress =
    step && step !== STEP.done && !needsSignIn
      ? t("progress", {
          current: stepIndex,
          total: ENABLE_BANKING_SETUP_STEPS.length - 1,
        })
      : undefined;

  // The steps are in the floating window: the dialog says where, and brings them back.
  const floatingHere = open && floatingWindow !== null;
  // Each step starts at its top, from its title, wherever the steps are.
  const shownPage = shownStep ?? undefined;
  const { contentRef: floatingContentRef, titleRef: floatingTitleRef } =
    usePageStart(floatingHere ? shownPage : undefined);

  return (
    <>
      <DrawerDialog
        open={open}
        onOpenChange={handleOpenChange}
        title={title}
        description={progress}
        contentClassName={needsSignIn ? "md:max-w-lg" : undefined}
        footer={floatingHere ? undefined : footer}
        page={floatingHere ? undefined : shownPage}
      >
        {floatingHere ? (
          <div className="flex flex-col gap-3">
            <Text className="text-sm">{t("floating.active")}</Text>
            <Button
              type="button"
              variant="secondary"
              className="min-h-11 self-start"
              onClick={floating.close}
            >
              {t("floating.bringBack")}
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-6">
            {body}
            {shownStep && shownStep !== STEP.done ? (
              <section className="border-border flex flex-col gap-2 border-t pt-4">
                <Text variant="mutedText" className="text-sm">
                  {t("handoff.resume")}
                </Text>
                {importAvailable && !alternative && !troubleshooting ? (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      className="min-h-11 self-start"
                      disabled={
                        createCertificate.isPending ||
                        activate.isPending ||
                        retrying
                      }
                      onClick={chooseImport}
                    >
                      {t("import.action")}
                    </Button>
                    <Text variant="mutedText" className="text-xs">
                      {t("import.hint")}
                    </Text>
                  </>
                ) : null}
                {alternative && !importAvailable ? null : (
                  <>
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-auto min-h-11 self-start text-left whitespace-normal"
                      disabled={
                        createCertificate.isPending ||
                        activate.isPending ||
                        retrying
                      }
                      onClick={chooseManual}
                    >
                      {t("manual.action")}
                    </Button>
                    <Text variant="mutedText" className="text-xs">
                      {t("manual.hint")}
                    </Text>
                  </>
                )}
              </section>
            ) : null}
          </div>
        )}
      </DrawerDialog>
      {floatingHere
        ? createPortal(
            <div
              ref={floatingContentRef}
              className="bg-background text-foreground flex h-dvh flex-col gap-6 overflow-y-auto p-4 sm:p-6"
            >
              <header className="flex flex-col gap-1">
                {progress ? (
                  <p className="text-muted-foreground text-xs">{progress}</p>
                ) : null}
                <h2
                  ref={floatingTitleRef}
                  tabIndex={-1}
                  className="text-lg font-semibold outline-hidden"
                >
                  {title}
                </h2>
              </header>
              {body}
              {footer}
            </div>,
            floatingWindow.document.body,
          )
        : null}
      {manualOpen ? (
        <ManualAccountFallback onClose={() => setManualOpen(false)} />
      ) : null}
      {importOpen ? (
        <StatementImportFallback onClose={() => setImportOpen(false)} />
      ) : null}
      <AlertDialog
        open={replaceOpen}
        onOpenChange={(next) => {
          if (createCertificate.isPending) return;
          setReplaceOpen(next);
          if (!next) setCertificateError(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("create.replace.title")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("create.replace.body")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {showTotp ? (
            <AuthenticatorCodeField
              id={`${id}-replace-totp`}
              value={totpCode}
              onChange={setTotpCode}
            />
          ) : null}
          {certificateError ? (
            <Alert variant="destructive" className="text-sm">
              {certificateError}
            </Alert>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={createCertificate.isPending}>
              {t("create.replace.cancel")}
            </AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              loading={createCertificate.isPending}
              disabled={createCertificate.isPending}
              onClick={onCreateCertificate}
            >
              {t("create.replace.confirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <EnableBankingKeySetupDialog
        key={pasteId === null ? "closed" : "open"}
        initialApplicationId={pasteId ?? ""}
        open={pasteId !== null}
        onOpenChange={(next) => setPasteId(next ? "" : null)}
        isUpdate={credentialQuery.data?.status === "active"}
        onSaved={() => {
          forgetRememberedStep(userId);
          onChooseBank();
        }}
      />
    </>
  );
}

/** Mount the existing manual flow only after it is chosen, with its usual post-create route. */
function ManualAccountFallback({ onClose }: { onClose: () => void }) {
  const openCreatedAccount = useOpenCreatedAccount();
  return (
    <AccountAddOfflineModal
      isOpen
      closeModal={onClose}
      onSuccess={openCreatedAccount}
    />
  );
}

/**
 * The import, mounted only after it is chosen. A statement goes into an account: with none to
 * write to, the manual form comes first and the import opens on the new account's own page, since
 * the place that opened the wizard (an empty state) may be gone once there is an account.
 */
function StatementImportFallback({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const { data, isSuccess } = useAccounts();
  if (!isSuccess) return null;
  if (writableAccounts(data?.accounts ?? []).length > 0) {
    return <StatementImportFlow open onClose={onClose} onImported={onClose} />;
  }
  return (
    <AccountAddOfflineModal
      isOpen
      quickAdd
      closeModal={onClose}
      onSuccess={(account) => {
        if (account) router.push(`${createdAccountHref(account)}?start=import`);
      }}
    />
  );
}
