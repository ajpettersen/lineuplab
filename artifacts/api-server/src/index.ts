import app from "./app";
import { logger } from "./lib/logger";
import { checkSchemaDrift } from "./lib/schema-check";
import { startBoxScoreReminderScheduler } from "./lib/box-score-reminder-scheduler";
import { startIcalSyncScheduler } from "./lib/ical-sync";
import { startAiUsageWatch } from "./lib/ai-usage-watch";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  // Compare the code's expectations against the live database. Schema
  // changes are applied by hand here, and a forgotten one makes every
  // query on that table 500 — which looks like deleted data, not a bug.
  void checkSchemaDrift();
  // Start the GameChanger box-score reminder scheduler. Safe to call
  // when VAPID keys are missing — the scheduler will log + no-op.
  startBoxScoreReminderScheduler();
  // Hourly iCal refresh for teams that saved a feed URL + opted into
  // auto-sync. Safe to start unconditionally — no-ops when no team
  // is opted in.
  startIcalSyncScheduler();
  // Count what the AI costs and email the owner when it's high. Safe
  // without the two tables or a mail key: it logs and carries on.
  startAiUsageWatch();
});
