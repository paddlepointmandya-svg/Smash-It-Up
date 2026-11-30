import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Card, Dialog, EmptyState, ErrorNotice, Field, Input, Pill, Select, Skeleton, useToast } from "../design-system";
import { api, useSession } from "../lib/api";
import { formatDateTime } from "../lib/format";

interface Staff {
  id: string;
  email: string;
  full_name: string;
  phone_e164: string | null;
  is_active: boolean;
  roles: string[];
  last_login_at: string | null;
}

/** Plain-language roles for a first-time admin. Owner/Manager can only be granted by an owner (the API enforces it). */
const ROLES: { code: string; label: string; help: string }[] = [
  { code: "reception", label: "Reception", help: "Walk-ins, bookings, check-in and taking payments." },
  { code: "manager", label: "Manager", help: "Everything reception does, plus refunds, prices and courts." },
  { code: "inventory_manager", label: "Inventory", help: "Stock and rentals (coming soon)." },
  { code: "owner", label: "Owner", help: "Full control, including staff and settings." },
];
const roleLabel = (code: string) => ROLES.find((r) => r.code === code)?.label ?? code;

const KEY = ["admin", "staff"];

export function StaffPage() {
  const staff = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => api<Staff[]>("/admin/staff", { audience: "staff", signal }),
  });
  const me = useSession("staff");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Staff | null>(null);

  return (
    <div className="flex max-w-4xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="display text-5xl">Staff</h1>
          <p className="text-mist">Give each person their own login. Nobody should share the owner account.</p>
        </div>
        <Button size="lg" onClick={() => setAdding(true)}>
          Add staff member
        </Button>
      </header>
      {staff.isError ? <ErrorNotice error={staff.error} /> : null}
      {staff.isPending ? (
        <Skeleton className="h-40" />
      ) : staff.data && staff.data.length <= 1 ? (
        <EmptyState title="It's just you so far">
          Add your reception staff so they can take walk-ins and check players in with their own login.
        </EmptyState>
      ) : null}
      <ul className="flex flex-col gap-3">
        {staff.data?.map((s) => (
          <li key={s.id}>
            <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div className="flex flex-col gap-1">
                <p className="font-semibold">
                  {s.full_name} {s.id === me?.principal.id ? <span className="text-mist">(you)</span> : null}
                </p>
                <p className="text-sm text-mist">
                  {s.email}
                  {s.phone_e164 ? ` · ${s.phone_e164}` : ""}
                </p>
                <p className="text-xs text-mist">{s.last_login_at ? `Last signed in ${formatDateTime(s.last_login_at)}` : "Hasn't signed in yet"}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {s.roles.map((r) => (
                  <Pill key={r} tone="blue">
                    {roleLabel(r)}
                  </Pill>
                ))}
                {!s.is_active ? <Pill tone="warn">Switched off</Pill> : null}
                {s.id !== me?.principal.id ? (
                  <Button variant="secondary" onClick={() => setEditing(s)}>
                    Manage
                  </Button>
                ) : null}
              </div>
            </Card>
          </li>
        ))}
      </ul>
      <AddStaffDialog open={adding} onClose={() => setAdding(false)} />
      {editing ? <ManageStaffDialog staff={editing} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

function RoleSelect({ value, onChange, id }: { value: string; onChange: (v: string) => void; id?: string }) {
  return (
    <>
      <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {ROLES.map((r) => (
          <option key={r.code} value={r.code}>
            {r.label}
          </option>
        ))}
      </Select>
      <p className="text-sm text-mist">{ROLES.find((r) => r.code === value)?.help}</p>
    </>
  );
}

function AddStaffDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ full_name: "", email: "", phone: "", password: "", role: "reception" });
  const save = useMutation({
    mutationFn: () =>
      api<Staff>("/admin/staff", {
        method: "POST",
        audience: "staff",
        body: {
          full_name: form.full_name.trim(),
          email: form.email.trim(),
          phone: form.phone.trim() || null,
          password: form.password,
          roles: [form.role],
        },
      }),
    onSuccess: async (s) => {
      await qc.invalidateQueries({ queryKey: KEY });
      toast({ tone: "ok", title: `${s.full_name} can now sign in`, body: `Share the email and temporary password with them in person.` });
      setForm({ full_name: "", email: "", phone: "", password: "", role: "reception" });
      onClose();
    },
  });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add staff member"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={save.isPending}
            disabled={!form.full_name.trim() || !form.email.trim() || form.password.length < 10}
            onClick={() => save.mutate()}
          >
            Add
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Full name">{(p) => <Input {...p} value={form.full_name} onChange={set("full_name")} autoComplete="off" />}</Field>
        <Field label="Email (their login)">{(p) => <Input {...p} type="email" value={form.email} onChange={set("email")} autoComplete="off" />}</Field>
        <Field label="Mobile (optional)">{(p) => <Input {...p} type="tel" value={form.phone} onChange={set("phone")} autoComplete="off" />}</Field>
        <Field label="Temporary password" hint="At least 10 characters. Tell them in person; you can reset it any time.">
          {(p) => <Input {...p} type="text" value={form.password} onChange={set("password")} autoComplete="new-password" />}
        </Field>
        <Field label="Role">{(p) => <RoleSelect id={p.id} value={form.role} onChange={(role) => setForm({ ...form, role })} />}</Field>
        {save.isError ? <ErrorNotice error={save.error} /> : null}
      </div>
    </Dialog>
  );
}

