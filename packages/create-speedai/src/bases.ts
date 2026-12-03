// The base-pack registry (M5c). Each entry names the canonical pack whose
// sources ARE the template, plus the pack-word substitution tokens for it.
// Adding a base pack later is one entry here — no template fork to maintain.
import type { BasePack } from "./substitute.ts";

export const BASE_PACKS: readonly BasePack[] = [
  {
    id: "dealflow",
    sourceDir: "workflows/dealflow",
    summary: "VC deal-flow triage — thesis fit, scoring, partner one-pager, approval-gated outreach",
    tokens: [
      { from: "Dealflow", target: "pascal" },
      { from: "dealflow", target: "kebab" },
      { from: "DEALFLOW", target: "scream" },
    ],
  },
  {
    id: "contracts",
    sourceDir: "workflows/contracts",
    summary: "Legal first-pass review — clause flags, markup suggestions, approval-gated routing",
    tokens: [
      { from: "Contracts", target: "pascal" },
      { from: "contracts", target: "kebab" },
      { from: "CONTRACTS", target: "scream" },
      { from: "Contract", target: "pascalSing", wordEndOnly: true },
      { from: "contract", target: "kebabSing", wordEndOnly: true },
      { from: "CONTRACT", target: "screamSing" },
    ],
  },
];

export function findBasePack(id: string): BasePack | undefined {
  return BASE_PACKS.find((base) => base.id === id);
}
