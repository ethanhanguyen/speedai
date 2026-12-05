"use client";

// The wizard: intro → triage → honest verdict → workflow deep-dive → submit.
// Everything structural is saved to the server behind a signed resume token the
// moment a step completes — a closed tab never loses work. Screen one states
// the two promises up front: zero client content, and the real time cost.
// Correction sessions (?from=…) open prefilled from a prior scan.
import { TriageInputSchema, WorkflowDiagnosisSchema, TRIAGE_QUESTIONS, DIAGNOSIS_QUESTIONS, DIAGNOSIS_WORKFLOW_LIMIT, triageVerdict, type TriageInput, type WorkflowDiagnosis } from "@speedai/scan-rubric";
import { useCallback, useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { captureClientEvent } from "../app/providers";
import { QuestionField, toPayload } from "./QuestionField";

type Values = Record<string, string | number>;
type Step = "intro" | "stage1" | "verdict" | "stage2" | "submit" | "submitted";

const TOKEN_KEY = "speedai-scan-token";

interface ResumeState {
  readonly stage1: TriageInput | null;
  readonly stage2: WorkflowDiagnosis[];
  readonly status: string;
}

export function Wizard(): React.ReactElement {
  const [step, setStep] = useState<Step>("intro");
  const [token, setToken] = useState<string | null>(null);
  const [stage1, setStage1] = useState<TriageInput | null>(null);
  const [verdict, setVerdict] = useState<ReturnType<typeof triageVerdict> | null>(null);
  const [workflows, setWorkflows] = useState<WorkflowDiagnosis[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [resuming, setResuming] = useState(true);
  const [resumeFailed, setResumeFailed] = useState(false);
  const [correction, setCorrection] = useState(false);

  // Resume (URL token wins over localStorage) or correction (?from= mints a
  // fresh prefilled draft). A failed resume is stated to the user, never a
  // silent reset.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const from = params.get("from");
    const t = params.get("t") ?? window.localStorage.getItem(TOKEN_KEY);
    if (from === null && t === null) {
      setResuming(false);
      return;
    }
    const init =
      from !== null
        ? fetch("/api/scan", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ from }),
          })
            .then(async (res) => {
              if (!res.ok) {
                throw new Error(((await res.json()) as { error: string }).error);
              }
              const { token: fresh } = (await res.json()) as { token: string };
              setToken(fresh);
              window.localStorage.setItem(TOKEN_KEY, fresh);
              setCorrection(true);
              // Drop the prior session's token from the URL — it is a live credential.
              window.history.replaceState(null, "", window.location.pathname);
              return fetch(`/api/scan?token=${encodeURIComponent(fresh)}`);
            })
        : fetch(`/api/scan?token=${encodeURIComponent(t ?? "")}`);
    init
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(String(res.status));
        }
        const data = (await res.json()) as { state: ResumeState };
        applyState(data.state, setStage1, setVerdict, setWorkflows, setStep);
      })
      .catch(() => {
        window.localStorage.removeItem(TOKEN_KEY);
        setResumeFailed(true);
      })
      .finally(() => {
        setResuming(false);
      });
  }, []);

  const start = useCallback((): void => {
    captureClientEvent("scan_started");
    setStep("stage1");
  }, []);

  const finishStage1 = useCallback(
    async (input: TriageInput): Promise<void> => {
      setError(null);
      const v = triageVerdict(input);
      setStage1(input);
      setVerdict(v);
      try {
        const res = await fetch("/api/scan", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(token !== null ? { token, stage1: input } : { stage1: input }),
        });
        if (!res.ok) {
          throw new Error(((await res.json()) as { error: string }).error);
        }
        const { token: newToken } = (await res.json()) as { token: string };
        setToken(newToken);
        window.localStorage.setItem(TOKEN_KEY, newToken);
        captureClientEvent("stage1_complete", { verdict: v.verdict });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
      setStep("verdict");
    },
    [token],
  );

  if (resuming) {
    return <p className="text-sm text-stone-500">Checking for a saved session…</p>;
  }

  return (
    <div>
      {resumeFailed && step === "intro" && (
        <p className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Couldn&apos;t resume the saved session — it may be from an older version or incomplete. Starting fresh; the server never stored anything to lose.
        </p>
      )}
      {step === "intro" && <Intro onStart={start} />}
      {step === "stage1" && <Stage1Form initial={stage1} onDone={finishStage1} />}
      {step === "verdict" && verdict !== null && stage1 !== null && (
        <VerdictScreen
          verdict={verdict}
          correction={correction}
          onContinue={() => {
            setStep("stage2");
          }}
          onReset={() => {
            window.localStorage.removeItem(TOKEN_KEY);
            setToken(null);
            setStage1(null);
            setVerdict(null);
            setWorkflows([]);
            setCorrection(false);
            setStep("intro");
          }}
        />
      )}
      {step === "stage2" && stage1 !== null && (
        <Stage2
          workflows={workflows}
          token={token}
          correction={correction}
          onSaved={(saved) => {
            setWorkflows(saved);
          }}
          onToken={(newToken) => {
            setToken(newToken);
            window.localStorage.setItem(TOKEN_KEY, newToken);
          }}
          onBack={() => {
            setStep("verdict");
          }}
          onEditTriage={() => {
            setStep("stage1");
          }}
        />
      )}
      {step === "submitted" && (
        <div className="rounded-xl border border-stone-300 bg-white p-5">
          <p className="font-medium">Already submitted — a human is reading it.</p>
          <p className="mt-1 text-sm text-stone-600">
            The document arrives by email after the human review pass. One email, no sequences. To scan another workflow, start fresh.
          </p>
          <button
            type="button"
            onClick={() => {
              window.localStorage.removeItem(TOKEN_KEY);
              setToken(null);
              setStage1(null);
              setVerdict(null);
              setWorkflows([]);
              setCorrection(false);
              setStep("intro");
            }}
            className="mt-3 rounded-lg border border-stone-300 px-5 py-2.5 text-sm font-medium hover:border-stone-500"
          >
            Start a new scan
          </button>
        </div>
      )}
      {error !== null && <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
    </div>
  );
}

