# Ship a customized pack in under a day

This tutorial is written from a real, timed run of `create-speedai` — every
command and output below was executed in a fresh clone of this repo. The
recorded time for steps 1–5 (clone → green harness run) is at the bottom.

You need: Node 22 (`node -v`), pnpm 10 (`corepack enable`), git. No API keys —
the harness runs on priced mock models at zero cost.

## 1. Get the workspace

```sh
git clone https://github.com/ethanhanguyen/speedai.git
cd speedai
pnpm install
```

## 2. Scaffold your pack

Interactive (a normal terminal):

```sh
pnpm exec create-speedai
```

The CLI asks three things: the base pack (`dealflow` or `contracts`), a
kebab-case pack name, and a display name for the console. Scripted (same flow,
no prompts):

```sh
pnpm exec create-speedai --base dealflow --name grants --display "Grants Triage" --color "#2563eb"
```

What the scaffold does, in order:

1. copies the base pack's sources into `workflows/<name>/`, renaming the pack
   word everywhere — package name, the config slice key (camelCase `<Name>` in
   the loader's `settings.workflow["<Name>"]` and in override objects — the
   two spellings are kept identical), identifiers (`load<Name>Config`),
   workflow names (`<name>-triage`), grader names, log tags, file names;
2. adds a `harness:<name>` script to the root `package.json`;
3. writes `workflows/<name>/speedai.overrides.example.json` with your branding;
4. commits the scaffold as one conventional commit (`git init` first if the
   directory is not a repository yet).

## 3. Link and run the harness

```sh
pnpm install
pnpm harness:<name>
```

Green means: every scenario passed the goal/process/protection graders and the
cost per scenario is within the configured threshold. Zero API cost — the
harness binds priced mock models.

## 4. Customize it (this is the "under a day" part)

The pack's customization surface is its typed config slice — never the code:
`workflows/<name>/src/config.ts`. Defaults there are the package layer of the
precedence chain (package defaults → env secrets → workspace override →
workflow override). Change the slice that matches your client:

- dealflow base: the thesis (sectors, stages, check sizes), scoring weights,
  decision bands, traction/intro markers, required deck fields;
- contracts base: the clause library (rules, severities, markup suggestions),
  routing decisions.

After editing, re-run `pnpm harness:<name>` — the seeded scenarios' ground
truth is computed against the pack-default config, so a changed default needs
the scenario seed and graders re-checked too (see the pack's `scenarios.ts`
and `graders.ts`; the pack README explains each).

## 5. Brand the console

```sh
export SPEEDAI_WORKSPACE_OVERRIDES="$(cat workflows/<name>/speedai.overrides.example.json)"
pnpm dev:console
```

The console picks up `console.theme.appName` / `console.theme.primaryColor`
from the workspace override layer — no console code changes.

## Recorded clean-environment run

Timed on 2026-12-02 (macOS, local pnpm store — a cold store adds download
time): fresh `git clone` → `pnpm install` → `pnpm exec create-speedai --base
dealflow --name grants --display "Grants Triage"` → `pnpm install` →
`pnpm harness:grants`.

```
harness: grants-triage — 80 scenarios
  accuracy:            100.0%
  total cost:          $0.001624
  cost per scenario:   $0.000020
harness: gate PASSED (accuracy and cost within the configured thresholds)
```

**Total: 368 seconds (~6 minutes) to a green customized pack.** The same run
was repeated for the contracts base (`vendor-papers`, 60 scenarios, gate
PASSED) with the generated pack's full unit-test suite (67 tests) green, and
the repo-wide checks (lint, knip, wiring, surface, config, silence, typecheck)
green with both generated packs in the workspace — the scaffold is born-green.
