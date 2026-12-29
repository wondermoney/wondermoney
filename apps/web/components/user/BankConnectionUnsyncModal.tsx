"use client";

import { AlertTriangle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { DrawerDialog } from "@/components/ui/dialog-responsive";
import { Colon } from "@/components/ui/Marks";
import { Text } from "@/components/ui/Typography";
import useDeleteRequisition from "@/lib/api/banking/useDeleteRequisition";

const DATA_SHARING_CONSENTS_URL =
  "https://enablebanking.com/data-sharing-consents/";

interface BankConnectionUnsyncModalProps {
  isOpen: boolean;
  closeModal: () => void;
  requisitionData: {
    id: string | number;
    accountNames: string[];
  };
}

const BankConnectionUnsyncModal: React.FC<BankConnectionUnsyncModalProps> = ({
  isOpen,
  closeModal,
  requisitionData,
}) => {
  const t = useTranslations();
  const locale = useLocale();
  const deleteRequisitionMutation = useDeleteRequisition();
  const formatter = new Intl.ListFormat(locale, {
    style: "long",
    type: "conjunction",
  });
  const onUnsyncAccount = () => {
    deleteRequisitionMutation.mutate(
      { requisitionKey: requisitionData.id },
      {
        onSuccess: (result) => {
          closeModal();
          if (!result?.consentMayRemainOpen) return;
          // Stays until dismissed: it asks the person to do something elsewhere.
          toast.warning(t("account-unsync-consent-title"), {
            description: t("account-unsync-consent-description"),
            duration: Infinity,
            closeButton: true,
            action: {
              label: t("account-unsync-consent-action"),
              onClick: () =>
                window.open(DATA_SHARING_CONSENTS_URL, "_blank", "noopener"),
            },
          });
        },
      },
    );
  };
  return (
    <DrawerDialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) closeModal();
      }}
      title={t("unsync-account")}
      contentClassName="max-w-[500px]"
      footer={
        <>
          <Button variant="outline" onClick={closeModal}>
            {t("cancel")}
          </Button>
          <Button color="danger" onClick={onUnsyncAccount}>
            {t("unsync")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col">
        <div className="text-center">
          <AlertTriangle size="50px" color="orange.300" />
        </div>
        <Text className="mt-4">{t("account-unsync-confirmation")}</Text>
        <Text className="mt-2 underline underline-offset-4">
          {t("account-unsync-note")}
        </Text>
        <Text className="mt-4 font-semibold">
          {t("accounts")}<Colon /> {formatter.format(requisitionData.accountNames)}
        </Text>
        {/* <Checkbox mt={4}>Also delete existing account data</Checkbox> */}
      </div>
    </DrawerDialog>
  );
};

export default BankConnectionUnsyncModal;
