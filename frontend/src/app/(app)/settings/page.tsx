import type { Metadata } from "next";
import { getInstruments, getModels, getRiskSettings } from "@/lib/api";
import { PageHeader } from "@/components/ui";
import { SettingsForm } from "./SettingsForm";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const [models, instruments, risk] = await Promise.all([getModels(), getInstruments(), getRiskSettings()]);
  return (
    <div>
      <PageHeader title="Settings" />
      <SettingsForm
        models={models}
        risk={risk}
        instruments={instruments.map((i) => ({ symbol: i.symbol, assetClass: i.assetClass, onWatchlist: i.onWatchlist }))}
      />
    </div>
  );
}