/** Shared by resume and correction — one place decides which screen a saved state opens on. */
function applyState(
  state: ResumeState,
  setStage1: (stage1: TriageInput) => void,
  setVerdict: (verdict: ReturnType<typeof triageVerdict>) => void,
  setWorkflows: (workflows: WorkflowDiagnosis[]) => void,
  setStep: (step: Step) => void,
): void {
  if (state.stage1 === null) {
    return;
  }
  setStage1(state.stage1);
  setVerdict(triageVerdict(state.stage1));
  setWorkflows(state.stage2 ?? []);
  setStep(state.status !== "draft" ? "submitted" : state.stage2.length > 0 ? "stage2" : "verdict");
}

function Intro({ onStart }: { onStart: () => void }): React.ReactElement {
  return (
    <div>
      <p className="font-mono text-xs uppercase tracking-widest text-stone-400">ground truth review</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight">Measure one workflow before anyone promises you anything.</h1>
      <ul className="mt-6 space-y-3 text-stone-700">
        <li>· <strong>Zero client content, and nothing is stored.</strong> No uploads, no documents, no names — structure only, and this tool keeps no copies of anything you enter.</li>
        <li>· <strong>~35 minutes total.</strong> That is the honest cost; stage 1 alone takes about five.</li>
        <li>· What you get: an Hours &amp; Risk Map, a Defensibility Score with its derivation shown, a what-stays-human register, and a go/no-go frame — after a human reads it.</li>
        <li>· Deterministic — a published rubric scores your answers, not an AI&apos;s opinion.</li>
      </ul>
      <button
        type="button"
        onClick={onStart}
        className="mt-8 rounded-lg bg-amber-700 px-6 py-3 text-sm font-medium text-white hover:bg-amber-800"
      >
        Start the scan
      </button>
      <p className="mt-3 text-xs text-stone-500">Progress saves as you go — a link in this browser resumes it.</p>
    </div>
  );
}

