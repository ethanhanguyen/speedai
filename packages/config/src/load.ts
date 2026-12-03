// loadSettings — the only sanctioned way to obtain settings.
// Precedence: package defaults → env (secrets/DSNs only) → workspace → workflow.
// Validation happens at load; errors name the offending path and the layer it came from.
import { OverridesSchema, OPTIONAL_SECRET_ENV, SECRET_ENV, SettingsSchema, WORKSPACE_OVERRIDES_ENV, type ConfigChange, type LoadedSettings, type SettingsOverrides } from "./schema.ts";

export interface LoadScope {
  /**
   * Environment mapping for secrets/DSNs. Defaults to process.env — this file is the
   * single place in the SDK allowed to read it (invariant 3, lint-enforced).
   */
  env?: Record<string, string | undefined>;
  /** Workspace-level overrides; beat package defaults, lose to workflow overrides. */
  workspace?: SettingsOverrides;
  /** Workflow-level overrides; highest precedence. */
  workflow?: SettingsOverrides;
}

type Layer = "workspace" | "workflow";

/** Raw (pre-schema) scan so the secret error is actionable, not a generic key rejection. */
function rejectSecretsInOverrides(overrides: unknown, layer: Layer): void {
  if (typeof overrides !== "object" || overrides === null) {
    return;
  }
  if ("db" in overrides) {
    throw new Error(
      `settings.db: secrets and DSNs may only come from env (${Object.values(SECRET_ENV).join(", ")}); found in ${layer} override — remove it from the override.`,
    );
  }
  const approval = (overrides as Record<string, unknown>)["approval"];
  if (typeof approval === "object" && approval !== null && "humanlayerApiKey" in approval) {
    throw new Error(
      `settings.approval.humanlayerApiKey: secrets may only come from env (${OPTIONAL_SECRET_ENV["approval.humanlayerApiKey"]}); found in ${layer} override — remove it from the override.`,
    );
  }
}

function parseOverrides(overrides: SettingsOverrides, layer: Layer): SettingsOverrides {
  const result = OverridesSchema.safeParse(overrides);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `settings.${issue.path.join(".")}: ${issue.message} (source: ${layer} override)`)
      .join("; ");
    throw new Error(`Invalid settings overrides — ${details}`);
  }
  return result.data;
}

function loadSecrets(env: Record<string, string | undefined>): Record<string, string> {
  const secrets: Record<string, string> = {};
  for (const [path, varName] of Object.entries(SECRET_ENV)) {
    const value = env[varName];
    if (typeof value !== "string" || value.length === 0) {
      throw new Error(`settings.${path}: required secret is missing — set ${varName} in the environment. Secrets never live in config files (invariant 3).`);
    }
    secrets[path] = value;
  }
  // Optional secrets: only present deployments carry them; a missing one is not an
  // error unless the feature that needs it is enabled (validated by the schema).
  for (const [path, varName] of Object.entries(OPTIONAL_SECRET_ENV)) {
    const value = env[varName];
    if (typeof value === "string" && value.length > 0) {
      secrets[path] = value;
    }
  }
  return secrets;
}

function recordChanges(patch: Record<string, unknown> | undefined, layer: Layer, changes: ConfigChange[], section: string): void {
  if (!patch) {
    return;
  }
  for (const key of Object.keys(patch)) {
    if (patch[key] !== undefined) {
      changes.push({ path: `${section}.${key}`, layer });
    }
  }
}

/**
 * The runtime section is two levels deep (section.group.key), so an override may
 * carry a single knob (e.g. runtime.retry.maxAttempts) without re-declaring the
 * group. Merge per group (workflow wins over workspace) and record which layer
 * supplied each explicitly-set knob.
 */
function mergeRuntime(
  workspace: SettingsOverrides["runtime"] | undefined,
  workflow: SettingsOverrides["runtime"] | undefined,
  changes: ConfigChange[],
): { [group: string]: Record<string, unknown> } {
  const merged: { [group: string]: Record<string, unknown> } = {};
  for (const layerPatch of [workspace, workflow] as const) {
    if (!layerPatch) {
      continue;
    }
    for (const [group, groupPatch] of Object.entries(layerPatch)) {
      if (!groupPatch) {
        continue;
      }
      merged[group] = { ...merged[group], ...groupPatch };
      for (const [key, value] of Object.entries(groupPatch)) {
        if (value !== undefined) {
          changes.push({ path: `runtime.${group}.${key}`, layer: layerPatch === workspace ? "workspace" : "workflow" });
        }
      }
    }
  }
  return merged;
}

