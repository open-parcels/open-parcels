import type { ReactNode } from "react";
import { t } from "../i18n";
import { SectionsPage } from "../layout/SectionsPage";
import { SettingsPage } from "../settings/SettingsPage";
import { StatusPage } from "./StatusPage";
import { TokensPage } from "./TokensPage";

/** Everything for the admin. */
export default function AdminPage(): ReactNode {
  return (
    <SectionsPage title={t.shell.nav.admin}>
      <StatusPage />
      <SettingsPage />
      <TokensPage />
    </SectionsPage>
  );
}
