import { useState, type FormEvent } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router";
import { ArrowRight, BadgeCheck, Info, ShieldCheck } from "lucide-react";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { ApiError, useAppState } from "@/store/AppState";
import { Logo, LogoMark } from "@/components/ui/Logo";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Form";
import { DisplayTitle, Kicker, PaperBackdrop } from "@/components/ui/Paper";
import { Bolt, Eyeball, Sparkle } from "@/components/landing/doodles";
import { cn } from "@/lib/cn";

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
        await signup(name.trim(), email.trim(), password);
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
    const p: Record<string, string> = m === "signup" ? { mode: "signup" } : {};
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

          <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
            {mode === "signup" && (
              <Field label="Full name" htmlFor="l-name" error={errors.name}>
                <Input id="l-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
              </Field>
            )}
            <Field label="Email" htmlFor="l-email" error={errors.email}>
              <Input id="l-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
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

          <p className="mt-5 flex items-start gap-2 text-[12.5px] leading-relaxed text-ink-500">
            <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-signal-600" />
            Passwords are hashed with Argon2 and never stored in plain text. MATRIX never contacts employers without
            your approval.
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
