import type { ReactNode } from "react";
import { ConsumersPage } from "../consumers/ConsumersPage";
import { SectionsPage } from "../layout/SectionsPage";
import { INTEGRATIONS } from "../layout/sections";
import { ProvidersPage, ThemesSection } from "../providers/ProvidersPage";
import { ConnectionsPage } from "./ConnectionsPage";

/** Where parcels come from, where news goes, the carrier plugins behind both, and the themes. */
export default function IntegrationsPage(): ReactNode {
  return (
    <SectionsPage group={INTEGRATIONS}>
      <ConnectionsPage />
      <ConsumersPage />
      <ProvidersPage />
      <ThemesSection />
    </SectionsPage>
  );
}