function Stage1Form({ initial, onDone }: { initial: TriageInput | null; onDone: (input: TriageInput) => Promise<void> }): React.ReactElement {
  const { register, handleSubmit, formState } = useForm<Values>({ defaultValues: initial !== null ? objectify(initial) : {} });
  const [parseError, setParseError] = useState<string | null>(null);

  return (
    <form
      onSubmit={handleSubmit((values) => {
        const parsed = TriageInputSchema.safeParse(toPayload(values));
        if (!parsed.success) {
          setParseError(parsed.error.issues[0]?.message ?? "check the answers");
          return;
        }
        void onDone(parsed.data);
      })}
      className="space-y-5"
    >
      <h2 className="text-2xl font-bold tracking-tight">Stage 1 — triage</h2>
      <p className="text-sm text-stone-500">Six questions, about five minutes. The verdict is instant and honest — including &ldquo;not yet.&rdquo;</p>
      {TRIAGE_QUESTIONS.map((question, i) => (
        <QuestionField key={question.id} question={question} register={register} errors={formState.errors} index={i} />
      ))}
      {parseError !== null && <p className="text-sm text-red-700">{parseError}</p>}
      <button type="submit" disabled={formState.isSubmitting} className="rounded-lg bg-amber-700 px-6 py-3 text-sm font-medium text-white hover:bg-amber-800 disabled:opacity-50">
        See the verdict
      </button>
    </form>
  );
}

function VerdictScreen({
  verdict,
  correction,
  onContinue,
  onReset,
}: {
  verdict: ReturnType<typeof triageVerdict>;
  correction: boolean;
  onContinue: () => void;
  onReset: () => void;
}): React.ReactElement {
  const tone = verdict.verdict === "fit" ? "border-emerald-300 bg-emerald-50" : verdict.verdict === "partial" ? "border-amber-300 bg-amber-50" : "border-stone-300 bg-stone-100";
  return (
    <div>
      <h2 className="text-2xl font-bold tracking-tight">Stage 1 verdict — {verdict.verdict}</h2>
      {correction && <p className="mt-2 text-sm text-amber-700">Correction session — the triage answers are prefilled from the earlier scan.</p>}
      <div className={`mt-4 rounded-xl border p-5 ${tone}`}>
        <p className="font-mono text-xs uppercase tracking-widest text-stone-500">fit score {verdict.fitScore}/100</p>
        <ul className="mt-2 space-y-1 text-sm text-stone-700">
          {verdict.reasons.map((reason) => (
            <li key={reason}>· {reason}</li>
          ))}
        </ul>
      </div>
      {verdict.verdict === "not-yet" && (
        <p className="mt-4 text-sm text-stone-600">
          That is a real answer, not a dead end: the workflow is worth measuring, but the preconditions for <em>responsible</em> automation are not in
          place. The deep-dive will show exactly what is missing — and you may continue if you want the full document anyway.
        </p>
      )}
      <div className="mt-6 flex gap-3">
        <button type="button" onClick={onContinue} className="rounded-lg bg-amber-700 px-6 py-3 text-sm font-medium text-white hover:bg-amber-800">
          {verdict.verdict === "not-yet" ? "Continue anyway — map it properly" : "Continue — ~25 more minutes"}
        </button>
        <button type="button" onClick={onReset} className="rounded-lg border border-stone-300 px-6 py-3 text-sm font-medium hover:border-stone-500">
          Stop here
        </button>
      </div>
    </div>
  );
}

