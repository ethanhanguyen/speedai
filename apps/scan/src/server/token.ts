// Resume tokens: HMAC-signed "id.signature" strings. No auth system, no
// accounts — a bearer link the client keeps in localStorage and the URL.
// The signing key comes from settings.scan.secret (env-only); a deployment
// without one gets an ephemeral per-process key (dev posture — resume links
// then die with the process, which is honest, not silent).
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export class TokenSigner {
  private readonly key: Buffer;

  constructor(secret: string | undefined) {
    this.key = Buffer.from(secret ?? randomBytes(32).toString("hex"), "utf8");
    this.ephemeral = secret === undefined;
  }

  private readonly ephemeral: boolean;

  /** True when no deployment secret is configured — the API refuses submissions in this state. */
  get productionReady(): boolean {
    return !this.ephemeral;
  }

  sign(id: string): string {
    return `${id}.${this.mac(id)}`;
  }

  /** Returns the id when the signature matches, else null. */
  verify(token: string): string | null {
    const dot = token.lastIndexOf(".");
    if (dot <= 0) {
      return null;
    }
    const id = token.slice(0, dot);
    const given = Buffer.from(token.slice(dot + 1));
    const expected = Buffer.from(this.mac(id));
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      return null;
    }
    return id;
  }

  private mac(id: string): string {
    return createHmac("sha256", this.key).update(id).digest("hex");
  }
}
