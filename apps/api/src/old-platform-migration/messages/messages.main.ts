import "reflect-metadata";

import { runImportProcess } from "../import-cli.js";
import { MESSAGES_COMMAND, OldPlatformMessages } from "./messages.service.js";

/**
 * #4613 — the operator entry of the old letters import (`./README.md`). Run it
 * after `old-platform:people`. It lives under `src/` so it compiles into the
 * api image's `dist/`; no module imports it.
 *
 *   # on a box, a one-off api container against its database:
 *   sudo docker compose run --rm --no-deps api \
 *     node dist/old-platform-migration/messages/messages.main.js [--dry-run]
 *   # on a workstation, against the dev stand (synthetic raw only):
 *   pnpm --filter @ds/api old-platform:messages -- [--raw-prefix <p>] [--dry-run]
 *
 * Stdout is one JSON line, `MessagesReport`.
 */
runImportProcess(MESSAGES_COMMAND, async () => {
  const { NestFactory } = await import("@nestjs/core");
  const { OldPlatformMessagesModule } = await import("./messages.module.js");
  const app = await NestFactory.createApplicationContext(
    OldPlatformMessagesModule,
    { logger: ["warn", "error"] },
  );
  const messages = app.get(OldPlatformMessages);
  return { run: (o) => messages.run(o), close: () => app.close() };
});
