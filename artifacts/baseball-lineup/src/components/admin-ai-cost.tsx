import { useState } from "react";
import { Loader2, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AdminAiServerUsage } from "@/hooks/use-admin";

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

const dollars = (usd: number | undefined) => (usd == null ? "–" : `$${usd.toFixed(2)}`);

/**
 * Master-admin block under the AI usage totals: what the AI cost (an
 * estimate at OpenAI's list price), when the owner is emailed, and a
 * button that sends a test copy of that email.
 */
export function AdminAiCost({ server }: { server: AdminAiServerUsage }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const sendTest = async () => {
    setNote(null);
    setBusy(true);
    try {
      const response = await fetch(`${BASE}/api/admin/ai-usage/test-alert`, {
        method: "POST",
        credentials: "same-origin",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setNote(typeof data?.error === "string" ? data.error : "Couldn't send the test alert.");
      } else if (data?.result === "sent") {
        setNote("Sent. Check your email (and the spam folder the first time).");
      } else if (data?.result === "skipped") {
        setNote("Not sent: there's no address to send to, or no Resend key.");
      } else {
        setNote("The email service turned it down. The server log says why.");
      }
    } catch {
      setNote("Couldn't send the test alert.");
    } finally {
      setBusy(false);
    }
  };

  const { spend } = server;
  const recording = spend.last24h != null;

  return (
    <div className="rounded-md border p-3 space-y-2 text-sm" data-testid="admin-ai-cost">
      <div className="text-xs uppercase text-muted-foreground tracking-wide">
        Estimated OpenAI cost
      </div>
      {recording ? (
        <div className="font-mono">
          24 h {dollars(spend.last24h?.usd)} · 7 d {dollars(spend.last7d?.usd)} · 30 d{" "}
          {dollars(spend.last30d?.usd)}
        </div>
      ) : (
        <div className="text-muted-foreground">
          Not recorded yet. Apply <span className="font-mono">lib/db/sql/ai-usage-alerts.sql</span>.
        </div>
      )}
      <p className="text-muted-foreground">
        At list price, master admins included. You&apos;re emailed at{" "}
        <span className="font-mono">{server.alertRequests}</span> requests or{" "}
        <span className="font-mono">{dollars(server.alertSpendUsd)}</span> in 24 h. AI pauses for
        coaches at <span className="font-mono">{server.serverBudgetPerDay}</span> requests in 24 h;
        one coach gets <span className="font-mono">{server.userBudgetPerDay}</span> across all
        their teams.
        {server.lastAlertAt
          ? ` Last alert: ${new Date(server.lastAlertAt).toLocaleString()}.`
          : " No alert sent so far."}
      </p>
      {!server.alertEmailReady && (
        <p className="text-destructive">
          Alerts can&apos;t be emailed yet: the server needs a Resend key and an address
          (OWNER_ALERT_EMAIL, or a master admin&apos;s sign-in email).
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          size="sm"
          onClick={sendTest}
          disabled={busy}
          data-testid="button-admin-ai-test-alert"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
          Send a test alert
        </Button>
        {note && <span className="text-muted-foreground">{note}</span>}
      </div>
    </div>
  );
}
