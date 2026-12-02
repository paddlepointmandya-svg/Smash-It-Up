import { useMutation } from "@tanstack/react-query";
import { clsx } from "clsx";
import { useState } from "react";
import {
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorNotice,
  Field,
  Input,
  Notice,
  Pill,
  Select,
  Skeleton,
  Tabs,
  useToast,
} from "../design-system";
import { api, can, newIdempotencyKey, useSession } from "../lib/api";
import {
  formatDateTime,
  formatPaise,
  formatTime,
  rupeesToPaise,
} from "../lib/format";
import {
  type Asset,
  EVENT_LABEL,
  KIND_LABEL,
  PAY_METHODS,
  type Rental,
  SERVICE_AFTER_RENTALS,
  STATUS_LABEL,
  STATUS_TONE,
  useAssetHistory,
  useAssets,
  useInventorySummary,
  useOpenRentals,
  useRefreshInventory,
} from "./inventory/data";

const rupees = (paise: number | null | undefined) =>
  paise ? String(paise / 100) : "";

export function EquipmentPage() {
  const session = useSession("staff");
  const [tab, setTab] = useState<"out" | "register">("out");
  const [renting, setRenting] = useState(false);
  const assets = useAssets(true);
  const summary = useInventorySummary(can(session, "inventory.view"));
  const counts = (status: Asset["status"]) =>
    assets.data?.filter((a) => a.status === status).length ?? 0;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="display text-5xl">Equipment</h1>
          <p className="text-mist">
            Paddles, rackets and shoes for rent, plus nets and machines. Every tag, every
            repair, one place.
          </p>
        </div>
        <Button size="lg" onClick={() => setRenting(true)}>
          Rent out
        </Button>
      </header>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat
          label="In store room"
          value={counts("available")}
          tone="text-lime"
        />
        <Stat label="Rented out" value={counts("rented")} />
        <Stat
          label="Damaged"
          value={counts("damaged")}
          tone={counts("damaged") ? "text-danger" : undefined}
        />
        <Stat
          label="In repair"
          value={counts("in_repair")}
          tone={counts("in_repair") ? "text-warn" : undefined}
        />
        {summary.data ? (
          <>
            <Stat
              label="Damaged this month"
              value={summary.data.damaged_this_month}
            />
            <Stat
              label="Repairs this month"
              value={formatPaise(summary.data.repair_cost_this_month_paise)}
            />
          </>
        ) : null}
      </div>

      <Tabs
        label="Equipment"
        value={tab}
        onChange={setTab}
        options={[
          { value: "out", label: `Out now (${counts("rented")})` },
          { value: "register", label: "Store room register" },
        ]}
      />
      {tab === "out" ? (
        <OutNow onRent={() => setRenting(true)} />
      ) : (
        <Register />
      )}
      {renting ? <RentDialog onClose={() => setRenting(false)} /> : null}
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number | string;
  tone?: string;
}) {
  return (
    <Card className="flex flex-col gap-1 p-4">
      <span className="text-sm text-mist">{label}</span>
      <span className={clsx("scoreboard text-3xl", tone)}>{value}</span>
    </Card>
  );
}