function ManageStaffDialog({ staff, onClose }: { staff: Staff; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [role, setRole] = useState(staff.roles[0] ?? "reception");
  const [password, setPassword] = useState("");
  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) => api<Staff>(`/admin/staff/${staff.id}`, { method: "PATCH", audience: "staff", body }),
    onSuccess: async (s, body) => {
      await qc.invalidateQueries({ queryKey: KEY });
      const title =
        "password" in body
          ? `New password set for ${s.full_name}. They've been signed out everywhere.`
          : "is_active" in body
            ? s.is_active
              ? `${s.full_name} can sign in again`
              : `${s.full_name} is switched off and signed out`
            : `${s.full_name} is now ${roleLabel(s.roles[0] ?? "")}`;
      toast({ tone: "ok", title });
      onClose();
    },
  });
  return (
    <Dialog open onClose={onClose} title={`Manage ${staff.full_name}`}>
      <div className="flex flex-col gap-6">
        <section className="flex flex-col gap-2">
          <Field label="Role">{(p) => <RoleSelect id={p.id} value={role} onChange={setRole} />}</Field>
          <div>
            <Button variant="secondary" disabled={role === staff.roles[0]} loading={update.isPending} onClick={() => update.mutate({ roles: [role] })}>
              Change role
            </Button>
          </div>
        </section>
        <section className="flex flex-col gap-2">
          <Field label="Reset password" hint="At least 10 characters. They'll be signed out and must use the new one.">
            {(p) => <Input {...p} type="text" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />}
          </Field>
          <div>
            <Button variant="secondary" disabled={password.length < 10} loading={update.isPending} onClick={() => update.mutate({ password })}>
              Set new password
            </Button>
          </div>
        </section>
        <section className="flex flex-col gap-2 border-t border-line pt-4">
          <p className="text-sm text-mist">
            {staff.is_active
              ? "Someone left? Switch their login off. Their past bookings and payments stay on record."
              : "This login is switched off."}
          </p>
          <div>
            <Button variant={staff.is_active ? "danger" : "secondary"} loading={update.isPending} onClick={() => update.mutate({ is_active: !staff.is_active })}>
              {staff.is_active ? "Switch off login" : "Switch login back on"}
            </Button>
          </div>
        </section>
        {update.isError ? <ErrorNotice error={update.error} /> : null}
      </div>
    </Dialog>
  );
}
