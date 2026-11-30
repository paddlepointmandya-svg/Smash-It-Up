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
import { api, can, useSession } from "../lib/api";
import { formatDateTime, formatPaise, rupeesToPaise } from "../lib/format";
import {
  CATEGORY_LABEL,
  MOVEMENT_LABEL,
  type Product,
  useInventorySummary,
  useMovements,
  useProducts,
  useRefreshInventory,
} from "./inventory/data";

type Action = "receive" | "count" | "write-off";

export function StockPage() {
  const session = useSession("staff");
  const canManage = can(session, "inventory.manage");
  const products = useProducts(true);
  const summary = useInventorySummary();
  const [tab, setTab] = useState<"stock" | "history">("stock");
  const [editing, setEditing] = useState<Product | "new" | null>(null);
  const [acting, setActing] = useState<{
    product: Product;
    action: Action;
  } | null>(null);
  const s = summary.data;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="display text-5xl">Stock</h1>
          <p className="text-mist">
            What's on the shelf, what to reorder, and where every unit went.
          </p>
        </div>
        {canManage ? (
          <Button size="lg" onClick={() => setEditing("new")}>
            Add product
          </Button>
        ) : null}
      </header>

      {s ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Stat
            label="Shop sales today"
            value={formatPaise(s.product_sales_paise)}
          />
          <Stat
            label="Rentals today"
            value={formatPaise(s.rental_sales_paise)}
          />
          <Stat
            label="Stock value (at cost)"
            value={formatPaise(s.stock_value_paise)}
          />
          <Stat
            label="Running low"
            value={String(s.low_stock.length)}
            tone={s.low_stock.length ? "text-warn" : undefined}
          />
          <Stat
            label="Written off this month"
            value={formatPaise(
              s.write_offs_this_month.reduce((t, w) => t + w.cost_paise, 0),
            )}
            tone={s.write_offs_this_month.length ? "text-danger" : undefined}
          />
        </div>
      ) : null}
      {s?.low_stock.length ? (
        <Notice
          tone="warn"
          title={`Reorder soon: ${s.low_stock.map((p) => `${p.name} (${p.stock_qty} left)`).join(", ")}`}
        />
      ) : null}
      {s?.write_offs_this_month.length ? (
        <p className="text-sm text-mist">
          Damaged this month:{" "}
          {s.write_offs_this_month
            .map((w) => `${w.quantity} × ${w.name}`)
            .join(", ")}
        </p>
      ) : null}

      <Tabs
        label="Stock"
        value={tab}
        onChange={setTab}
        options={[
          { value: "stock", label: "Products" },
          { value: "history", label: "Stock history" },
        ]}
      />

      {tab === "history" ? (
        <History />
      ) : products.isPending ? (
        <Skeleton className="h-40" />
      ) : products.isError ? (
        <ErrorNotice error={products.error} />
      ) : !products.data.length ? (
        <EmptyState
          title="No products yet"
          action={
            canManage ? (
              <Button onClick={() => setEditing("new")}>
                Add your first product
              </Button>
            ) : null
          }
        >
          Add what you sell at the desk: shuttle tubes, water, energy drinks,
          grips, socks. Enter how many you have now as the opening stock.
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-2">
          {products.data.map((p) => (
            <Card
              as="li"
              key={p.id}
              className={clsx(
                "flex flex-wrap items-center justify-between gap-3 p-4",
                !p.is_active && "opacity-60",
              )}
            >
              <div>
                <p className="font-semibold">
                  {p.name} <span className="text-sm text-mist">· {p.sku}</span>
                </p>
                <p className="text-sm text-mist">
                  {CATEGORY_LABEL[p.category] ?? p.category} · sells at{" "}
                  {formatPaise(p.price_paise)}
                  {p.cost_paise !== null
                    ? ` · costs ${formatPaise(p.cost_paise)}`
                    : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!p.is_active ? <Pill>Not sold</Pill> : null}
                {p.track_stock ? (
                  <span
                    className={clsx(
                      "scoreboard text-3xl",
                      p.stock_qty === 0
                        ? "text-danger"
                        : p.low_stock
                          ? "text-warn"
                          : "text-lime",
                    )}
                  >
                    {p.stock_qty}
                  </span>
                ) : (
                  <Pill>No stock count</Pill>
                )}
                {canManage && p.track_stock ? (
                  <>
                    <Button
                      size="sm"
                      onClick={() =>
                        setActing({ product: p, action: "receive" })
                      }
                    >
                      Stock arrived
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setActing({ product: p, action: "count" })}
                    >
                      Count
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        setActing({ product: p, action: "write-off" })
                      }
                    >
                      Damaged
                    </Button>
                  </>
                ) : null}
                {canManage ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setEditing(p)}
                  >
                    Edit
                  </Button>
                ) : null}
              </div>
            </Card>
          ))}
        </ul>
      )}
      {editing ? (
        <ProductDialog
          product={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {acting ? (
        <StockDialog {...acting} onClose={() => setActing(null)} />
      ) : null}
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: string;
}) {
  return (
    <Card className="flex flex-col gap-1 p-4">
      <span className="text-sm text-mist">{label}</span>
      <span className={clsx("scoreboard text-2xl", tone)}>{value}</span>
    </Card>
  );
}

function History() {
  const movements = useMovements();
  if (movements.isPending) return <Skeleton className="h-40" />;
  if (movements.isError) return <ErrorNotice error={movements.error} />;
  if (!movements.data.length)
    return <p className="text-mist">No stock changes yet.</p>;
  return (
    <ol className="flex flex-col gap-2">
      {movements.data.map((m) => (
        <Card
          as="li"
          key={m.id}
          className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm"
        >
          <span>
            <strong>{m.product_name}</strong> ·{" "}
            {MOVEMENT_LABEL[m.kind] ?? m.kind}
            {m.reason ? ` · ${m.reason}` : ""}
          </span>
          <span className="flex items-center gap-3">
            <span
              className={clsx(
                "font-semibold",
                m.quantity_delta > 0 ? "text-lime" : "text-warn",
              )}
            >
              {m.quantity_delta > 0 ? `+${m.quantity_delta}` : m.quantity_delta}
            </span>
            <span className="text-mist">→ {m.balance_after}</span>
            <span className="text-mist">{formatDateTime(m.created_at)}</span>
          </span>
        </Card>
      ))}
    </ol>
  );
}

function StockDialog({
  product,
  action,
  onClose,
}: {
  product: Product;
  action: Action;
  onClose: () => void;
}) {
  const refresh = useRefreshInventory();
  const toast = useToast();
  const [qty, setQty] = useState(
    action === "count" ? String(product.stock_qty) : "",
  );
  const [cost, setCost] = useState(
    product.cost_paise !== null ? String(product.cost_paise / 100) : "",
  );
  const [reason, setReason] = useState("");
  const n = Number(qty);
  const valid =
    qty !== "" &&
    Number.isInteger(n) &&
    (action === "count" ? n >= 0 : n > 0) &&
    (action !== "write-off" || reason.trim().length >= 2);
  const save = useMutation({
    mutationFn: () =>
      api<Product>(`/admin/products/${product.id}/${action}`, {
        method: "POST",
        audience: "staff",
        body:
          action === "receive"
            ? {
                quantity: n,
                unit_cost_paise: rupeesToPaise(cost),
                note: reason.trim() || null,
              }
            : action === "count"
              ? { counted: n, reason: reason.trim() || null }
              : { quantity: n, reason: reason.trim() },
      }),
    onSuccess: async (p) => {
      await refresh();
      toast({ tone: "ok", title: `${p.name}: ${p.stock_qty} in stock` });
      onClose();
    },
  });
  const title = {
    receive: "Stock arrived",
    count: "Shelf count",
    "write-off": "Damaged or expired",
  }[action];
  const diff = action === "count" && qty !== "" ? n - product.stock_qty : 0;
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${title} · ${product.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!valid}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-mist">System says {product.stock_qty} in stock.</p>
        <Field
          label={
            action === "receive"
              ? "How many arrived?"
              : action === "count"
                ? "How many are on the shelf?"
                : "How many to throw away?"
          }
        >
          {(p) => (
            <Input
              {...p}
              type="number"
              min={0}
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              autoFocus
            />
          )}
        </Field>
        {action === "count" && diff ? (
          <p className={diff < 0 ? "text-warn" : "text-lime"}>
            {diff < 0 ? `${-diff} missing` : `${diff} extra`} — the history will
            record the difference.
          </p>
        ) : null}
        {action === "receive" ? (
          <Field label="Cost per unit ₹ (from the bill)">
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={cost}
                onChange={(e) => setCost(e.target.value)}
              />
            )}
          </Field>
        ) : null}
        <Field
          label={action === "write-off" ? "What happened?" : "Note (optional)"}
        >
          {(p) => (
            <Input
              {...p}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                action === "receive"
                  ? "Supplier bill no."
                  : action === "count"
                    ? "Monthly count"
                    : "Broken feathers, expired…"
              }
            />
          )}
        </Field>
        {save.isError ? <ErrorNotice error={save.error} /> : null}
      </div>
    </Dialog>
  );
}