/**
 * Per-workflow config slices: one record per workflow name, merged shallow per
 * name (workflow wins over workspace) so a workflow's whole slice comes from its
 * own zod schema — this package stays vertical-free. Each explicitly-set key is
 * recorded as workflow.<name>.<key> for config.changed observability.
 */
function mergeWorkflow(
  workspace: SettingsOverrides["workflow"] | undefined,
  workflow: SettingsOverrides["workflow"] | undefined,
  changes: ConfigChange[],
): Record<string, Record<string, unknown>> {
  const merged: Record<string, Record<string, unknown>> = {};
  for (const layerPatch of [workspace, workflow] as const) {
    if (!layerPatch) {
      continue;
    }
    const layer = layerPatch === workspace ? "workspace" : "workflow";
    for (const [name, slice] of Object.entries(layerPatch)) {
      if (!slice) {
        continue;
      }
      merged[name] = { ...merged[name], ...slice };
      for (const [key, value] of Object.entries(slice)) {
        if (value !== undefined) {
          changes.push({ path: `workflow.${name}.${key}`, layer });
        }
      }
    }
  }
  return merged;
}

/**
 * The approval section (M2a) is two levels deep in the same style as runtime:
 * top-level knobs plus the optional email/humanlayer sub-objects, each merged
 * shallowly (workflow wins over workspace) with every explicitly-set key recorded.
 */
function mergeApproval(
  workspace: SettingsOverrides["approval"] | undefined,
  workflow: SettingsOverrides["approval"] | undefined,
  changes: ConfigChange[],
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const layerPatch of [workspace, workflow] as const) {
    if (!layerPatch) {
      continue;
    }
    const layer = layerPatch === workspace ? "workspace" : "workflow";
    for (const [key, value] of Object.entries(layerPatch)) {
      if (value === undefined) {
        continue;
      }
      if (key === "email" || key === "humanlayer") {
        merged[key] = { ...(merged[key] as Record<string, unknown> | undefined), ...(value as Record<string, unknown>) };
        for (const [subKey, subValue] of Object.entries(value as Record<string, unknown>)) {
          if (subValue !== undefined) {
            changes.push({ path: `approval.${key}.${subKey}`, layer });
          }
        }
        continue;
      }
      merged[key] = value;
      changes.push({ path: `approval.${key}`, layer });
    }
  }
  return merged;
}

/**
 * The console section (M2b) is two levels deep in the same style as approval:
 * top-level knobs plus the theme sub-object, merged shallowly (workflow wins
 * over workspace) with every explicitly-set key recorded.
 */
function mergeConsole(
  workspace: SettingsOverrides["console"] | undefined,
  workflow: SettingsOverrides["console"] | undefined,
  changes: ConfigChange[],
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const layerPatch of [workspace, workflow] as const) {
    if (!layerPatch) {
      continue;
    }
    const layer = layerPatch === workspace ? "workspace" : "workflow";
    for (const [key, value] of Object.entries(layerPatch)) {
      if (value === undefined) {
        continue;
      }
      if (key === "theme") {
        merged[key] = { ...(merged[key] as Record<string, unknown> | undefined), ...(value as Record<string, unknown>) };
        for (const [subKey, subValue] of Object.entries(value as Record<string, unknown>)) {
          if (subValue !== undefined) {
            changes.push({ path: `console.theme.${subKey}`, layer });
          }
        }
        continue;
      }
      merged[key] = value;
      changes.push({ path: `console.${key}`, layer });
    }
  }
  return merged;
}

/**
 * The quality section (M3) is two levels deep in the same style as approval:
 * top-level knobs plus the optional judge sub-object, merged shallowly
 * (workflow wins over workspace) with every explicitly-set key recorded.
 */
function mergeQuality(
  workspace: SettingsOverrides["quality"] | undefined,
  workflow: SettingsOverrides["quality"] | undefined,
  changes: ConfigChange[],
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const layerPatch of [workspace, workflow] as const) {
    if (!layerPatch) {
      continue;
    }
    const layer = layerPatch === workspace ? "workspace" : "workflow";
    for (const [key, value] of Object.entries(layerPatch)) {
      if (value === undefined) {
        continue;
      }
      if (key === "judge") {
        merged[key] = { ...(merged[key] as Record<string, unknown> | undefined), ...(value as Record<string, unknown>) };
        for (const [subKey, subValue] of Object.entries(value as Record<string, unknown>)) {
          if (subValue !== undefined) {
            changes.push({ path: `quality.judge.${subKey}`, layer });
          }
        }
        continue;
      }
      merged[key] = value;
      changes.push({ path: `quality.${key}`, layer });
    }
  }
  return merged;
}

