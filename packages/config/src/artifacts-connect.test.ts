// M4 settings sections (artifacts + connect): defaults, precedence, env-only
// secrets, and the loud validation errors when a selected driver/provider is
// missing its required config or secret.
import { describe, expect, it } from "vitest";
import { loadSettings } from "./load.ts";
import { OPTIONAL_SECRET_ENV } from "./schema.ts";

const ENV = {
  SPEEDAI_DATABASE_URL: "postgres://app:pw@127.0.0.1:5432/speedai",
  SPEEDAI_DBOS_SYSTEM_URL: "postgres://app:pw@127.0.0.1:5432/speedai_dbos",
};

describe("artifacts settings (M4)", () => {
  it("defaults to the local driver with the extraction pipeline fully defaulted", () => {
    const { settings } = loadSettings({ env: ENV });
    expect(settings.artifacts.driver).toBe("local");
    expect(settings.artifacts.local?.rootDir).toBe(".artifacts");
    expect(settings.artifacts.extraction.pdf).toBe("unpdf");
    expect(settings.artifacts.extraction.vlm.modelId).toBe("mock-model");
    expect(settings.artifacts.extraction.asr).toBe("deepgram");
  });

  it("workflow override beats workspace override for extraction knobs", () => {
    const { settings } = loadSettings({
      env: ENV,
      workspace: { artifacts: { extraction: { vlm: { modelId: "workspace-model", maxOutputTokens: 256 } } } },
      workflow: { artifacts: { extraction: { vlm: { modelId: "workflow-model" } } } },
    });
    expect(settings.artifacts.extraction.vlm.modelId).toBe("workflow-model");
    expect(settings.artifacts.extraction.vlm.maxOutputTokens).toBe(256);
  });

  it("selecting the s3 driver without its section fails naming the missing path", () => {
    expect(() => loadSettings({ env: ENV, workspace: { artifacts: { driver: "s3" } } })).toThrow(/settings\.artifacts\.s3/);
  });

  it("selecting the s3 driver without its secrets fails naming the env vars", () => {
    expect(() =>
      loadSettings({
        env: ENV,
        workspace: { artifacts: { driver: "s3", s3: { region: "us-east-1", bucket: "b", keyPrefix: "p", forcePathStyle: true } } },
      }),
    ).toThrow(/SPEEDAI_S3_ACCESS_KEY_ID/);
  });

  it("env-carried s3 secrets land on the settings object (never in overrides)", () => {
    const { settings } = loadSettings({
      env: { ...ENV, SPEEDAI_S3_ACCESS_KEY_ID: "key", SPEEDAI_S3_SECRET_ACCESS_KEY: "secret" },
      workspace: { artifacts: { driver: "s3", s3: { region: "us-east-1", bucket: "b", keyPrefix: "p", forcePathStyle: true } } },
    });
    expect(settings.artifacts.s3AccessKeyId).toBe("key");
    expect(settings.artifacts.s3SecretAccessKey).toBe("secret");
  });

  it("a secret inside an override layer is rejected with the env var named", () => {
    // Raw overrides cast to SettingsOverrides: the TS type correctly forbids
    // secrets — the RUNTIME rejection (rejectSecretsInOverrides) is the behavior
    // under test, defending against JSON-sourced overrides.
    expect(() =>
      loadSettings({
        env: ENV,
        workspace: { artifacts: { s3AccessKeyId: "leaked" } } as unknown as NonNullable<NonNullable<Parameters<typeof loadSettings>[0]>["workspace"]>,
      }),
    ).toThrow(new RegExp(OPTIONAL_SECRET_ENV["artifacts.s3AccessKeyId"]));
    expect(() =>
      loadSettings({
        env: ENV,
        workflow: { connect: { imapPassword: "leaked" } } as unknown as NonNullable<NonNullable<Parameters<typeof loadSettings>[0]>["workflow"]>,
      }),
    ).toThrow(new RegExp(OPTIONAL_SECRET_ENV["connect.imapPassword"]));
  });
});

describe("connect settings (M4)", () => {
  it("defaults to the mock provider", () => {
    const { settings } = loadSettings({ env: ENV });
    expect(settings.connect.email.provider).toBe("mock");
  });

  it("selecting imap without its section or password fails naming both", () => {
    expect(() => loadSettings({ env: ENV, workspace: { connect: { email: { provider: "imap" } } } })).toThrow(
      /settings\.connect\.email\.imap/,
    );
    expect(() =>
      loadSettings({
        env: ENV,
        workspace: { connect: { email: { provider: "imap", imap: { host: "mail.example.com", port: 993, secure: true, user: "bot" } } } },
      }),
    ).toThrow(/SPEEDAI_IMAP_PASSWORD/);
  });

  it("a full imap config with the env password validates", () => {
    const { settings } = loadSettings({
      env: { ...ENV, SPEEDAI_IMAP_PASSWORD: "pw" },
      workspace: { connect: { email: { provider: "imap", imap: { host: "mail.example.com", port: 993, secure: true, user: "bot" } } } },
    });
    expect(settings.connect.email.imap?.host).toBe("mail.example.com");
    expect(settings.connect.imapPassword).toBe("pw");
  });
});
