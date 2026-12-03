// The inbox app's config slice (invariant 3: every threshold lives in typed
// config). Sourced from settings.workflow["inbox"] — package defaults here,
// workspace and workflow override layers win per the documented precedence chain.
import { z } from "zod";

export const TRIAGE_LABELS = ["action-needed", "fyi", "noise", "urgent"] as const;
export const TriageLabelSchema = z.enum(TRIAGE_LABELS);
export type TriageLabel = (typeof TRIAGE_LABELS)[number];

export const InboxConfigSchema = z.object({
  /** Workspace this deployment triages for (single-tenant v0 app). */
  workspaceId: z.string().min(1).default("inbox"),
  /** Folder the emailInbound trigger watches. */
  folder: z.string().min(1).default("INBOX"),
  /** When true, inconclusive emails go to the LLM classifier; rules always run first. */
  llmClassification: z.boolean().default(false),
  /** Case-insensitive substrings that mark an email urgent (first match wins). */
  urgentKeywords: z.array(z.string().min(1)).min(1).default(["urgent", "asap", "immediately", "critical", "outage"]),
  /** Case-insensitive substrings that mark an email action-needed. */
  actionPhrases: z.array(z.string().min(1)).min(1).default(["can you", "could you", "please", "let me know", "action required", "confirm", "review", "deadline", "rsvp"]),
  /** Case-insensitive substrings that mark an email FYI. */
  fyiMarkers: z.array(z.string().min(1)).min(1).default(["fyi", "for your information", "heads up"]),
  /** Case-insensitive substrings (sender or subject) that mark an email noise. */
  noisePatterns: z.array(z.string().min(1)).min(1).default(["noreply", "no-reply", "newsletter", "unsubscribe", "promo", "marketing"]),
  /**
   * Case-insensitive body substrings that mark an action-needed email as asking
   * for information we do not have — the run must ask the owner (askHuman),
   * never invent. Deliberately narrow so the seeded inbox stays direct-reply.
   */
  missingInfoMarkers: z
    .array(z.string().min(1))
    .min(1)
    .default(["send me", "please send", "can you share", "could you provide"]),
  /** Label used when the rules are inconclusive and the LLM is disabled. */
  fallbackLabel: TriageLabelSchema.default("fyi"),
  /** Directory run-history JSON files are written to. */
  runHistoryDir: z.string().min(1).default("runs"),
  /** Live-sampling spec stored on the definition; packages/quality consumes it (M3). */
  sampling: z
    .object({
      rate: z.number().min(0).max(1).default(0),
      min: z.number().int().min(0).default(0),
      window: z.string().min(1).default("24h"),
    })
    .default({ rate: 0, min: 0, window: "24h" }),
  /** Path of the seeded scenario cases the harness will run (M3). */
  scenariosDir: z.string().min(1).default("./scenarios"),
  /** Body of the deterministic reply draft the send-reply tool sends for approval. */
  replyTemplate: z
    .string()
    .min(1)
    .default("Thanks for your email — this has been received and is being handled. You will hear back shortly."),
  /** Daily digest schedule and window (delivery lands in M2a). */
  digest: z
    .object({
      /** Hour of day (UTC) the digest run fires. */
      hourUtc: z.number().int().min(0).max(23).default(14),
      /** How far back each digest looks. */
      lookbackHours: z.number().int().min(1).default(24),
    })
    .default({ hourUtc: 14, lookbackHours: 24 }),
  /** Thread-memory recall (M4): prior decisions on the same sender thread. */
  memory: z
    .object({
      priorDecisions: z.boolean().default(true),
      priorDecisionsLimit: z.number().int().min(1).default(5),
    })
    .default({ priorDecisions: true, priorDecisionsLimit: 5 }),
});
export type InboxConfig = z.infer<typeof InboxConfigSchema>;

/**
 * Validate the loaded settings slice for this app. Fails at startup with the
 * offending paths — never silently runs on a bad or missing slice.
 */
export function loadInboxConfig(settings: { workflow: Record<string, Record<string, unknown>> }): InboxConfig {
  const slice = settings.workflow["inbox"] ?? {};
  const parsed = InboxConfigSchema.safeParse(slice);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `workflow.inbox.${issue.path.join(".")}: ${issue.message}`).join("; ");
    throw new Error(`Invalid inbox workflow config — ${details}`);
  }
  return parsed.data;
}