function ProductDialog({
  product,
  onClose,
}: {
  product: Product | null;
  onClose: () => void;
}) {
  const refresh = useRefreshInventory();
  const [f, setF] = useState({
    name: product?.name ?? "",
    sku: product?.sku ?? "",
    category: product?.category ?? "shuttles",
    price: product ? String(product.price_paise / 100) : "",
    cost: product?.cost_paise != null ? String(product.cost_paise / 100) : "",
    opening: "",
    reorder: product ? String(product.reorder_level) : "5",
    track: product?.track_stock ?? true,
    active: product?.is_active ?? true,
    gst: product ? String(product.gst_rate_bps / 100) : "18",
  });
  const set =
    (k: keyof typeof f) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
      setF({ ...f, [k]: e.target.value });
  const price = rupeesToPaise(f.price);
  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: f.name.trim(),
        sku:
          f.sku.trim() ||
          f.name
            .trim()
            .replace(/[^A-Za-z0-9]+/g, "-")
            .replace(/^-|-$/g, "")
            .slice(0, 32),
        category: f.category,
        price_paise: price,
        cost_paise: rupeesToPaise(f.cost),
        gst_rate_bps: Math.round(Number(f.gst) * 100),
        track_stock: f.track,
        reorder_level: Number(f.reorder) || 0,
      };
      return product
        ? api<Product>(`/admin/products/${product.id}`, {
            method: "PATCH",
            audience: "staff",
            body: { ...body, is_active: f.active },
          })
        : api<Product>("/admin/products", {
            method: "POST",
            audience: "staff",
            body: { ...body, opening_qty: Number(f.opening) || 0 },
          });
    },
    onSuccess: async () => {
      await refresh();
      onClose();
    },
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={product ? `Edit ${product.name}` : "Add product"}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!f.name.trim() || price === null}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Name">
          {(p) => (
            <Input
              {...p}
              value={f.name}
              onChange={set("name")}
              placeholder="Mavis 350 (tube of 6)"
            />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category">
            {(p) => (
              <Select {...p} value={f.category} onChange={set("category")}>
                {Object.entries(CATEGORY_LABEL).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field
            label="Short code"
            hint="Leave empty to make one from the name."
          >
            {(p) => (
              <Input
                {...p}
                value={f.sku}
                onChange={set("sku")}
                placeholder="MAVIS-350"
              />
            )}
          </Field>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Selling price ₹">
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={f.price}
                onChange={set("price")}
              />
            )}
          </Field>
          <Field label="Cost price ₹">
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={f.cost}
                onChange={set("cost")}
              />
            )}
          </Field>
          <Field label="GST %">
            {(p) => (
              <Input
                {...p}
                type="number"
                min={0}
                max={28}
                value={f.gst}
                onChange={set("gst")}
              />
            )}
          </Field>
        </div>
        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            className="size-5 accent-lime"
            checked={f.track}
            onChange={(e) => setF({ ...f, track: e.target.checked })}
          />
          Count stock for this item
        </label>
        {f.track ? (
          <div className="grid grid-cols-2 gap-3">
            {!product ? (
              <Field label="How many do you have now?">
                {(p) => (
                  <Input
                    {...p}
                    type="number"
                    min={0}
                    value={f.opening}
                    onChange={set("opening")}
                  />
                )}
              </Field>
            ) : null}
            <Field label="Warn me when it drops to">
              {(p) => (
                <Input
                  {...p}
                  type="number"
                  min={0}
                  value={f.reorder}
                  onChange={set("reorder")}
                />
              )}
            </Field>
          </div>
        ) : null}
        {product ? (
          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              className="size-5 accent-lime"
              checked={f.active}
              onChange={(e) => setF({ ...f, active: e.target.checked })}
            />
            Show in the Shop
          </label>
        ) : null}
        {save.isError ? <ErrorNotice error={save.error} /> : null}
      </div>
    </Dialog>
  );
}
