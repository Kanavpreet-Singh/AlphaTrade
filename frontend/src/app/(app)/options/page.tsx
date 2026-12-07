import type { Metadata } from "next";
import { getIndices } from "@/lib/api";
import { StrategyBuilder } from "@/components/options/StrategyBuilder";
import { PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Options strategy builder" };

export default async function OptionsPage() {
  const nifty = (await getIndices()).find((i) => i.symbol === "NIFTY 50");
  return (
    <div>
      <PageHeader title="Options strategy builder" />
      <StrategyBuilder spot={nifty?.value ?? 26_000} underlying="Nifty 50" />
    </div>
  );
}
