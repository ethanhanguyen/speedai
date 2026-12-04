// The stateless scan's only credential surface: signed payload tokens. The
// token IS the data — a compact JSON envelope (the answers, the status) sealed
// with HMAC-SHA256 under settings.scan.secret. The server holds nothing; a
// resume/report link survives process and worker restarts because the key does.
// Same no-auth posture as before: possession of a signed token is the authority.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { TriageInput, WorkflowDiagnosis } from "@speedai/scan-rubric";

export interface ScanState {
  /** Envelope version — decode rejects anything this build cannot read. */
  readonly v: 1;
  readonly stage1?: TriageInput | undefined;
  readonly stage2?: WorkflowDiagnosis[] | undefined;
  /** draft → submitted (client answered) → reviewed (the human pass happened). */
  readonly status: "draft" | "submitted" | "reviewed";
  /** The client's delivery address — present once submitted. */
  readonly email?: string | undefined;
  /** Phase-E consent, captured at submit. */
  readonly consent?: boolean | undefined;
  /** Submission timestamp (ISO) — provenance for the review email. */
  readonly submittedAt?: string | undefined;
}

export class TokenCodec {
  private readonly key: Buffer;

  constructor(secret: string) {
    this.key = Buffer.from(secret, "utf8");
  }

  encode(state: ScanState): string {
    const payload = Buffer.from(JSON.stringify(state), "utf8").toString("base64url");
    return `${payload}.${this.mac(payload)}`;
  }

  /** Returns the state when the signature matches and the version is known, else null. */
  decode(token: string): ScanState | null {
    const dot = token.lastIndexOf(".");
    if (dot <= 0) {
      return null;
    }
    const payload = token.slice(0, dot);
    const given = Buffer.from(token.slice(dot + 1));
    const expected = Buffer.from(this.mac(payload));
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return null;
    }
    try {
      const state = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as ScanState;
      if (state.v !== 1 || typeof state.status !== "string") {
        return null;
      }
      return state;
    } catch {
      return null;
    }
  }

  private mac(payload: string): string {
    return createHmac("sha256", this.key).update(payload).digest("hex");
  }
}
