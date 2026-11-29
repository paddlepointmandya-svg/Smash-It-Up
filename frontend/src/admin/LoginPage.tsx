import { useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router";
import { Button, Card, ErrorNotice, Field, Input, KvsCredit, Logo } from "../design-system";
import { loginStaff, useSession } from "../lib/api";

export function LoginPage() {
  const [params] = useSearchParams();
  const next = params.get("next") ?? "/admin";
  const navigate = useNavigate();
  const session = useSession("staff");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  if (session) return <Navigate to={next.startsWith("/admin") ? next : "/admin"} replace />;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await loginStaff(email.trim(), password);
      navigate(next.startsWith("/admin") ? next : "/admin", { replace: true });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 px-4 py-10">
      <div className="flex items-center gap-3">
        <Logo size={72} />
        <div>
          <h1 className="display text-4xl">Front desk</h1>
          <p className="text-mist">Smash It Up CourtOS</p>
        </div>
      </div>
      <Card className="w-full max-w-sm p-6">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Field label="Work email">
            {(p) => <Input {...p} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />}
          </Field>
          <Field label="Password">
            {(p) => (
              <Input {...p} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            )}
          </Field>
          <ErrorNotice error={error} />
          <Button type="submit" size="lg" loading={busy}>
            Sign in
          </Button>
        </form>
      </Card>
      <KvsCredit />
    </div>
  );
}
