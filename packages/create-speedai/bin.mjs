#!/usr/bin/env node
// create-speedai bin launcher. The CLI is TypeScript (repo convention); tsx is
// registered before the dynamic import so the entry loads under plain Node 22.
// register() MUST run before the import resolves, hence the dynamic form.
import { register } from "tsx/esm/api";

register();
await import("./src/cli.ts");
