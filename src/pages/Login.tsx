import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { ArrowRight, BadgeCheck, Info, ShieldCheck } from "lucide-react";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { ApiError, useAppState } from "@/store/AppState";
import { api } from "@/services/api";
import { formatCount, usePublicStats } from "@/hooks/usePublicStats";
import { Logo, LogoMark } from "@/components/ui/Logo";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Form";
import { DisplayTitle, Kicker, PaperBackdrop } from "@/components/ui/Paper";
import { Bolt, Eyeball, Sparkle } from "@/components/landing/doodles";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/date";

/** Sign in / sign up against the MATRIX API (session cookie). */
export default function Login() {
  const [params, setParams] = useSearchParams();
  const mode = params.get("mode") === "signup" ? "signup" : "signin";
  useDocumentTitle(mode === "signup" ? "Create account" : "Log in");
  const navigate = useNavigate();
  const { notify, signup, login, authStatus, apiAvailable } = useAppState();
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  // only allow same-site relative redirects
  const nextParam = params.get("next");
  const next = nextParam && nextParam.startsWith("/") && !nextParam.startsWith("//") ? nextParam : null;
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [providers, setProviders] = useState<{ password: boolean; google: boolean }>();
  // An invite link (closed beta): /login?mode=signup&invite=<token>
  const invite = mode === "signup" ? params.get("invite") : null;
  const [invited, setInvited] = useState<{ email: string; expiresAt: string } | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  // "?password=1" brings the email form back, for accounts made with a
  // password on an address that isn't a Google account.
  const google = providers?.google ?? false;
  const passwordForm = params.get("password") === "1" || !!invite || (providers ? providers.password : !apiAvailable);
  const stats = usePublicStats();
  const googleError = GOOGLE_ERRORS[params.get("error") ?? ""];

  useEffect(() => {
    if (!apiAvailable) return;
    let live = true;
    api
      .providers()
      .then((p) => live && setProviders(p))
      .catch(() => live && setProviders({ password: true, google: false }));
    return () => {
      live = false;
    };
  }, [apiAvailable]);

  useEffect(() => {
    if (!invite || !apiAvailable) return;
    let live = true;
    api
      .invite(invite)
      .then((r) => {
        if (!live) return;
        setInvited(r);
        setInviteError(null);
        setEmail(r.email);
      })
      .catch((err) => live && setInviteError(err instanceof Error ? err.message : "This invite link doesn't work."));
    return () => {
      live = false;
    };
  }, [invite, apiAvailable]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const fieldErrors: Record<string, string> = {};
    if (mode === "signup" && !name.trim()) fieldErrors.name = "Please enter your name.";
    if (!/^\S+@\S+\.\S+$/.test(email)) fieldErrors.email = "Enter a valid email address.";
    if (password.length < 8) fieldErrors.password = "Use at least 8 characters.";
    setErrors(fieldErrors);
    if (Object.keys(fieldErrors).length) return;

    setBusy(true);
    try {
      if (mode === "signup") {
        await signup(name.trim(), email.trim(), password, invite ?? undefined);
        notify({ tone: "success", title: "Welcome to MATRIX", description: "Complete your profile to get accurate match scores." });
        navigate(next ?? "/profile", { replace: true });
      } else {
        await login(email.trim(), password);
        navigate(next ?? "/dashboard", { replace: true });
      }
      // stay "busy" on success so this redirect wins over the
      // already-signed-in <Navigate> below
    } catch (err) {
      if (err instanceof ApiError && Object.keys(err.fields).length) {
        setErrors({ name: err.fields.fullName, email: err.fields.email, password: err.fields.password });
      } else {
        setFormError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      }
      setBusy(false);
    }
  };

  const switchMode = (m: "signin" | "signup") => {
    setErrors({});
    setFormError(null);
    // switching tabs also clears a Google error from the address
    const p: Record<string, string> = m === "signup" ? { mode: "signup" } : {};
    const link = params.get("invite");
    if (link) p.invite = link;
    if (next) p.next = next;
    setParams(p, { replace: true });
  };

  // already signed in (and not mid-submit) → straight to the workspace
  if (authStatus === "authenticated" && !busy) return <Navigate to={next ?? "/dashboard"} replace />;

  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_1.05fr]">
      <div className="relative isolate flex flex-col overflow-hidden px-6 py-8 sm:px-12">
        <PaperBackdrop />
        <div className="pointer-events-none absolute top-24 right-[8%] hidden animate-float sm:block" style={{ ["--rot" as string]: "8deg" }} aria-hidden>
          <div className="flex -space-x-2">
            <Eyeball size={46} veins blinkDelay={1.2} />
            <Eyeball size={40} iris="#53b1fd" blinkDelay={1.35} className="mt-2" />
          </div>
        </div>
        <Sparkle size={14} color="#f0563f" className="absolute bottom-32 left-[12%] hidden sm:block" />
        <Logo />
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">
          <Kicker>{mode === "signup" ? "Beyond the job boards" : "Good to see you"}</Kicker>
          <DisplayTitle className="mt-3">
            {mode === "signup" ? (
              <>
                Create your <span className="text-signal-600 italic">account.</span>
              </>
            ) : (
              <>
                Welcome <span className="text-signal-600 italic">back.</span>
              </>
            )}
          </DisplayTitle>
          <p className="mt-2.5 text-[15px] text-ink-500">
            {mode === "signup" ? "Start discovering roles from official career pages." : "Log in to your MATRIX workspace."}
          </p>

          <div className="mt-7 grid grid-cols-2 rounded-xl border border-ink-200 bg-white p-1 shadow-card" role="tablist">
            {(["signin", "signup"] as const).map((m) => (
              <button
                key={m}
                role="tab"
                aria-selected={mode === m}
                onClick={() => switchMode(m)}
                className={cn("rounded-lg py-2 text-[13px] font-medium transition", mode === m ? "bg-ink-950 text-white" : "text-ink-600 hover:text-ink-950")}
              >
                {m === "signin" ? "Log in" : "Sign up"}
              </button>
            ))}
          </div>

          {!apiAvailable && (
            <p role="status" className="mt-6 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-amber-800">
              <Info className="mt-0.5 size-3.5 shrink-0" />
              Accounts aren&apos;t live on this preview yet. The MATRIX server isn&apos;t connected, so sign-up and login are
              unavailable for now.
            </p>
          )}

          {googleError && (
            <p role="alert" className="mt-6 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-700">
              {googleError}
            </p>
          )}

          {google && (
            <>
              <a
                href={api.googleSignInUrl(next)}
                className="mt-6 flex h-11 w-full items-center justify-center gap-2.5 rounded-xl border border-ink-200 bg-white text-[14px] font-medium text-ink-900 shadow-card transition hover:-translate-y-0.5 hover:border-ink-300"
              >
                <GoogleG className="size-[18px]" />
                {mode === "signup" ? "Sign up with Google" : "Continue with Google"}
              </a>
              {passwordForm && (
              <div className="mt-6 flex items-center gap-3 text-[11px] font-medium tracking-[0.18em] text-ink-400 uppercase">
                <span className="h-px flex-1 bg-ink-200" />
                or with email
                <span className="h-px flex-1 bg-ink-200" />
              </div>
              )}
            </>
          )}

          {passwordForm && (
          <form onSubmit={submit} className={cn("space-y-4", google ? "mt-5" : "mt-6")} noValidate>
            {invite && (invited || inviteError) && (
              <p
                role={inviteError ? "alert" : "status"}
                className={cn(
                  "rounded-lg border px-3.5 py-2.5 text-[13px]",
                  inviteError ? "border-red-200 bg-red-50 text-red-700" : "border-emerald-200 bg-emerald-50 text-emerald-800",
                )}
              >
                {inviteError ??
                  `You're invited as ${invited?.email}. This link works once, until ${formatDate(invited?.expiresAt ?? "")}.`}
              </p>
            )}
            {mode === "signup" && (
              <Field label="Full name" htmlFor="l-name" error={errors.name}>
                <Input id="l-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
              </Field>
            )}
            <Field label="Email" htmlFor="l-email" error={errors.email}>
              <Input
                id="l-email"
                type="email"
                autoComplete="email"
                value={email}
                readOnly={!!invited}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </Field>
            <Field label="Password" htmlFor="l-pass" error={errors.password}>
              <Input
                id="l-pass"
                type="password"
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
              />
            </Field>
            {formError && (
              <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-700">
                {formError}
              </p>
            )}
            <Button type="submit" size="lg" className="w-full" disabled={busy || !apiAvailable} rightIcon={<ArrowRight className="size-4" />}>
              {busy ? "Please wait…" : mode === "signup" ? "Create account" : "Log in"}
            </Button>
          </form>
          )}

          <p className="mt-5 flex items-start gap-2 text-[12.5px] leading-relaxed text-ink-500">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-signal-600" />
            {passwordForm
              ? "Passwords are hashed with Argon2 and never stored in plain text."
              : "MATRIX only gets your name and email address from Google, never your password or your mail."}{" "}
            MATRIX never contacts employers without your approval.{" "}
            <Link to="/privacy" className="underline">How MATRIX handles your data</Link>.
          </p>
        </div>
      </div>

      <div className="relative hidden overflow-hidden bg-[#0b0d14] lg:block">
        {/* the landing's poster: deep blue and rust washes, grain, faint grid */}
        <div className="absolute inset-0 bg-[radial-gradient(60%_50%_at_15%_10%,rgb(36_52_110/0.55),transparent),radial-gradient(50%_45%_at_90%_85%,rgb(110_60_30/0.45),transparent)]" />
        <div className="absolute inset-0 bg-grid-dark mask-radial" />
        <div className="absolute inset-0 bg-grain opacity-[0.07] mix-blend-overlay" />
        <div className="absolute top-16 right-14 animate-float-slow" aria-hidden>
          <Bolt size={58} rotate={12} />
        </div>
        <div className="relative flex h-full flex-col justify-between p-12">
          <LogoMark dark className="size-9" />
          <div>
            <p className="font-mono text-[11px] font-semibold tracking-[0.42em] text-coral-400 uppercase">Your next job</p>
            <p className="mt-4 max-w-md font-serif text-[3.4rem] leading-[1.02] tracking-[-0.02em] text-white">
              Already in <span className="font-display font-extrabold tracking-[-0.03em] text-sun-400 [text-shadow:3px_3px_0_rgb(110_60_30/0.9)]">MOTION.</span>
            </p>
            {stats && stats.candidates > 0 && (
              <dl className="mt-8 grid max-w-md grid-cols-3 gap-3">
                {[
                  [stats.candidates === 1 ? "job seeker joined" : "job seekers joined", stats.candidates],
                  ["official career pages", stats.verifiedCareerPages],
                  ["open roles right now", stats.liveJobs],
                ].map(([label, n]) => (
                  <div key={label} className="rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-3">
                    <dd className="font-serif text-[2rem] leading-none text-white">{formatCount(n as number)}</dd>
                    <dt className="mt-1.5 text-[12px] leading-snug text-ink-300">{label}</dt>
                  </div>
                ))}
              </dl>
            )}
            <ul className="mt-8 space-y-3">
              {["Openings from official company career pages", "Transparent match scores for every role", "Nothing submitted without your approval"].map((t) => (
                <li key={t} className="flex items-center gap-2.5 text-[14.5px] text-ink-200">
                  <BadgeCheck className="size-4 text-signal-400" /> {t}
                </li>
              ))}
            </ul>
          </div>
          <p className="font-mono text-[11px] tracking-[0.14em] text-ink-500 uppercase">Ahmedabad · Vadodara · Surat · Gujarat</p>
        </div>
      </div>
    </div>
  );
}

const GOOGLE_ERRORS: Record<string, string> = {
  google_off: "Google sign-in isn't set up on this server yet. Use your email instead.",
  not_invited: "MATRIX is in a closed beta for invited students. Ask the MATRIX team to invite this Google email, then sign in with Google again.",
  suspended: "This MATRIX account is paused by the MATRIX team. Contact them to resume it, or to get a copy of your data.",
  google_cancelled: "Google sign-in was cancelled.",
  google_expired: "That sign-in took too long or was started in another browser. Try again.",
  google_failed: "Google sign-in didn't work just now. Try again in a moment.",
  google_unverified: "Your Google account's email address isn't verified, so MATRIX can't use it.",
  google_conflict: "This email is already linked to a different Google account. Sign in with that one.",
};

/** Google's "G" mark, as its sign-in branding guidelines ask. */
function GoogleG({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={className} aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
