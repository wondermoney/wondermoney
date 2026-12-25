"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { useInstanceName } from "@/components/instance/InstanceNameProvider";
import { SettingsSection } from "@/components/settings/SettingsSection";
import { useRouter } from "@/i18n/navigation";
import { useDataRestoreOverview } from "@/lib/api/user/useDataRestore";

import { Button } from "../ui/button";
import UserAccountDelete from "../user/UserAccountDelete";
import AiFeatures from "./AiFeatures";
import AnalyticsSettings from "./AnalyticsSettings";
import DataExport from "./DataExport";
import DataRestore, { shouldOfferRestore } from "./DataRestore";

export default function Privacy() {
  const t = useTranslations();
  const instanceName = useInstanceName();
  const router = useRouter();
  const { data: restoreOverview } = useDataRestoreOverview();

  const [isDeleteUserAccountModalOpen, setIsDeleteUserAccountModalOpen] =
    useState(false);

  return (
    <div>
      <AnalyticsSettings />
      <AiFeatures />

      <SettingsSection
        title={t("privacy-data-sharing-title")}
        description={t("privacy-data-sharing-description")}
      >
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={() => router.push("/settings?tab=connections")}
          >
            {t("privacy-data-sharing-cta")}
          </Button>
        </div>
      </SettingsSection>

      <SettingsSection
        title={t("privacy-account-visibility-title")}
        description={t("privacy-account-visibility-description")}
      >
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={() => router.push("/accounts")}
          >
            {t("privacy-account-visibility-cta")}
          </Button>
        </div>
      </SettingsSection>

      <SettingsSection
        title={t("privacy-data-export-title")}
        description={t("privacy-data-export-description")}
      >
        <div>
          <DataExport />
        </div>
      </SettingsSection>

      {shouldOfferRestore(restoreOverview) ? (
        <SettingsSection
          title={t("privacy-data-restore-title")}
          description={t("privacy-data-restore-description")}
        >
          <div>
            <DataRestore
              restoredAction={
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => router.push("/accounts")}
                >
                  {t("privacy-data-restore-restored-cta")}
                </Button>
              }
            />
          </div>
        </SettingsSection>
      ) : null}

      <SettingsSection
        title={t("delete-wondermoney-account", { instanceName })}
        description={t("delete-wondermoney-account-description", { instanceName })}
      >
        <div>
          <Button
            type="button"
            variant="destructive"
            onClick={() => setIsDeleteUserAccountModalOpen(true)}
          >
            {t("delete-wondermoney-account", { instanceName })}
          </Button>
          <UserAccountDelete
            isOpen={isDeleteUserAccountModalOpen}
            closeModal={() => setIsDeleteUserAccountModalOpen(false)}
          />
        </div>
      </SettingsSection>
    </div>
  );
}