// --- out now --------------------------------------------------------------------------------------------
function OutNow({ onRent }: { onRent: () => void }) {
  const rentals = useOpenRentals();
  const [returning, setReturning] = useState<Rental | null>(null);
  if (rentals.isPending) return <Skeleton className="h-40" />;
  if (rentals.isError) return <ErrorNotice error={rentals.error} />;
  if (!rentals.data.length)
    return (
      <EmptyState
        title="Nothing is rented out"
        action={<Button onClick={onRent}>Rent out</Button>}
      >
        When a player borrows a paddle or shoes, it shows here until it comes
        back.
      </EmptyState>
    );
  return (
    <ul className="flex flex-col gap-2">
      {rentals.data.map((r) => (
        <Card
          as="li"
          key={r.id}
          className={clsx(
            "flex flex-wrap items-center justify-between gap-3 p-4",
            r.overdue && "border-danger/60",
          )}
        >
          <div>
            <p className="font-semibold">
              {r.asset.code} · {r.asset.name}
            </p>
            <p className="text-sm text-mist">
              {r.renter_name} · out since {formatTime(r.out_at)}
              {r.due_at ? ` · back by ${formatTime(r.due_at)}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {r.overdue ? <Pill tone="danger">Overdue</Pill> : null}
            {r.deposit_status === "held" ? (
              <Pill tone="blue">
                Deposit {formatPaise(r.deposit_paise)} ({r.deposit_method})
              </Pill>
            ) : null}
            {r.balance_due_paise > 0 ? (
              <Pill tone="warn">{formatPaise(r.balance_due_paise)} unpaid</Pill>
            ) : (
              <Pill tone="ok">Paid</Pill>
            )}
            <Button onClick={() => setReturning(r)}>Take back</Button>
          </div>
        </Card>
      ))}
      {returning ? (
        <ReturnDialog rental={returning} onClose={() => setReturning(null)} />
      ) : null}
    </ul>
  );
}

function RentDialog({ onClose }: { onClose: () => void }) {
  const session = useSession("staff");
  const assets = useAssets();
  const refresh = useRefreshInventory();
  const toast = useToast();
  const available = (assets.data ?? []).filter(
    (a) => a.for_rent && a.status === "available",
  );
  const [assetId, setAssetId] = useState("");
  const asset = available.find((a) => a.id === assetId) ?? available[0];
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [deposit, setDeposit] = useState<string | null>(null);
  const [depositMethod, setDepositMethod] = useState("cash");
  const [payNow, setPayNow] = useState<string>("cash");
  const [key] = useState(newIdempotencyKey);
  const depositPaise =
    deposit === null
      ? (asset?.deposit_paise ?? 0)
      : (rupeesToPaise(deposit) ?? 0);
  const save = useMutation({
    mutationFn: () =>
      api<Rental>("/admin/rentals", {
        method: "POST",
        audience: "staff",
        idempotencyKey: key,
        body: {
          asset_id: asset!.id,
          renter_name: name.trim(),
          phone: phone.trim() || null,
          deposit_paise: depositPaise,
          deposit_method: depositPaise ? depositMethod : null,
          payment_method: payNow === "later" ? null : payNow,
        },
      }),
    onSuccess: async (r) => {
      await refresh();
      toast({
        tone: "ok",
        title: `${r.asset.code} out to ${r.renter_name}`,
        body: r.deposit_paise
          ? `Deposit ${formatPaise(r.deposit_paise)} held.`
          : undefined,
      });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title="Rent out"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!asset || !name.trim()}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            Hand over{asset ? ` ${asset.code}` : ""}
          </Button>
        </>
      }
    >
      {assets.isPending ? (
        <Skeleton className="h-32" />
      ) : !available.length ? (
        <Notice title="Nothing available to rent">
          Everything is out, damaged or in repair. Check the store room
          register.
        </Notice>
      ) : (
        <div className="flex flex-col gap-4">
          <Field label="Item">
            {(p) => (
              <Select
                {...p}
                value={asset?.id ?? ""}
                onChange={(e) => (setAssetId(e.target.value), setDeposit(null))}
              >
                {available.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} · {a.name} · {formatPaise(a.rate_paise)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Player name">
              {(p) => (
                <Input
                  {...p}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              )}
            </Field>
            <Field label="Mobile (optional)">
              {(p) => (
                <Input
                  {...p}
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              )}
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Deposit ₹"
              hint="0 for regulars. Comes back when the item does."
            >
              {(p) => (
                <Input
                  {...p}
                  inputMode="decimal"
                  value={deposit ?? rupees(asset?.deposit_paise)}
                  onChange={(e) => setDeposit(e.target.value)}
                />
              )}
            </Field>
            {depositPaise ? (
              <Field label="Deposit taken by">
                {(p) => (
                  <Select
                    {...p}
                    value={depositMethod}
                    onChange={(e) => setDepositMethod(e.target.value)}
                  >
                    {PAY_METHODS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            ) : null}
          </div>
          <Field
            label={`Rental fee ${asset ? formatPaise(asset.rate_paise) : ""}`}
          >
            {() => (
              <Tabs
                label="Rental fee paid by"
                value={payNow}
                onChange={setPayNow}
                options={[
                  ...(can(session, "payments.collect")
                    ? PAY_METHODS.map((m) => ({
                        value: m.value as string,
                        label: m.label,
                      }))
                    : []),
                  {
                    value: "later",
                    label: depositPaise ? "From deposit" : "Pay later",
                  },
                ]}
              />
            )}
          </Field>
          {save.isError ? <ErrorNotice error={save.error} /> : null}
        </div>
      )}
    </Dialog>
  );
}

function ReturnDialog({
  rental,
  onClose,
}: {
  rental: Rental;
  onClose: () => void;
}) {
  const refresh = useRefreshInventory();
  const toast = useToast();
  const [condition, setCondition] = useState<"ok" | "damaged" | "lost">("ok");
  const [charge, setCharge] = useState("");
  const [note, setNote] = useState("");
  const chargePaise = rupeesToPaise(charge) ?? 0;
  const owed = rental.balance_due_paise + chargePaise;
  const fromDeposit =
    rental.deposit_status === "held" ? Math.min(rental.deposit_paise, owed) : 0;
  const stillOwed = owed - fromDeposit;
  const back =
    rental.deposit_status === "held" ? rental.deposit_paise - fromDeposit : 0;
  const save = useMutation({
    mutationFn: (payment_method: string | null) =>
      api<Rental>(`/admin/rentals/${rental.id}/return`, {
        method: "POST",
        audience: "staff",
        body: {
          condition,
          extra_charge_paise: chargePaise,
          note: note.trim() || null,
          payment_method,
        },
      }),
    onSuccess: async (r) => {
      await refresh();
      toast({
        tone: "ok",
        title: `${r.asset.code} is back`,
        body: r.deposit_back_paise
          ? `Give back ${formatPaise(r.deposit_back_paise)} deposit (${r.deposit_method}).`
          : undefined,
      });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Take back ${rental.asset.code} from ${rental.renter_name}`}
    >
      <div className="flex flex-col gap-4">
        <Tabs
          label="Condition"
          value={condition}
          onChange={setCondition}
          options={[
            { value: "ok", label: "Fine" },
            { value: "damaged", label: "Damaged" },
            { value: "lost", label: "Lost" },
          ]}
        />
        {condition !== "ok" || charge ? (
          <>
            <Field
              label={
                condition === "ok"
                  ? "Late charge ₹"
                  : condition === "damaged"
                    ? "Damage charge ₹ (0 if you won't charge)"
                    : "Charge for the lost item ₹"
              }
            >
              {(p) => (
                <Input
                  {...p}
                  inputMode="decimal"
                  value={charge}
                  onChange={(e) => setCharge(e.target.value)}
                />
              )}
            </Field>
            <Field label="What happened?">
              {(p) => (
                <Input
                  {...p}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="String snapped, frame cracked…"
                />
              )}
            </Field>
          </>
        ) : (
          <button
            type="button"
            className="self-start text-sm text-mist underline"
            onClick={() => setCharge("0")}
          >
            Add a late charge
          </button>
        )}
        <Card className="flex flex-col gap-1 p-3 text-sm">
          {fromDeposit ? (
            <p>Taken from deposit: {formatPaise(fromDeposit)}</p>
          ) : null}
          {rental.deposit_status === "held" ? (
            <p className="font-semibold text-lime">
              Give back: {formatPaise(back)}
            </p>
          ) : null}
          {stillOwed ? (
            <p className="font-semibold text-warn">
              Still to collect: {formatPaise(stillOwed)}
            </p>
          ) : (
            <p>Nothing more to collect.</p>
          )}
        </Card>
        {condition === "damaged" ? (
          <p className="text-sm text-mist">
            The item goes to "Damaged" in the register until it's repaired.
          </p>
        ) : null}
        {condition === "lost" ? (
          <p className="text-sm text-mist">
            The item is retired from the register.
          </p>
        ) : null}
        {stillOwed ? (
          <div className="grid grid-cols-3 gap-2">
            {PAY_METHODS.map((m) => (
              <Button
                key={m.value}
                loading={save.isPending && save.variables === m.value}
                onClick={() => save.mutate(m.value)}
              >
                Paid {m.label}
              </Button>
            ))}
          </div>
        ) : null}
        <Button
          variant={stillOwed ? "secondary" : "primary"}
          loading={save.isPending && save.variables === null}
          onClick={() => save.mutate(null)}
        >
          {stillOwed ? "Take back, collect later" : "Take back"}
        </Button>
        {save.isError ? <ErrorNotice error={save.error} /> : null}
      </div>
    </Dialog>
  );
}

// --- store room register --------------------------------------------------------------------------------
function Register() {
  const session = useSession("staff");
  const assets = useAssets(true);
  const [filter, setFilter] = useState<Asset["status"] | "all">("all");
  const [managing, setManaging] = useState<Asset | null>(null);
  const [adding, setAdding] = useState<"one" | "batch" | null>(null);
  const canManage = can(session, "inventory.manage");
  if (assets.isPending) return <Skeleton className="h-40" />;
  if (assets.isError) return <ErrorNotice error={assets.error} />;
  const shown = assets.data.filter((a) =>
    filter === "all" ? a.status !== "retired" : a.status === filter,
  );
  const groups = Object.entries(
    shown.reduce<Record<string, Asset[]>>(
      (g, a) => ((g[a.kind] ??= []).push(a), g),
      {},
    ),
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(
            [
              "all",
              "available",
              "rented",
              "damaged",
              "in_repair",
              "retired",
            ] as const
          ).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setFilter(s)}
              className={clsx(
                "rounded-full border px-3 py-1 text-sm",
                filter === s
                  ? "border-lime text-lime"
                  : "border-line text-mist",
              )}
            >
              {s === "all" ? "All in use" : STATUS_LABEL[s]}
            </button>
          ))}
        </div>
        {canManage ? (
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setAdding("one")}>
              Add one item
            </Button>
            <Button onClick={() => setAdding("batch")}>Add a batch</Button>
          </div>
        ) : null}
      </div>
      {!assets.data.length ? (
        <EmptyState title="Your register is empty">
          Tag every paddle, racket, pair of shoes, net and machine (P-01, P-02…) and add
          them here. Use “Add a batch” to add 10 paddles at once.
        </EmptyState>
      ) : !shown.length ? (
        <p className="text-mist">Nothing here.</p>
      ) : (
        groups.map(([kind, items]) => (
          <section key={kind} className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-mist">
              {KIND_LABEL[kind] ?? kind} · {items.length}
            </h2>
            <ul className="flex flex-col gap-2">
              {items.map((a) => {
                // Paddles need a grip check, rackets a restring; both are "due for service".
                const due =
                  (a.kind === "paddle" || a.kind === "racket") &&
                  a.rentals_since_service >= SERVICE_AFTER_RENTALS;
                return (
                  <Card
                    as="li"
                    key={a.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-3"
                  >
                    <div>
                      <p className="font-semibold">
                        {a.code} · {a.name}
                      </p>
                      <p className="text-sm text-mist">
                        {a.for_rent
                          ? `${formatPaise(a.rate_paise)} per rental · rented ${a.times_rented}×`
                          : "Venue equipment (not for rent)"}
                        {a.notes ? ` · ${a.notes}` : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {due ? (
                        <Pill tone="warn">
                          Due for service ({a.rentals_since_service} rentals)
                        </Pill>
                      ) : null}
                      <Pill tone={STATUS_TONE[a.status]}>
                        {STATUS_LABEL[a.status]}
                      </Pill>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setManaging(a)}
                      >
                        Manage
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </ul>
          </section>
        ))
      )}
      {managing ? (
        <ManageAsset
          asset={assets.data.find((a) => a.id === managing.id) ?? managing}
          onClose={() => setManaging(null)}
        />
      ) : null}
      {adding ? (
        <AddAssets batch={adding === "batch"} onClose={() => setAdding(null)} />
      ) : null}
    </div>
  );
}

const ACTIONS: {
  action: string;
  label: string;
  from: Asset["status"][];
  cost?: boolean;
  manage: boolean;
}[] = [
  {
    action: "damaged",
    label: "Report damage",
    from: ["available"],
    manage: false,
  },
  {
    action: "sent_for_repair",
    label: "Send for repair",
    from: ["available", "damaged"],
    manage: true,
  },
  {
    action: "repaired",
    label: "Repaired, back in store",
    from: ["damaged", "in_repair"],
    cost: true,
    manage: true,
  },
  {
    action: "restrung",
    label: "Restrung",
    from: ["available", "damaged", "in_repair"],
    cost: true,
    manage: true,
  },
  {
    action: "retired",
    label: "Retire (throw away)",
    from: ["available", "damaged", "in_repair"],
    manage: true,
  },
  {
    action: "back_in_service",
    label: "Bring back into use",
    from: ["retired"],
    manage: true,
  },
];

function ManageAsset({
  asset,
  onClose,
}: {
  asset: Asset;
  onClose: () => void;
}) {
  const session = useSession("staff");
  const history = useAssetHistory(asset.id);
  const refresh = useRefreshInventory();
  const [note, setNote] = useState("");
  const [cost, setCost] = useState("");
  const [editing, setEditing] = useState(false);
  const act = useMutation({
    mutationFn: (action: string) =>
      api<Asset>(`/admin/rental-assets/${asset.id}/actions`, {
        method: "POST",
        audience: "staff",
        body: {
          action,
          note: note.trim() || null,
          cost_paise: rupeesToPaise(cost),
        },
      }),
    onSuccess: async () => {
      setNote("");
      setCost("");
      await refresh();
    },
  });
  const available = ACTIONS.filter(
    (a) =>
      a.from.includes(asset.status) &&
      (!a.manage || can(session, "inventory.manage")),
  );
  if (editing)
    return <AddAssets existing={asset} onClose={() => setEditing(false)} />;
  return (
    <Dialog open onClose={onClose} title={`${asset.code} · ${asset.name}`} wide>
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-2">
          <Pill tone={STATUS_TONE[asset.status]}>
            {STATUS_LABEL[asset.status]}
          </Pill>
          {asset.for_rent ? (
            <Pill>
              Rented {asset.times_rented}× · {asset.rentals_since_service} since
              last service
            </Pill>
          ) : (
            <Pill>Not for rent</Pill>
          )}
          {asset.purchase_cost_paise ? (
            <Pill>Bought for {formatPaise(asset.purchase_cost_paise)}</Pill>
          ) : null}
          {can(session, "inventory.manage") ? (
            <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
              Edit details
            </Button>
          ) : null}
        </div>
        {asset.status === "rented" ? (
          <Notice tone="blue" title="This item is rented out">
            Take it back from the “Out now” tab first.
          </Notice>
        ) : (
          <section className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Note">
                {(p) => (
                  <Input
                    {...p}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="BG65 @ 24 lbs, grip replaced…"
                  />
                )}
              </Field>
              <Field label="Cost ₹ (repairs, restringing, grips)">
                {(p) => (
                  <Input
                    {...p}
                    inputMode="decimal"
                    value={cost}
                    onChange={(e) => setCost(e.target.value)}
                  />
                )}
              </Field>
            </div>
            <div className="flex flex-wrap gap-2">
              {available.map((a) => (
                <Button
                  key={a.action}
                  variant={
                    a.action === "damaged" || a.action === "retired"
                      ? "danger"
                      : "secondary"
                  }
                  loading={act.isPending && act.variables === a.action}
                  onClick={() => act.mutate(a.action)}
                >
                  {a.label}
                </Button>
              ))}
              <Button
                variant="ghost"
                disabled={!note.trim()}
                loading={act.isPending && act.variables === "note"}
                onClick={() => act.mutate("note")}
              >
                Add note only
              </Button>
            </div>
          </section>
        )}
        {act.isError ? <ErrorNotice error={act.error} /> : null}
        <section className="flex flex-col gap-2">
          <h3 className="font-semibold">History</h3>
          {history.isPending ? (
            <Skeleton className="h-20" />
          ) : (
            <ol className="flex flex-col gap-2 text-sm">
              {history.data?.map((e) => (
                <li
                  key={e.id}
                  className="flex justify-between gap-3 border-b border-line pb-2"
                >
                  <span>
                    <strong>{EVENT_LABEL[e.kind] ?? e.kind}</strong>
                    {e.note ? ` · ${e.note}` : ""}
                    {e.cost_paise ? ` · ${formatPaise(e.cost_paise)}` : ""}
                  </span>
                  <span className="shrink-0 text-mist">
                    {formatDateTime(e.created_at)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </Dialog>
  );
}

function AddAssets({
  batch,
  existing,
  onClose,
}: {
  batch?: boolean;
  existing?: Asset;
  onClose: () => void;
}) {
  const refresh = useRefreshInventory();
  const toast = useToast();
  const [f, setF] = useState({
    code: existing?.code ?? "",
    prefix: "R-",
    start: "1",
    count: "10",
    name: existing?.name ?? "",
    kind: existing?.kind ?? "paddle",
    rate: rupees(existing?.rate_paise) || (existing ? "0" : "50"),
    deposit: rupees(existing?.deposit_paise) || (existing ? "0" : "500"),
    cost: rupees(existing?.purchase_cost_paise),
    for_rent: existing?.for_rent ?? true,
    notes: existing?.notes ?? "",
  });
  const set =
    (k: keyof typeof f) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setF({ ...f, [k]: e.target.value });
  const common = {
    name: f.name.trim(),
    kind: f.kind,
    rate_paise: f.for_rent ? (rupeesToPaise(f.rate) ?? 0) : 0,
    deposit_paise: f.for_rent ? (rupeesToPaise(f.deposit) ?? 0) : 0,
    purchase_cost_paise: rupeesToPaise(f.cost),
    for_rent: f.for_rent,
  };
  const save = useMutation({
    mutationFn: (): Promise<Asset | Asset[]> =>
      existing
        ? api<Asset>(`/admin/rental-assets/${existing.id}`, {
            method: "PATCH",
            audience: "staff",
            body: { ...common, code: f.code, notes: f.notes || null },
          })
        : batch
          ? api<Asset[]>("/admin/rental-assets/bulk", {
              method: "POST",
              audience: "staff",
              body: {
                ...common,
                prefix: f.prefix,
                start: Number(f.start),
                count: Number(f.count),
              },
            })
          : api<Asset>("/admin/rental-assets", {
              method: "POST",
              audience: "staff",
              body: { ...common, code: f.code, notes: f.notes || null },
            }),
    onSuccess: async (r) => {
      await refresh();
      toast({
        tone: "ok",
        title: Array.isArray(r)
          ? `${r.length} items added (${r[0]?.code} to ${r[r.length - 1]?.code})`
          : existing
            ? "Saved"
            : `${r.code} added`,
      });
      onClose();
    },
  });
  const width = Math.max(
    2,
    String(Number(f.start) + Number(f.count) - 1).length,
  );
  const preview = `${f.prefix.toUpperCase()}${String(Number(f.start) || 0).padStart(width, "0")} … ${f.prefix.toUpperCase()}${String(Number(f.start) + Number(f.count) - 1).padStart(width, "0")}`;
  return (
    <Dialog
      open
      onClose={onClose}
      title={
        existing
          ? `Edit ${existing.code}`
          : batch
            ? "Add a batch"
            : "Add one item"
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!f.name.trim() || (!batch && !f.code.trim())}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {existing ? "Save" : batch ? `Add ${f.count}` : "Add"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="What is it?">
            {(p) => (
              <Input
                {...p}
                value={f.name}
                onChange={set("name")}
                placeholder="Yonex Nanoflare 001"
              />
            )}
          </Field>
          <Field label="Type">
            {(p) => (
              <Select {...p} value={f.kind} onChange={set("kind")}>
                {Object.entries(KIND_LABEL).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        {batch ? (
          <div className="grid grid-cols-3 gap-3">
            <Field label="Tag prefix">
              {(p) => (
                <Input {...p} value={f.prefix} onChange={set("prefix")} />
              )}
            </Field>
            <Field label="Start at">
              {(p) => (
                <Input
                  {...p}
                  type="number"
                  min={0}
                  value={f.start}
                  onChange={set("start")}
                />
              )}
            </Field>
            <Field label="How many">
              {(p) => (
                <Input
                  {...p}
                  type="number"
                  min={1}
                  max={200}
                  value={f.count}
                  onChange={set("count")}
                />
              )}
            </Field>
            <p className="col-span-3 text-sm text-mist">
              Tags: {preview}. Write these on the items.
            </p>
          </div>
        ) : (
          <Field label="Tag (written on the item)">
            {(p) => (
              <Input
                {...p}
                value={f.code}
                onChange={set("code")}
                placeholder="R-11"
              />
            )}
          </Field>
        )}
        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            className="size-5 accent-lime"
            checked={f.for_rent}
            onChange={(e) => setF({ ...f, for_rent: e.target.checked })}
          />
          Players can rent this
        </label>
        {f.for_rent ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Rental fee ₹">
              {(p) => (
                <Input
                  {...p}
                  inputMode="decimal"
                  value={f.rate}
                  onChange={set("rate")}
                />
              )}
            </Field>
            <Field label="Usual deposit ₹">
              {(p) => (
                <Input
                  {...p}
                  inputMode="decimal"
                  value={f.deposit}
                  onChange={set("deposit")}
                />
              )}
            </Field>
          </div>
        ) : null}
        <Field label="Bought for ₹ each (optional)">
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              value={f.cost}
              onChange={set("cost")}
            />
          )}
        </Field>
        {!batch ? (
          <Field label="Notes (optional)">
            {(p) => <Input {...p} value={f.notes} onChange={set("notes")} />}
          </Field>
        ) : null}
        {save.isError ? <ErrorNotice error={save.error} /> : null}
      </div>
    </Dialog>
  );
}