/**
 * The routing section (M3): top-level knobs plus the policies sub-object whose
 * per-policy entries merge shallowly; the budgets record replaces wholesale (a
 * partial budget map would silently drop workspaces). Every explicitly-set key
 * is recorded for config.changed observability.
 */
function mergeRouting(
  workspace: SettingsOverrides["routing"] | undefined,
  workflow: SettingsOverrides["routing"] | undefined,
  changes: ConfigChange[],
): Record<string, unknown> {
  const merged: Record<string, unknown> = {};
  for (const layerPatch of [workspace, workflow] as const) {
    if (!layerPatch) {
      continue;
    }
    const layer = layerPatch === workspace ? "workspace" : "workflow";
    for (const [key, value] of Object.entries(layerPatch)) {
      if (value === undefined) {
        continue;
      }
      if (key === "policies") {
        merged[key] = { ...(merged[key] as Record<string, unknown> | undefined), ...(value as Record<string, unknown>) };
        for (const [policy, policyPatch] of Object.entries(value as Record<string, unknown>)) {
          for (const [subKey, subValue] of Object.entries(policyPatch as Record<string, unknown>)) {
            if (subValue !== undefined) {
              changes.push({ path: `routing.policies.${policy}.${subKey}`, layer });
            }
          }
        }
        continue;
      }
      merged[key] = value;
      changes.push({ path: `routing.${key}`, layer });
    }
  }
  return merged;
}

export function loadSettings(scope: LoadScope = {}): LoadedSettings {
  const env = scope.env ?? process.env;
  const changes: ConfigChange[] = [];

  // Multi-process deployments (console app + worker) share the workspace override
  // layer through a single JSON env var — config owns the only process.env reads
  // (invariant 3), so the pass-through lives here, validated like any other layer.
  let rawWorkspace = scope.workspace;
  if (rawWorkspace === undefined && typeof env[WORKSPACE_OVERRIDES_ENV] === "string" && env[WORKSPACE_OVERRIDES_ENV] !== "") {
    try {
      rawWorkspace = JSON.parse(env[WORKSPACE_OVERRIDES_ENV] ?? "") as SettingsOverrides;
    } catch (err) {
      throw new Error(`${WORKSPACE_OVERRIDES_ENV} is set but is not valid JSON — ${(err as Error).message}`);
    }
  }

  rejectSecretsInOverrides(rawWorkspace, "workspace");
  rejectSecretsInOverrides(scope.workflow, "workflow");
  const workspace: SettingsOverrides | undefined = rawWorkspace === undefined ? undefined : parseOverrides(rawWorkspace, "workspace");
  const workflow: SettingsOverrides | undefined = scope.workflow ? parseOverrides(scope.workflow, "workflow") : undefined;

  // Merge override layers (workflow wins over workspace; zod defaults fill the rest),
  // recording which layer supplied each explicit value.
  const log = { ...workspace?.log, ...workflow?.log };
  const audit = { ...workspace?.audit, ...workflow?.audit };
  recordChanges(workspace?.log, "workspace", changes, "log");
  recordChanges(workspace?.audit, "workspace", changes, "audit");
  recordChanges(workflow?.log, "workflow", changes, "log");
  recordChanges(workflow?.audit, "workflow", changes, "audit");

  const secrets = loadSecrets(env);
  const approvalMerged = mergeApproval(workspace?.approval, workflow?.approval, changes);
  const humanlayerApiKey = secrets["approval.humanlayerApiKey"];
  const candidate = {
    db: {
      url: secrets["db.url"] ?? "",
      dbosSystemUrl: secrets["db.dbosSystemUrl"] ?? "",
    },
    log,
    audit,
    runtime: mergeRuntime(workspace?.runtime, workflow?.runtime, changes),
    // exactOptionalPropertyTypes: the optional secret is set only when env carried it.
    approval: humanlayerApiKey === undefined ? approvalMerged : { ...approvalMerged, humanlayerApiKey },
    console: mergeConsole(workspace?.console, workflow?.console, changes),
    quality: mergeQuality(workspace?.quality, workflow?.quality, changes),
    routing: mergeRouting(workspace?.routing, workflow?.routing, changes),
    workflow: mergeWorkflow(workspace?.workflow, workflow?.workflow, changes),  };

  const result = SettingsSchema.safeParse(candidate);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `settings.${issue.path.join(".")}: ${issue.message} (source: merged settings)`)
      .join("; ");
    throw new Error(`Invalid settings — ${details}`);
  }

  return { settings: result.data, changes };
}
