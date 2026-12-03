import type { ReactNode } from "react";
import { ConsumersPage } from "../consumers/ConsumersPage";
import { t } from "../i18n";
import { SectionsPage } from "../layout/SectionsPage";
import { ProvidersPage } from "../providers/ProvidersPage";
import { ConnectionsPage } from "./ConnectionsPage";

/** Where parcels come from, where news goes, and the providers behind both. */
export default function SourcesPage(): ReactNode {
  return (
    <SectionsPage title={t.shell.nav.connections}>
      <ConnectionsPage />
      <ConsumersPage />
      <ProvidersPage />
    </SectionsPage>
  );
}