function Stage2({
  workflows,
  token,
  correction,
  onSaved,
  onToken,
  onBack,
  onEditTriage,
}: {
  workflows: WorkflowDiagnosis[];
  token: string | null;
  correction: boolean;
  onSaved: (saved: WorkflowDiagnosis[]) => void;
  /** Every save re-signs the whole state — the client must track the newest token. */
  onToken: (token: string) => void;
  onBack: () => void;
  onEditTriage: () => void;
}): React.ReactElement {
  const [editing, setEditing] = useState<number>(Math.min(workflows.length, DIAGNOSIS_WORKFLOW_LIMIT - 1));
  const [error, setError] = useState<string | null>(null);

  const persist = useCallback(
    async (next: WorkflowDiagnosis[]): Promise<void> => {
      onSaved(next);
      if (token === null) {
        return;
      }
      const res = await fetch("/api/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, stage2: next }),
      });
      if (!res.ok) {
        setError(((await res.json()) as { error: string }).error);
        return;
      }
      const { token: newToken } = (await res.json()) as { token: string };
      onToken(newToken);
    },
    [token, onSaved, onToken],
  );

  return (
    <div>
      <h2 className="text-2xl font-bold tracking-tight">Stage 2 — the workflow deep-dive</h2>
      {correction && (
        <p className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Correction session — the earlier answers are prefilled. Edit what&apos;s wrong, then submit again: a new review email replaces the old one
          (delete the old email once the new arrives — its deliver link stays live until then).
        </p>
      )}
      <p className="mt-1 text-sm text-stone-500">
        Still zero client content: counts, minutes, and where things live. About ten minutes per workflow, up to {DIAGNOSIS_WORKFLOW_LIMIT}.
      </p>
      <button type="button" onClick={onEditTriage} className="mt-2 text-sm text-stone-500 underline underline-offset-4">
        edit the stage-1 triage answers
      </button>
      {workflows.map((wf, i) => (
        <div key={`${wf.name}-${String(i)}`} className="mt-4 rounded-xl border border-stone-200 bg-white p-4">
          <p className="font-medium">{wf.name}</p>
          <p className="text-sm text-stone-500">
            {wf.volumePerWeek} cases/week · {wf.minutesPerCase} min/case · {wf.errorCost} error cost
          </p>
          <button
            type="button"
            className="mt-2 text-sm text-amber-700 underline underline-offset-4"
            onClick={() => {
              setEditing(i);
            }}
          >
            Edit answers
          </button>
        </div>
      ))}
      {editing !== -1 && (
        <WorkflowForm
          key={editing}
          initial={workflows[editing] ?? null}
          index={editing}
          onDone={(wf) => {
            const next = [...workflows];
            next[editing] = wf;
            void persist(next.filter(Boolean));
            setEditing(-1);
            captureClientEvent("stage2_complete", { index: editing });
          }}
          onCancel={() => {
            setEditing(-1);
          }}
        />
      )}
      {editing === -1 && (
        <div className="mt-6 flex flex-wrap gap-3">
          {workflows.length < DIAGNOSIS_WORKFLOW_LIMIT && (
            <button
              type="button"
              onClick={() => {
                setEditing(workflows.length);
              }}
              className="rounded-lg border border-stone-300 px-5 py-2.5 text-sm font-medium hover:border-stone-500"
            >
              + Add another workflow
            </button>
          )}
          {workflows.length > 0 && <SubmitPanel token={token} onError={setError} />}
          <button type="button" onClick={onBack} className="text-sm text-stone-500 underline underline-offset-4">
            back to the verdict
          </button>
        </div>
      )}
      {error !== null && <p className="mt-4 text-sm text-red-700">{error}</p>}
    </div>
  );
}

function WorkflowForm({
  initial,
  index,
  onDone,
  onCancel,
}: {
  initial: WorkflowDiagnosis | null;
  index: number;
  onDone: (wf: WorkflowDiagnosis) => void;
  onCancel: () => void;
}): React.ReactElement {
  const { register, handleSubmit, formState } = useForm<Values>({ defaultValues: initial !== null ? objectify(initial) : {} });
  const [parseError, setParseError] = useState<string | null>(null);

  return (
    <form
      onSubmit={handleSubmit((values) => {
        const parsed = WorkflowDiagnosisSchema.safeParse({ ...toPayload(values), name: initial?.name ?? `workflow ${index + 1}` });
        if (!parsed.success) {
          setParseError(parsed.error.issues[0]?.message ?? "check the answers");
          return;
        }
        onDone(parsed.data);
      })}
      className="mt-4 space-y-5 rounded-xl border border-stone-300 bg-white p-5"
    >
      <p className="font-mono text-xs uppercase tracking-widest text-stone-400">workflow {index + 1}</p>
      {DIAGNOSIS_QUESTIONS.map((question, i) => (
        <QuestionField key={question.id} question={question} register={register} errors={formState.errors} index={i} />
      ))}
      {parseError !== null && <p className="text-sm text-red-700">{parseError}</p>}
      <div className="flex gap-3">
        <button type="submit" disabled={formState.isSubmitting} className="rounded-lg bg-amber-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-amber-800 disabled:opacity-50">
          Save this workflow
        </button>
        <button type="button" onClick={onCancel} className="text-sm text-stone-500 underline underline-offset-4">
          cancel
        </button>
      </div>
    </form>
  );
}

