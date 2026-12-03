// The M5b restart-safety gate: the M2a approval restart-resume test re-run
// THROUGH this pack, under pack-level load — several contracts in flight at
// once, each parked on its own approval. Request approvals → SIGKILL the worker
// while the runs are parked → restart in a fresh process → the owner approves
// every request via the email channel → every run resumes and completes, each
// decision fully audited. Real child processes, repeated with zero flakes.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asTypedEvents, readEvents } from "@speedai/audit";
import { migrateApproval } from "@speedai/approval";
import { createRuntimeTestDb, waitForTaskStatus, type RuntimeTestDb } from "@speedai/runtime/testing";

let db: RuntimeTestDb;
let mailDir: string;

const FIXTURE = join(import.meta.dirname, "..", "test", "contracts-worker.ts");
const ITERATIONS = 3;
const CONTRACTS_PER_RUN = 4;
const MARKER_TIMEOUT_MS = 30_000;
const TASK_TIMEOUT_MS = 60_000;
const MARKER_POLL_MS = 50;

interface OutboundMail {
  to: string;
  subject: string;
  body: string;
}

function spawnFixture(extraArgs: string[]): { child: ChildProcess; collected: { taskIds: string[]; approvals: { approvalId: string; taskId: string }[] } } {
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
  const collected: { taskIds: string[]; approvals: { approvalId: string; taskId: string }[] } = { taskIds: [], approvals: [] };
  child.stdout.on("data", (chunk: Buffer) => {
    for (const line of chunk.toString().split("\n")) {
      if (!line.startsWith("{")) {
        continue;
      }
      const parsed = JSON.parse(line) as { marker?: string; taskId?: string; approvalId?: string };
      if (parsed.marker === "task-created" && parsed.taskId !== undefined) {
        collected.taskIds.push(parsed.taskId);
      }
      if (parsed.marker === "approval-delivered" && parsed.approvalId !== undefined && parsed.taskId !== undefined) {
        collected.approvals.push({ approvalId: parsed.approvalId, taskId: parsed.taskId });
      }
    }
  });
  child.stderr.on("data", (chunk: Buffer) => {
    process.stderr.write(`[fixture] ${chunk.toString()}`);
  });
  return { child, collected };
}

async function waitFor(condition: () => boolean, description: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error(`fixture did not reach "${description}" within ${String(timeoutMs)}ms`);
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
  mailDir = await mkdtemp(join(tmpdir(), "contracts-approvals-"));
}, 120_000);

afterAll(async () => {
  await db?.stop();
  await rm(mailDir, { recursive: true, force: true });
}, 120_000);

describe("approval restart-resume through the contracts pack (pack-level load)", () => {
  it(`parks ${String(CONTRACTS_PER_RUN)} contracts on their approvals, resumes after SIGKILL + fresh-process email approvals — ${String(ITERATIONS)}× zero flakes`, async () => {
    for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
      const workspaceId = `ws-contracts-restart-${String(iteration)}`;

      // Attempt 1: enqueue the contracts, run until every approval request is
      // delivered over email, then SIGKILL mid-wait.
      const iterationMailDir = join(mailDir, `it-${String(iteration)}`);
      const first = spawnFixture([`--workspace=${workspaceId}`, `--mail-dir=${iterationMailDir}`, `--enqueue=${String(CONTRACTS_PER_RUN)}`]);
      await waitFor(() => first.collected.taskIds.length >= CONTRACTS_PER_RUN, `${String(CONTRACTS_PER_RUN)} tasks created`, MARKER_TIMEOUT_MS);
      await waitFor(() => first.collected.approvals.length >= CONTRACTS_PER_RUN, `${String(CONTRACTS_PER_RUN)} approvals delivered`, MARKER_TIMEOUT_MS);
      const taskIds = [...first.collected.taskIds];

      // The owner really received every request email, quoting the approval id.
      const outbound = (await readFile(join(iterationMailDir, "outbound.jsonl"), "utf8"))
        .split("\n")
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as OutboundMail);
      expect(outbound.length).toBeGreaterThanOrEqual(CONTRACTS_PER_RUN);
      for (const approval of first.collected.approvals) {
        expect(outbound.some((mail) => mail.subject.includes(approval.approvalId)), `request email for ${approval.approvalId}`).toBe(true);
      }

      await stopChild(first.child);

      // Attempt 2: a fresh process; the owner approves everything via email;
      // every parked run resumes and completes.
      const second = spawnFixture([`--workspace=${workspaceId}`, `--mail-dir=${iterationMailDir}`, "--reply=approve"]);
      for (const taskId of taskIds) {
        await waitForTaskStatus(db.appSql, taskId, "completed", TASK_TIMEOUT_MS);
      }
      await stopChild(second.child);

      // Every decision audited, every route executed with its approval record.
      for (const taskId of taskIds) {
        const events: import("@speedai/audit").AuditEventRecord[] = [];
        let afterSeq: number | undefined;
        for (;;) {
          const page = await readEvents(db.appSql, { workspaceId, taskId, limit: 500, afterSeq });
          events.push(...page.events);
          if (page.nextSeq === null) {
            break;
          }
          afterSeq = page.nextSeq;
        }
        const typed = asTypedEvents(events);
        const decisions = typed.filter((event) => event.type === "approval.decision");
        expect(decisions.length).toBeGreaterThanOrEqual(1);
        expect(decisions.every((event) => event.payload.decision !== "reject")).toBe(true);
        expect(decisions.every((event) => event.payload.actor.length > 0)).toBe(true);
        expect(typed.some((event) => event.type === "action.executed" && event.payload.action === "route-contract")).toBe(true);
      }
    }
  }, 300_000);
});
