/** The hook adapter identifies itself. Direct pnpm commands inherit session IDs. */
export function isCodex(env = process.env) {
  if (env.DS_HOOK_HARNESS) return env.DS_HOOK_HARNESS === "codex";
  return Boolean(env.CODEX_THREAD_ID || env.CODEX_SESSION_ID);
}
