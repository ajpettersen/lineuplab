import { spawnSync } from "node:child_process";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const [testFile] = process.argv.slice(2);
const allowedTests = new Set([
  "basketball-stats.test.ts",
  "lineup-save-409.test.ts",
  "basketball-watch.test.ts",
  "basketball-hand-minutes.test.ts",
  "watch-route.test.ts",
  "season-watch.test.ts",
  "idempotency.test.ts",
  "passwords.test.ts",
  "pool-play-cap.test.ts",
  "scoring.test.ts",
  "player-names.test.ts",
  "live-run.test.ts",
  "invite-landing.test.ts",
  "invite-preview.test.ts",
  "sign-in-team.test.ts",
  "ai-usage-rules.test.ts",
  "ai-usage-watch.test.ts",
]);
if (!allowedTests.has(testFile)) {
  throw new Error(`Unknown test file: ${testFile}`);
}

const artifactDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outputDir = path.join(artifactDir, ".api-test-dist");
const outputFile = path.join(outputDir, testFile.replace(/\.ts$/, ".mjs"));

await rm(outputDir, { recursive: true, force: true });
await mkdir(outputDir, { recursive: true });

let exitStatus = 0;
try {
  await build({
    entryPoints: [path.join(artifactDir, "test", testFile)],
    outfile: outputFile,
    platform: "node",
    bundle: true,
    format: "esm",
    logLevel: "warning",
    external: ["*.node", "pg-native"],
    banner: {
      js: `import { createRequire as __testCreateRequire } from "node:module";
const require = __testCreateRequire(import.meta.url);`,
    },
  });

  const result = spawnSync(process.execPath, [outputFile], {
    cwd: artifactDir,
    env: process.env,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  exitStatus = result.status ?? 1;
} finally {
  await rm(outputDir, { recursive: true, force: true });
}

if (exitStatus !== 0) process.exit(exitStatus);