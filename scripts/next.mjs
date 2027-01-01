import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const env = { ...process.env };

// Arena exposes each preview as https://<port>-<sandbox-id>.e2b.app. NextAuth
// otherwise uses the localhost URL from .env and rejects preview callbacks.
// Respect an explicitly supplied public URL for other deployment setups.
if (env.E2B_SANDBOX_ID && !env.NEXTAUTH_URL) {
  const portFlag = args.findIndex((arg) => arg === "--port" || arg === "-p");
  const inlinePort = args.find((arg) => arg.startsWith("--port="));
  const port = portFlag >= 0
    ? args[portFlag + 1]
    : inlinePort?.slice("--port=".length) || env.PORT || "3000";
  const previewOrigin = `https://${port}-${env.E2B_SANDBOX_ID}.e2b.app`;
  env.NEXTAUTH_URL = previewOrigin;
  if (!env.APP_URL) env.APP_URL = previewOrigin;
}

const child = spawn(process.execPath, [require.resolve("next/dist/bin/next"), ...args], {
  env,
  stdio: "inherit",
});

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => child.kill(signal));
}

child.on("error", (error) => {
  console.error(error);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  process.exitCode = signal ? 0 : code ?? 1;
});
