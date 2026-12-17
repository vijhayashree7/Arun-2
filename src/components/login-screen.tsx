"use client";

import { useEffect, useState } from "react";
import { Loader2, ShieldAlert, Clock } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { useAppStore } from "@/lib/store";
import { setSessionToken } from "@/lib/api-client";
import { cn } from "@/lib/utils";

interface LoginScreenProps {
  /** When true, show a "Your session has expired" banner above the form. */
  sessionExpired?: boolean;
  /** Called when the user dismisses the session-expired banner. */
  onDismissExpired?: () => void;
}

// Clean, professional authentication page (client request): Sign In only.
// Public registration was removed — accounts are created exclusively by an
// administrator (Employees screen). No social-login buttons in the UI.
// The premium industrial styling (navy background, light card) is retained.
export function LoginScreen({ sessionExpired = false, onDismissExpired }: LoginScreenProps = {}) {
  const { setUser, setView } = useAppStore();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Stale OAuth query parameters (?authError=… / ?authPending=…) are cleaned
  // from the URL — the page itself offers Sign In only.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("authError") || params.get("authPending")) {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  async function submitSignIn(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      // credentials:"include" is required so the Set-Cookie response header
      // is honoured by the browser for subsequent same-origin requests.
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? "Login failed");
      }
      const user = await res.json();
      // Store the user id in localStorage so the apiFetch helper can send
      // it as an Authorization: Bearer header on subsequent requests. This
      // is the fallback path for browsers that aren't accepting/sending
      // the session cookie (e.g. cross-origin on the HTTPS preview URL).
      setSessionToken(user.id);
      // Trust the POST response. The server has already validated the
      // password and set the session cookie. We transition to the
      // dashboard immediately; if the cookie isn't accepted by the
      // browser for some reason, the Authorization header fallback will
      // keep authentication working.
      setUser(user);
      setView("dashboard");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Login failed");
    } finally {
      setLoading(false);
    }
  }

  const inputClasses = cn(
    "h-10 rounded-lg border-slate-300 bg-white text-slate-900",
    "focus-visible:border-sky-500 focus-visible:ring-[3px] focus-visible:ring-sky-500/20",
  );

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#050b16] p-4">
      {/* Clean industrial-inspired background: deep navy base with subtle
          blue gradient accents and a faint diagonal light sheen — no photo,
          no heavy decoration. */}
      <div
        aria-hidden
        className="absolute inset-0"
        style={{
          backgroundImage: [
            "radial-gradient(900px 480px at 82% -8%, rgba(14,116,222,0.20), transparent 62%)",
            "radial-gradient(760px 420px at 8% 108%, rgba(30,86,160,0.22), transparent 60%)",
            "linear-gradient(115deg, transparent 42%, rgba(56,150,220,0.05) 50%, transparent 58%)",
          ].join(", "),
        }}
      />

      <div className="relative z-10 w-full max-w-md">
        {/* Branding — ArunTech logo + application title */}
        <div className="mb-7 flex flex-col items-center gap-3 text-center">
          {/* Official ArunTech logo — exact uploaded image, aspect preserved */}
          <img
            src="/aruntech-logo.png"
            alt="ArunTech logo"
            width={170}
            height={222}
            className="h-16 w-auto object-contain drop-shadow-[0_4px_16px_rgba(56,150,220,0.35)]"
          />
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              ArunTech
            </h1>
            <p className="text-sm font-medium text-sky-100/70">
              Inspection Report Automation
            </p>
          </div>
        </div>

        {/* Refined light authentication card — Sign In only */}
        <div className="rounded-2xl border border-white/60 bg-white/[0.97] p-7 shadow-[0_24px_70px_-18px_rgba(2,10,30,0.6)] backdrop-blur-sm sm:p-8">
          <div className="mb-5">
            <h2 className="text-lg font-bold tracking-tight text-slate-900">Sign in</h2>
            <p className="mt-1 text-sm text-slate-500">
              Enter your account credentials to continue
            </p>
          </div>

          {sessionExpired && (
            <Alert className="mb-4 border-amber-300 bg-amber-50">
              <Clock className="h-4 w-4 text-amber-700" />
              <AlertTitle className="text-amber-900">Your session has expired</AlertTitle>
              <AlertDescription className="text-amber-900">
                For security, you have been signed out automatically. Please
                sign in again to continue.
                {onDismissExpired && (
                  <button
                    type="button"
                    onClick={onDismissExpired}
                    className="ml-2 text-xs underline hover:text-amber-700"
                  >
                    Dismiss
                  </button>
                )}
              </AlertDescription>
            </Alert>
          )}

          <form onSubmit={submitSignIn} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email" className="text-slate-700">Email</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className={inputClasses}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password" className="text-slate-700">Password</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className={inputClasses}
              />
            </div>
            {error && (
              <Alert variant="destructive">
                <ShieldAlert className="h-4 w-4" />
                <AlertTitle>Authentication failed</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {/* Premium dark-navy submit button */}
            <button
              type="submit"
              disabled={loading}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#0b2447] text-sm font-semibold text-white shadow-md shadow-slate-900/25 transition-colors hover:bg-[#123663] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-sky-500/40 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Signing in...
                </>
              ) : (
                "Sign In"
              )}
            </button>
          </form>
        </div>

        <p className="mt-4 text-center text-xs text-white/45">
          Authorised users only · Accounts are created by an administrator ·
          DEMO BUILD: sample dimensions are illustrative and must not be used as
          engineering design values.
        </p>
      </div>
    </div>
  );
}
