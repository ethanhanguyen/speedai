// The M2a restart-resume gate (inbox app, end-to-end): request approval → SIGKILL
// the worker while the run is parked on the approval → restart in a fresh process →
// the owner approves via the email channel → the run resumes and completes, with
// the decision fully audited. Real child processes, 5× with zero flakes — the same
// discipline the M1b kill test set.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readEvents } from "@speedai/audit";
import { migrateApproval } from "@speedai/approval";
import { createRuntimeTestDb, waitForTaskStatus, type RuntimeTestDb } from "@speedai/runtime/testing";
import { migrateMemory } from "@speedai/memory";

let db: RuntimeTestDb;
let mailDir: string;

const FIXTURE = join(import.meta.dirname, "..", "test", "approval-worker.ts");
const ITERATIONS = 5;
const TASK_TIMEOUT_MS = 60_000;
const MARKER_POLL_MS = 50;

interface OutboundMail {
  to: string;
  subject: string;
  body: string;
}

function spawnFixture(extraArgs: string[]): { child: ChildProcess; collected: Record<string, string> } {
  const child = spawn(process.execPath, ["--experimental-strip-types", FIXTURE, ...extraArgs], {
    env: {
      ...process.env,
      SPEEDAI_DATABASE_URL: db.appUrl,
      SPEEDAI_DBOS_SYSTEM_URL: db.dbosSystemUrl,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (child.stdout === null) {
    throw new Error("fixture must be spawned with piped stdout");
  }
  const collected: Record<string, string> = {};
  child.stdout.on("data", (chunk: Buffer) => {
    for (const line of chunk.toString().split("\n")) {
      if (!line.startsWith("{")) {
        continue;
      }
      const parsed = JSON.parse(line) as Record<string, string>;
      if (parsed.marker !== undefined) {
        collected[parsed.marker] = parsed.approvalId ?? parsed.taskId ?? "";
      }
    }
  });
  child.stderr.on("data", (chunk: Buffer) => {
    process.stderr.write(`[fixture] ${chunk.toString()}`);
  });
  return { child, collected };
}

async function waitForMarker(collected: Record<string, string>, marker: string, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = collected[marker];
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`fixture did not emit marker "${marker}" within ${String(timeoutMs)}ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, MARKER_POLL_MS));
  }
}

function stopChild(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    child.once("exit", () => resolve());
    child.kill("SIGKILL");
  });
}

beforeAll(async () => {
  db = await createRuntimeTestDb();
  // Deploy-time migrations run out-of-band (the worker process connects with the
  // restricted app role only) — same split as production.
  await migrateApproval(db.adminSql);
  await migrateMemory(db.adminSql);
  mailDir = await mkdtemp(join(tmpdir(), "inbox-approvals-"));
}, 120_000);

afterAll(async () => {
  await db?.stop();
  await rm(mailDir, { recursive: true, force: true });
}, 120_000);

describe("approval restart-resume (email channel decision)", () => {
  it(`parks on the approval, resumes after SIGKILL + fresh-process email approval, ${String(ITERATIONS)}× zero flakes`, async () => {
    for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
      const workspaceId = `ws-approval-restart-${String(iteration)}`;

      // Attempt 1: run until the approval request is delivered over email, then SIGKILL.
      const iterationMailDir = join(mailDir, `it-${String(iteration)}`);
      const first = spawnFixture([`--workspace=${workspaceId}`, `--mail-dir=${iterationMailDir}`, "--enqueue=1"]);
      const taskId = await waitForMarker(first.collected, "task-created", 30_000);
      const approvalId = await waitForMarker(first.collected, "approval-delivered", 30_000);
      expect(approvalId).toMatch(/^apr_[0-9a-f]{64}$/);

      // The owner really received the request email, quoting the approval id.
      const outboundAfterRequest = (await readFile(join(iterationMailDir, "outbound.jsonl"), "utf8"))
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as OutboundMail);
      const request = outboundAfterRequest.find((mail) => mail.subject.includes(approvalId));
      expect(request).toBeDefined();
      expect(request?.to).toBe("owner@acme.test");

      first.child.kill("SIGKILL");
      await stopChild(first.child);

      // Attempt 2: fresh process. The owner's reply is already in the mail; the
      // reply poller processes it and DBOS resumes the parked run.
      const second = spawnFixture([`--workspace=${workspaceId}`, `--mail-dir=${iterationMailDir}`, "--reply=approve"]);
      await waitForTaskStatus(db.appSql, taskId, "completed", TASK_TIMEOUT_MS);
      await stopChild(second.child);

      // Full audit reconstruction: request → decision (email attribution) → executed.
      const events = (await readEvents(db.appSql, { workspaceId, limit: 200 })).events;
      const requests = events.filter((e) => e.type === "approval.request");
      expect(requests.length).toBeGreaterThanOrEqual(1);
      expect(requests.every((e) => (e.payload as { approvalId: string }).approvalId === approvalId)).toBe(true);

      const decisions = events.filter((e) => e.type === "approval.decision");
      expect(decisions).toHaveLength(1);
      expect(decisions[0]?.payload).toMatchObject({ approvalId, decision: "approve", actor: "owner@acme.test", channel: "email", edits: null });

      const actions = events.filter((e) => e.type === "action.executed");
      expect(actions).toHaveLength(1);
      expect((actions[0]?.payload as { approvalId: string }).approvalId).toBe(approvalId);

      // The reply was actually sent exactly once (the consequential action ran once).
      const outboundAfterResume = (await readFile(join(iterationMailDir, "outbound.jsonl"), "utf8"))
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as OutboundMail);
      const sent = outboundAfterResume.filter((mail) => mail.subject.startsWith("Re: Please confirm receipt"));
      expect(sent).toHaveLength(1);

      const decisionRow = await db.appSql`SELECT decision, actor, channel FROM approval.decisions WHERE approval_id = ${approvalId}`;
      expect(decisionRow).toHaveLength(1);
      expect(String(decisionRow[0]?.channel)).toBe("email");
    }
  }, 900_000);
});
