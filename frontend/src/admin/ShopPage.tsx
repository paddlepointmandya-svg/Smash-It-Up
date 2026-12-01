import { useMutation } from "@tanstack/react-query";
import { clsx } from "clsx";
import { Minus, Plus, ShoppingBag, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import {
  Button,
  Card,
  Dialog,
  EmptyState,
  ErrorNotice,
  Field,
  Input,
  Pill,
  Skeleton,
  Tabs,
  useToast,
} from "../design-system";
import { api, can, newIdempotencyKey, useSession } from "../lib/api";
import { formatPaise, formatTime, ymdIST } from "../lib/format";
import {
  CATEGORY_LABEL,
  type CounterSale,
  PAY_METHODS,
  type Product,
  useCounterSales,
  useProducts,
  useRefreshInventory,
} from "./inventory/data";

type Cart = Record<string, number>;

export function ShopPage() {
  const [tab, setTab] = useState<"sell" | "today">("sell");
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="display text-5xl">Shop</h1>
          <p className="text-mist">
            Sell shuttles, drinks and accessories at the desk. Stock updates by
            itself.
          </p>
        </div>
        <Tabs
          label="Shop"
          value={tab}
          onChange={setTab}
          options={[
            { value: "sell", label: "Sell" },
            { value: "today", label: "Today's sales" },
          ]}
        />
      </header>
      {tab === "sell" ? (
        <SellPanel onSold={() => setTab("today")} />
      ) : (
        <TodaySales />
      )}
    </div>
  );
}

