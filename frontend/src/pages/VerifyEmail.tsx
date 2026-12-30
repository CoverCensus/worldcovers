import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { accountPost } from "@/services/account";
import { AFTER_EMAIL_STATE, hasReturnPath } from "@/lib/returnPath";

export default function VerifyEmail() {
  const [params] = useSearchParams();
  const key = params.get("key");
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  // T142: this tab was opened from the email, so it has no router state; the
  // page the person asked for before creating the account is in lib/returnPath.
  const [willReturn] = useState(hasReturnPath);

  async function confirm() {
    if (!key) return;
    setBusy(true);
    setError("");
    try {
      await accountPost("email/verify", { key });
      setConfirmed(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to verify this email address.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="min-h-screen flex flex-col">
    <Navigation />
    <main className="flex-1 mx-auto w-full max-w-md p-6 space-y-4">
      <h1 className="font-heading text-2xl">Verify your email</h1>
      {confirmed ? <p role="status">Your email is verified. Sign in to contribute to the catalog.</p> : <>
        <p>{key ? "Confirm your email address to enable Contributor access." : "This verification link is missing its key."}</p>
        {key && <Button onClick={confirm} disabled={busy}>{busy ? "Confirming..." : "Confirm email"}</Button>}
      </>}
      {error && <p role="alert">{error}</p>}
      {/* Before the link it is about, so it is read before the link is reached. */}
      {willReturn && <p>Signing in will take you back to the page you were heading for.</p>}
      <p><Link to="/auth" state={AFTER_EMAIL_STATE} className="underline">Sign in</Link></p>
      {!confirmed && <p>If the link has expired or was already used, sign in. An unverified account can request another link by signing in again.</p>}
    </main>
    <Footer />
  </div>;
}
