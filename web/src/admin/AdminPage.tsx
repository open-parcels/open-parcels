import type { ReactNode } from "react";
import { SectionsPage } from "../layout/SectionsPage";
import { ADMIN } from "../layout/sections";
import { SettingsPage } from "../settings/SettingsPage";
import { StatusPage } from "./StatusPage";
import { TokensPage } from "./TokensPage";

/** Everything for the admin, in the order of `ADMIN`'s sections. */
export default function AdminPage(): ReactNode {
  return (
    <SectionsPage group={ADMIN}>
      <SettingsPage />
      <StatusPage />
      <TokensPage />
    </SectionsPage>
  );
}