function SubmitPanel({
  token,
  onError,
}: {
  token: string | null;
  onError: (message: string | null) => void;
}): React.ReactElement {
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<{ emailed: { owner: boolean; client: boolean }; reportUrl: string } | null>(null);
  const websiteRef = useRef<HTMLInputElement>(null);

  const submit = async (): Promise<void> => {
    onError(null);
    if (token === null) {
      onError("no saved session — answer stage 1 first");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/scan/submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        // The server scores the token's saved state — the answers are not sent here.
        body: JSON.stringify({ token, email, consent, website: websiteRef.current?.value ?? "" }),
      });
      if (!res.ok) {
        throw new Error(((await res.json()) as { error: string }).error);
      }
      const data = (await res.json()) as { status: string; emailed: { owner: boolean; client: boolean }; reportUrl: string };
      setConfirmation({ emailed: data.emailed, reportUrl: data.reportUrl ?? "" });
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  if (confirmation !== null) {
    return (
      <div className="w-full rounded-xl border border-stone-300 bg-white p-5">
        <p className="font-medium">Received — a human is reading it.</p>
        <p className="mt-1 text-sm text-stone-600">
          {confirmation.emailed.client
            ? `A receipt is on its way to ${email}. The document itself arrives only after the human review pass — one email, no sequences.`
            : "Email delivery is not configured in this environment (stated, not silent). Your receipt link below shows the under-review state — the reviewed document itself arrives only through the review email the owner receives."}
        </p>
        {confirmation.reportUrl !== "" && (
          <a href={confirmation.reportUrl} className="mt-3 inline-block text-sm text-amber-700 underline underline-offset-4">
            Your receipt link
          </a>
        )}
        <p className="mt-3 text-xs text-stone-400">This link is a record of what you answered — it cannot be edited after submission; the reviewed document arrives by email only.</p>
      </div>
    );
  }

  return (
    <div className="w-full rounded-xl border border-stone-300 bg-white p-5">
      <p className="font-medium">Submit for the human review pass</p>
      <p className="mt-1 text-sm text-stone-500">
        A human reads the generated document before anything is sent to you — that pass is the point of the tool. One email, no sequences.
      </p>
      <input
        type="email"
        required
        value={email}
        placeholder="you@firm.com — where the review notice goes"
        onChange={(e) => {
          setEmail(e.target.value);
        }}
        className="mt-3 w-full max-w-sm rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-amber-700 focus:outline-none"
      />
      <label className="mt-3 flex items-start gap-3 text-sm text-stone-700">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 accent-amber-700" />
        Consent: anonymized numbers from my scan may accumulate into the measured-results evidence base, and my scan&apos;s anonymous scores (never
        names, never content) may feed the published rubric&apos;s calibration.
      </label>
      {/* Honeypot: hidden from humans, irresistible to bots — a filled field means a bot, and the server answers with a fake success and nothing else. */}
      <input ref={websiteRef} type="text" name="website" tabIndex={-1} autoComplete="off" hidden aria-hidden="true" />
      <button type="button" disabled={busy || !consent} onClick={() => void submit()} className="mt-4 rounded-lg bg-amber-700 px-6 py-3 text-sm font-medium text-white hover:bg-amber-800 disabled:opacity-50">
        {busy ? "Submitting…" : "Submit for review"}
      </button>
    </div>
  );
}

/** Schema objects → flat string record for RHF defaults (numbers stringified). */
function objectify(source: Record<string, unknown>): Values {
  const out: Values = {};
  for (const [key, value] of Object.entries(source)) {
    if (typeof value === "string" || typeof value === "number") {
      out[key] = value;
    }
  }
  return out;
}