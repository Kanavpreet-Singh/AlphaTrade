import type { Metadata } from "next";
import { getInstruments, getModels } from "@/lib/api";
import { PageHeader } from "@/components/ui";
import { SettingsForm } from "./SettingsForm";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const [models, instruments] = await Promise.all([getModels(), getInstruments()]);
  return (
    <div>
      <PageHeader title="Settings" />
      <SettingsForm models={models} instruments={instruments.map((i) => ({ symbol: i.symbol, assetClass: i.assetClass }))} />
    </div>
  );
}