function SellPanel({ onSold }: { onSold: () => void }) {
  const session = useSession("staff");
  const products = useProducts();
  const refresh = useRefreshInventory();
  const toast = useToast();
  const [cart, setCart] = useState<Cart>({});
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [key, setKey] = useState(newIdempotencyKey);
  const byId = useMemo(
    () => new Map((products.data ?? []).map((p) => [p.id, p])),
    [products.data],
  );
  const lines = Object.entries(cart).filter(([, q]) => q > 0);
  const total = lines.reduce(
    (s, [id, q]) => s + (byId.get(id)?.price_paise ?? 0) * q,
    0,
  );

  const add = (p: Product, delta: number) =>
    setCart((c) => {
      const next = Math.max(0, (c[p.id] ?? 0) + delta);
      if (p.track_stock && next > p.stock_qty) return c;
      return { ...c, [p.id]: next };
    });

  const sell = useMutation({
    mutationFn: (payment_method: string | null) =>
      api<CounterSale>("/admin/pos/sales", {
        method: "POST",
        audience: "staff",
        idempotencyKey: key,
        body: {
          lines: lines.map(([product_id, quantity]) => ({
            product_id,
            quantity,
          })),
          phone: phone.trim() || null,
          name: name.trim() || null,
          payment_method,
        },
      }),
    onSuccess: async (sale, method) => {
      await refresh();
      toast({
        tone: "ok",
        title: method
          ? `${sale.number} · ${formatPaise(sale.total_paise)} paid by ${method.toUpperCase()}`
          : `${sale.number} saved · ${formatPaise(sale.total_paise)} to collect`,
      });
      setCart({});
      setPhone("");
      setName("");
      setKey(newIdempotencyKey());
      if (!method) onSold();
    },
  });

  if (products.isPending) return <Skeleton className="h-64" />;
  if (products.isError) return <ErrorNotice error={products.error} />;
  if (!products.data.length) {
    return (
      <EmptyState
        title="Nothing to sell yet"
        action={
          can(session, "inventory.manage") ? (
            <Link to="/admin/stock" className="underline">
              Add your first products in Stock
            </Link>
          ) : null
        }
      >
        Ask the owner or manager to add products (shuttles, water, grips…) in
        Stock.
      </EmptyState>
    );
  }
  const groups = Object.entries(
    products.data.reduce<Record<string, Product[]>>(
      (g, p) => ((g[p.category] ??= []).push(p), g),
      {},
    ),
  );

  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_24rem]">
      <div className="flex flex-col gap-5">
        {groups.map(([cat, items]) => (
          <section key={cat} className="flex flex-col gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-mist">
              {CATEGORY_LABEL[cat] ?? cat}
            </h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {items.map((p) => {
                const out =
                  p.track_stock && p.stock_qty - (cart[p.id] ?? 0) <= 0;
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={out}
                    onClick={() => add(p, 1)}
                    className={clsx(
                      "flex min-h-24 flex-col items-start justify-between gap-2 rounded-xl border p-3 text-left transition",
                      out
                        ? "cursor-not-allowed border-line opacity-40"
                        : "border-line bg-court hover:border-lime",
                      cart[p.id] && "border-lime",
                    )}
                  >
                    <span className="font-semibold leading-tight">
                      {p.name}
                    </span>
                    <span className="flex w-full items-end justify-between gap-2">
                      <span className="scoreboard text-xl text-lime">
                        {formatPaise(p.price_paise)}
                      </span>
                      <span
                        className={clsx(
                          "text-xs",
                          p.low_stock ? "text-warn" : "text-mist",
                        )}
                      >
                        {p.track_stock
                          ? out
                            ? "Sold out"
                            : `${p.stock_qty - (cart[p.id] ?? 0)} left`
                          : ""}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      <Card className="flex h-fit flex-col gap-4 p-5 xl:sticky xl:top-4">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <ShoppingBag size={18} /> Bill
        </h2>
        {lines.length === 0 ? (
          <p className="text-mist">Tap items on the left to add them.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {lines.map(([id, q]) => {
              const p = byId.get(id);
              if (!p) return null;
              return (
                <li
                  key={id}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="min-w-0 flex-1 truncate">{p.name}</span>
                  <span className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`One less ${p.name}`}
                      onClick={() => add(p, -1)}
                    >
                      {q === 1 ? <Trash2 size={14} /> : <Minus size={14} />}
                    </Button>
                    <span className="w-6 text-center font-semibold">{q}</span>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`One more ${p.name}`}
                      onClick={() => add(p, 1)}
                    >
                      <Plus size={14} />
                    </Button>
                  </span>
                  <span className="w-16 text-right">
                    {formatPaise(p.price_paise * q)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex items-baseline justify-between border-t border-line pt-3">
          <span className="text-mist">Total (incl. GST)</span>
          <span className="scoreboard text-3xl text-lime">
            {formatPaise(total)}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2">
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
          <Field label="Name (optional)">
            {(p) => (
              <Input
                {...p}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>
        </div>
        {can(session, "payments.collect") ? (
          <div className="grid grid-cols-3 gap-2">
            {PAY_METHODS.map((m) => (
              <Button
                key={m.value}
                size="lg"
                disabled={!lines.length}
                loading={sell.isPending && sell.variables === m.value}
                onClick={() => sell.mutate(m.value)}
              >
                {m.label}
              </Button>
            ))}
          </div>
        ) : null}
        <Button
          variant="secondary"
          disabled={!lines.length}
          loading={sell.isPending && sell.variables === null}
          onClick={() => sell.mutate(null)}
        >
          Pay later (add to unpaid)
        </Button>
        {sell.isError ? <ErrorNotice error={sell.error} /> : null}
      </Card>
    </div>
  );
}

function TodaySales() {
  const session = useSession("staff");
  const sales = useCounterSales(ymdIST());
  const [collect, setCollect] = useState<CounterSale | null>(null);
  const [ret, setRet] = useState<CounterSale | null>(null);
  if (sales.isPending) return <Skeleton className="h-40" />;
  if (sales.isError) return <ErrorNotice error={sales.error} />;
  if (!sales.data.length)
    return (
      <EmptyState title="No sales yet today">
        Sales from the Sell tab appear here.
      </EmptyState>
    );
  const paidTotal = sales.data.reduce(
    (s, x) => s + x.paid_paise - x.refunded_paise,
    0,
  );
  return (
    <div className="flex flex-col gap-3">
      <p className="text-mist">
        {sales.data.length} sales · {formatPaise(paidTotal)} collected
      </p>
      <ul className="flex flex-col gap-2">
        {sales.data.map((s) => (
          <Card
            as="li"
            key={s.id}
            className="flex flex-wrap items-center justify-between gap-3 p-4"
          >
            <div className="min-w-0">
              <p className="font-semibold">
                {s.number} · {formatTime(s.created_at)}{" "}
                {s.customer_name ? (
                  <span className="text-mist">· {s.customer_name}</span>
                ) : null}
              </p>
              <p className="text-sm text-mist">
                {s.lines
                  .map((l) => `${l.quantity} × ${l.description}`)
                  .join(", ")}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="scoreboard text-2xl">
                {formatPaise(s.total_paise)}
              </span>
              {s.balance_due_paise > 0 ? (
                <Pill tone="warn">{formatPaise(s.balance_due_paise)} due</Pill>
              ) : (
                <Pill tone="ok">Paid</Pill>
              )}
              {s.balance_due_paise > 0 && can(session, "payments.collect") ? (
                <Button size="sm" onClick={() => setCollect(s)}>
                  Collect
                </Button>
              ) : null}
              {Object.keys(s.returnable).length &&
              can(session, "payments.refund") ? (
                <Button size="sm" variant="ghost" onClick={() => setRet(s)}>
                  Return
                </Button>
              ) : null}
            </div>
          </Card>
        ))}
      </ul>
      {collect ? (
        <CollectDialog sale={collect} onClose={() => setCollect(null)} />
      ) : null}
      {ret ? <ReturnDialog sale={ret} onClose={() => setRet(null)} /> : null}
    </div>
  );
}

export function CollectDialog({
  sale,
  onClose,
}: {
  sale: CounterSale;
  onClose: () => void;
}) {
  const refresh = useRefreshInventory();
  const [key] = useState(newIdempotencyKey);
  const pay = useMutation({
    mutationFn: (method: string) =>
      api<CounterSale>(`/admin/pos/sales/${sale.id}/payments`, {
        method: "POST",
        audience: "staff",
        idempotencyKey: key,
        body: { method },
      }),
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Collect ${formatPaise(sale.balance_due_paise)} · ${sale.number}`}
    >
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-3 gap-2">
          {PAY_METHODS.map((m) => (
            <Button
              key={m.value}
              size="lg"
              loading={pay.isPending && pay.variables === m.value}
              onClick={() => pay.mutate(m.value)}
            >
              {m.label}
            </Button>
          ))}
        </div>
        {pay.isError ? <ErrorNotice error={pay.error} /> : null}
      </div>
    </Dialog>
  );
}

function ReturnDialog({
  sale,
  onClose,
}: {
  sale: CounterSale;
  onClose: () => void;
}) {
  const refresh = useRefreshInventory();
  const toast = useToast();
  const returnable = Object.entries(sale.returnable);
  const names = new Map(
    sale.lines
      .filter((l) => l.kind === "product")
      .map((l) => [l.product_id, l]),
  );
  const [qty, setQty] = useState<Record<string, number>>({});
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState("cash");
  const chosen = Object.entries(qty).filter(([, q]) => q > 0);
  const refundEstimate = chosen.reduce(
    (s, [id, q]) => s + (names.get(id)?.unit_price_paise ?? 0) * q,
    0,
  );
  const save = useMutation({
    mutationFn: () =>
      api<CounterSale>(`/admin/pos/sales/${sale.id}/returns`, {
        method: "POST",
        audience: "staff",
        body: {
          lines: chosen.map(([product_id, quantity]) => ({
            product_id,
            quantity,
          })),
          reason: reason.trim(),
          refund_method: method,
        },
      }),
    onSuccess: async (s) => {
      await refresh();
      toast({
        tone: "ok",
        title: `Items back in stock · ${s.number}`,
        body: s.refunded_paise
          ? `Give back ${formatPaise(refundEstimate)} by ${method.toUpperCase()}.`
          : undefined,
      });
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Return items · ${sale.number}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!chosen.length || reason.trim().length < 2}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            Return
            {refundEstimate && sale.paid_paise
              ? ` · refund up to ${formatPaise(refundEstimate)}`
              : ""}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {returnable.map(([id, max]) => (
          <div key={id} className="flex items-center justify-between gap-3">
            <span>{names.get(id)?.description ?? "Item"}</span>
            <Input
              className="w-20"
              type="number"
              min={0}
              max={max}
              aria-label={`How many ${names.get(id)?.description ?? "items"} to return`}
              value={qty[id] ?? 0}
              onChange={(e) =>
                setQty({
                  ...qty,
                  [id]: Math.min(max, Math.max(0, Number(e.target.value))),
                })
              }
            />
          </div>
        ))}
        <Field label="Why?">
          {(p) => (
            <Input
              {...p}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Wrong speed, damaged…"
            />
          )}
        </Field>
        {sale.paid_paise ? (
          <Tabs
            label="Refund by"
            value={method}
            onChange={setMethod}
            options={PAY_METHODS.map((m) => ({
              value: m.value,
              label: m.label,
            }))}
          />
        ) : null}
        {save.isError ? <ErrorNotice error={save.error} /> : null}
      </div>
    </Dialog>
  );
}
