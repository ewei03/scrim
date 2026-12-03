"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Loading, RequireAuth } from "@/components/RequireAuth";
import { useAuth } from "@/lib/auth";
import { askExtension } from "@/lib/extension";
import { errorMessage, rpc, supabase } from "@/lib/supabase";

/** What has to be typed to confirm. */
export const CONFIRM_WORD = "DELETE";

type PlanRow = { crew_id: string; crew_name: string; outcome: "transferred" | "deleted"; new_owner_name: string | null };

export function DeleteAccountView() {
  // Once deleted you're signed out, so this sits outside RequireAuth.
  const [done, setDone] = useState(false);
  if (done) {
    return (
      <div className="stack-lg">
        <h1>Account deleted</h1>
        <section className="card stack">
          <p>Your account and all of its data have been deleted. Thanks for playing!</p>
        </section>
        <div className="back-home">
          <Link href="/" className="btn btn-primary">
            ← Back to Scrim
          </Link>
        </div>
      </div>
    );
  }
  return (
    <RequireAuth title="Sign in to delete your account">
      <DeleteAccount onDeleted={() => setDone(true)} />
    </RequireAuth>
  );
}

function DeleteAccount({ onDeleted }: { onDeleted: () => void }) {
  const { profile, isGuest } = useAuth();
  const [plan, setPlan] = useState<PlanRow[] | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    rpc<PlanRow[]>("delete_account_plan").then(
      (rows) => !cancelled && setPlan(rows ?? []),
      (e) => !cancelled && setError(errorMessage(e)),
    );
    return () => {
      cancelled = true;
    };
  }, []);

  async function remove(e: React.FormEvent) {
    e.preventDefault();
    if (typed.trim() !== CONFIRM_WORD) return;
    setBusy(true);
    setError(null);
    try {
      await rpc("delete_account");
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
      return;
    }
    // The account is gone: forget it in this browser too. Neither step can
    // undo the deletion, so failures here don't stop it.
    await askExtension("unpair", { forget: true }).catch(() => null);
    await supabase()
      .auth.signOut({ scope: "local" })
      .catch(() => null);
    onDeleted();
  }

  return (
    <div className="stack-lg">
      <h1>Delete your account</h1>

      <section className="card stack">
        <p>
          This deletes <strong>{profile?.display_name ?? "your account"}</strong> for good. You <strong>CANNOT</strong> undo this action.
        </p>
        <ul className="stack">
          <li>You leave every crew you&apos;re in.</li>
          <li>All past and present results are deleted.</li>
          <li>Your extension connection and any feedback you sent to us are deleted.</li>
          {!isGuest && <li>Your Google account isn&apos;t affected - you can sign in again later as a new user.</li>}
        </ul>
      </section>

      <section className="card stack">
        <h2>Existing crews</h2>
        {plan === null && !error ? (
          <Loading label="Checking your crews" />
        ) : plan && plan.length === 0 ? (
          <p className="muted">No crews found.</p>
        ) : (
          <ul className="stack" aria-label="What happens to your crews">
            {plan?.map((c) => (
              <li key={c.crew_id}>
                <strong>{c.crew_name}</strong>:{" "}
                {c.outcome === "transferred" ? (
                  <>You are leaving this crew. Ownership goes to {c.new_owner_name} (determined by longest-standing member).</>
                ) : (
                  <>This crew will be deleted.</>
                )}
              </li>
            ))}
          </ul>
        )}
        {plan && plan.length > 0 && (
          <p className="muted small">
            To choose who takes a crew over, transfer it from the crew&apos;s Manage page first.
          </p>
        )}
      </section>

      <form className="card stack danger-zone" onSubmit={remove}>
        <label className="field">
          <span>
            Type <strong>{CONFIRM_WORD}</strong> to confirm
          </span>
          <input
            className="input"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <button className="btn btn-danger" disabled={busy || plan === null || typed.trim() !== CONFIRM_WORD}>
          {busy ? "Deleting…" : "Delete my account"}
        </button>
        {error && <p className="error">{error}</p>}
      </form>

      <div className="back-home">
        <Link href="/profile" className="btn">
          ← Keep my account
        </Link>
      </div>
    </div>
  );
}
