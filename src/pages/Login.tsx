import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ArrowRight, BadgeCheck, Info } from "lucide-react";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useAppState } from "@/store/AppState";
import { Logo, LogoMark } from "@/components/ui/Logo";
import { Button } from "@/components/ui/Button";
import { Field, Input } from "@/components/ui/Form";
import { Notice } from "@/components/ui/Feedback";
import { Accent } from "@/components/ui/SectionHeading";
import { cn } from "@/lib/cn";

/**
 * Phase 1 sign-in / sign-up UI. There is no authentication backend yet:
 * submitting continues into the demo workspace and nothing is stored or sent.
 */
export default function Login() {
  const [params, setParams] = useSearchParams();
  const mode = params.get("mode") === "signup" ? "signup" : "signin";
  useDocumentTitle(mode === "signup" ? "Create account" : "Log in");
  const navigate = useNavigate();
  const { notify, updateCandidate } = useAppState();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (mode === "signup" && !name.trim()) next.name = "Please enter your name.";
    if (!/^\S+@\S+\.\S+$/.test(email)) next.email = "Enter a valid email address.";
    if (password.length < 8) next.password = "Use at least 8 characters.";
    setErrors(next);
    if (Object.keys(next).length) return;

    if (mode === "signup") {
      updateCandidate({ fullName: name.trim(), email: email.trim() });
      notify({ tone: "success", title: "Welcome to MATRIX", description: "Demo mode — complete your profile to improve matches." });
      navigate("/profile");
    } else {
      notify({ title: "Signed in to the demo workspace", description: "Authentication arrives with the backend phase." });
      navigate("/dashboard");
    }
  };

  const switchMode = (m: "signin" | "signup") => {
    setErrors({});
    setParams(m === "signup" ? { mode: "signup" } : {}, { replace: true });
  };

  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_1.05fr]">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <Logo />
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">
          <h1 className="text-[28px] font-semibold tracking-[-0.03em] text-ink-950">
            {mode === "signup" ? "Create your account" : "Welcome back"}
          </h1>
          <p className="mt-1.5 text-[14.5px] text-ink-500">
            {mode === "signup" ? "Start discovering roles from official career pages." : "Log in to your MATRIX workspace."}
          </p>

          <div className="mt-7 grid grid-cols-2 rounded-lg border border-ink-200 bg-white p-1 shadow-card" role="tablist">
            {(["signin", "signup"] as const).map((m) => (
              <button
                key={m}
                role="tab"
                aria-selected={mode === m}
                onClick={() => switchMode(m)}
                className={cn("rounded-md py-1.5 text-[13px] font-medium transition", mode === m ? "bg-ink-950 text-white" : "text-ink-600 hover:text-ink-950")}
              >
                {m === "signin" ? "Log in" : "Sign up"}
              </button>
            ))}
          </div>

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
            <Button type="submit" size="lg" className="w-full" rightIcon={<ArrowRight className="size-4" />}>
              {mode === "signup" ? "Create account" : "Log in"}
            </Button>
          </form>

          <Notice className="mt-5" icon={<Info className="size-4" />}>
            Phase 1 preview: there is no authentication backend yet. Your password is not stored or sent anywhere.
          </Notice>
          <p className="mt-5 text-center text-[13px] text-ink-500">
            Just looking?{" "}
            <Link to="/dashboard" className="font-medium text-ink-900 underline-offset-4 hover:underline">
              Explore the demo dashboard
            </Link>
          </p>
        </div>
      </div>

      <div className="relative hidden overflow-hidden bg-ink-950 lg:block">
        <div className="absolute inset-0 bg-grid-dark mask-radial" />
        <div className="absolute -bottom-40 -left-20 h-[500px] w-[700px] rounded-full bg-[radial-gradient(closest-side,rgb(50_213_131/0.18),transparent)]" />
        <div className="relative flex h-full flex-col justify-between p-12">
          <LogoMark dark className="size-9" />
          <div>
            <p className="max-w-md text-4xl leading-[1.08] font-semibold tracking-[-0.035em] text-white">
              Your next job. <Accent>Already in motion.</Accent>
            </p>
            <ul className="mt-8 space-y-3">
              {["Openings from official company career pages", "Transparent match scores for every role", "Nothing submitted without your approval"].map((t) => (
                <li key={t} className="flex items-center gap-2.5 text-[14.5px] text-ink-200">
                  <BadgeCheck className="size-4 text-signal-400" /> {t}
                </li>
              ))}
            </ul>
          </div>
          <p className="font-mono text-[11px] tracking-[0.14em] text-ink-500 uppercase">Vadodara · Gujarat · India</p>
        </div>
      </div>
    </div>
  );
}
