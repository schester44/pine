// Undo/redo for budget edits.
//
// Every user action runs inside `record()`. The action declares which rows it is about to touch
// (`r.track(...)`) before it touches them; `record` snapshots those rows before and after the
// action and stores the pair as one ChangeSet. Undo writes the `before` snapshots back, redo writes
// the `after` snapshots. A missing snapshot means "row did not exist", so undoing a create deletes
// the row and undoing a hard delete recreates it.
//
// Rules for callers:
//  - Track every row you write, before writing it. For creates, generate the id up front
//    (crypto.randomUUID()) and track it; the before snapshot will be "missing".
//  - Soft deletes are ordinary updates of `deletedAt`, so they need no special handling.
import { db, type Prisma } from "@pine/db";
import { randomUUID } from "node:crypto";
import { ConflictError } from "./errors";

type Tx = Prisma.TransactionClient;

// Tables that can be tracked, keyed by Prisma delegate name.
// `key` describes the unique identity used to find / upsert a row.
const TABLES = {
  transaction: { key: ["id"] },
  subtransaction: { key: ["id"] },
  categoryMonth: { key: ["categoryId", "month"] },
  category: { key: ["id"] },
  categoryGroup: { key: ["id"] },
  target: { key: ["categoryId"] },
  payee: { key: ["id"] },
  payeeAlias: { key: ["id"] },
  payeeRenameRule: { key: ["id"] },
  rule: { key: ["id"] },
  budgetAccount: { key: ["id"] },
  loanTerms: { key: ["id"] },
} as const;

export type Table = keyof typeof TABLES;
type Key = Record<string, unknown>;
type Row = Record<string, unknown>;

type Entry = { table: Table; key: Key; before: Row | null; after: Row | null };

// Restore order matters for foreign keys: parents before children when (re)creating,
// children before parents when deleting.
const PARENT_FIRST: Table[] = [
  "budgetAccount",
  "loanTerms",
  "categoryGroup",
  "category",
  "payee",
  "payeeAlias",
  "payeeRenameRule",
  "rule",
  "target",
  "categoryMonth",
  "transaction",
  "subtransaction",
];

const MAX_HISTORY = 200;

// JSON can't hold Date; tag them so they round-trip.
const DATE_TAG = "__date";
function encode(row: Row | null): Row | null {
  if (!row) return null;
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) out[k] = v instanceof Date ? { [DATE_TAG]: v.toISOString() } : v;
  return out;
}
function decode(row: Row | null): Row | null {
  if (!row) return null;
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = v && typeof v === "object" && DATE_TAG in (v as Row) ? new Date((v as Record<string, string>)[DATE_TAG]!) : v;
  }
  return out;
}
/** JSON with sorted keys (JSONB does not preserve key order). */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    const o = v as Row;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}
const keyId = (table: Table, key: Key) => `${table}:${stable(encode(key))}`;

function where(table: Table, key: Key) {
  // Composite unique keys use Prisma's `a_b` naming.
  const fields = TABLES[table].key as readonly string[];
  if (fields.length === 1) return { [fields[0]!]: key[fields[0]!] };
  return { [fields.join("_")]: Object.fromEntries(fields.map((f) => [f, key[f]])) };
}

// Prisma delegates are structurally different; a narrow dynamic interface keeps this generic.
type Delegate = {
  findUnique(args: { where: Row }): Promise<Row | null>;
  upsert(args: { where: Row; create: Row; update: Row }): Promise<Row>;
  deleteMany(args: { where: Row }): Promise<unknown>;
};
const delegate = (tx: Tx, table: Table) => (tx as unknown as Record<Table, Delegate>)[table];

async function snapshot(tx: Tx, table: Table, key: Key): Promise<Row | null> {
  return delegate(tx, table).findUnique({ where: where(table, key) });
}

/** Write a set of snapshots back. `rows` maps entry -> desired state (null = should not exist). */
async function apply(tx: Tx, states: Array<{ table: Table; key: Key; row: Row | null }>) {
  const rank = (t: Table) => PARENT_FIRST.indexOf(t);
  const upserts = states.filter((s) => s.row).sort((a, b) => rank(a.table) - rank(b.table));
  const deletes = states.filter((s) => !s.row).sort((a, b) => rank(b.table) - rank(a.table));

  for (const s of deletes) await delegate(tx, s.table).deleteMany({ where: s.key });

  // Transactions point at each other (transfer pairs). Create both without the link first,
  // then set links, so either order works.
  const links: Array<{ id: unknown; transferTransactionId: unknown }> = [];
  for (const s of upserts) {
    const row = { ...s.row! };
    // `updatedAt` is managed by Prisma; leave it out.
    delete row.updatedAt;
    if (s.table === "transaction" && row.transferTransactionId) {
      links.push({ id: row.id, transferTransactionId: row.transferTransactionId });
      row.transferTransactionId = null;
    }
    await delegate(tx, s.table).upsert({ where: where(s.table, s.key), create: row, update: row });
  }
  for (const l of links) {
    await tx.transaction.update({ where: { id: l.id as string }, data: { transferTransactionId: l.transferTransactionId as string } });
  }
}

export class Recorder {
  private tracked = new Map<string, { table: Table; key: Key; before: Row | null }>();
  constructor(private tx: Tx) {}

  /** Snapshot a row before changing it. Safe to call more than once for the same row. */
  async track(table: Table, key: Key) {
    const id = keyId(table, key);
    if (this.tracked.has(id)) return;
    this.tracked.set(id, { table, key, before: await snapshot(this.tx, table, key) });
  }

  async trackMany(table: Table, keys: Key[]) {
    const fields = TABLES[table].key as readonly string[];
    const todo = keys.filter((k) => !this.tracked.has(keyId(table, k)));
    if (fields.length !== 1 || todo.length < 20) {
      for (const k of todo) await this.track(table, k);
      return;
    }
    // Single-column keys: snapshot in batches instead of one query per row.
    const f = fields[0]!;
    const d = (this.tx as unknown as Record<Table, { findMany(args: { where: Row }): Promise<Row[]> }>)[table];
    for (let i = 0; i < todo.length; i += 1000) {
      const chunk = todo.slice(i, i + 1000);
      const rows = await d.findMany({ where: { [f]: { in: chunk.map((k) => k[f]) } } });
      const byKey = new Map(rows.map((row) => [row[f], row]));
      for (const k of chunk) this.tracked.set(keyId(table, k), { table, key: k, before: byKey.get(k[f]) ?? null });
    }
  }

  /** Generate an id for a row that will be created, and track it. */
  async newId(table: Table): Promise<string> {
    const id = randomUUID();
    await this.track(table, { id });
    return id;
  }

  async finish(): Promise<Entry[]> {
    const out: Entry[] = [];
    // Batch "after" snapshots for single-column keys.
    const after = new Map<string, Row | null>();
    const byTable = new Map<Table, Key[]>();
    for (const t of this.tracked.values()) {
      if ((TABLES[t.table].key as readonly string[]).length !== 1) continue;
      byTable.set(t.table, [...(byTable.get(t.table) ?? []), t.key]);
    }
    for (const [table, keys] of byTable) {
      if (keys.length < 20) continue;
      const f = (TABLES[table].key as readonly string[])[0]!;
      const d = (this.tx as unknown as Record<Table, { findMany(args: { where: Row }): Promise<Row[]> }>)[table];
      for (let i = 0; i < keys.length; i += 1000) {
        const chunk = keys.slice(i, i + 1000);
        const rows = await d.findMany({ where: { [f]: { in: chunk.map((k) => k[f]) } } });
        const byKey = new Map(rows.map((row) => [row[f], row]));
        for (const k of chunk) after.set(keyId(table, k), byKey.get(k[f]) ?? null);
      }
    }
    for (const t of this.tracked.values()) {
      const id = keyId(t.table, t.key);
      const after_ = after.has(id) ? after.get(id)! : await snapshot(this.tx, t.table, t.key);
      if (stable(encode(t.before)) === stable(encode(after_))) continue;
      out.push({ table: t.table, key: encode(t.key)!, before: encode(t.before), after: encode(after_) });
    }
    return out;
  }
}

/** Accepts the same calls as Recorder but records nothing. */
class NullRecorder extends Recorder {
  override async track() {}
  override async trackMany() {}
  override async newId() {
    return randomUUID();
  }
}

// Bumped by untracked writes so caches keyed on history (the intake matcher) still rebuild.
const revisions = new Map<string, number>();
export const budgetRevision = (budgetId: string) => revisions.get(budgetId) ?? 0;

/**
 * A write that is NOT undoable: settings pages (Payees, Rules). Undo/redo is only for the Plan
 * and account registers, so these changes stay out of the budget's history.
 */
export async function writeUntracked<T>(budgetId: string, fn: (tx: Tx, r: Recorder) => Promise<T>): Promise<T> {
  const out = await db.$transaction(async (tx) => fn(tx, new NullRecorder(tx)), { timeout: 20_000 });
  revisions.set(budgetId, budgetRevision(budgetId) + 1);
  return out;
}

/**
 * Run `fn` in a DB transaction, recording everything it tracks as one undoable change.
 * Clears the redo stack for this budget when something actually changed.
 */
export async function record<T>(
  ctx: { userId: string },
  budgetId: string,
  label: string,
  fn: (tx: Tx, r: Recorder) => Promise<T>,
): Promise<T> {
  return db.$transaction(
    async (tx) => {
      const r = new Recorder(tx);
      const result = await fn(tx, r);
      const entries = await r.finish();
      if (entries.length > 0) {
        await tx.changeSet.deleteMany({ where: { budgetId, undone: true } });
        await tx.changeSet.create({
          data: { budgetId, userId: ctx.userId, label, entries: entries as unknown as Prisma.InputJsonValue },
        });
        // Keep history bounded.
        const old = await tx.changeSet.findMany({
          where: { budgetId },
          orderBy: { seq: "desc" },
          skip: MAX_HISTORY,
          select: { id: true },
        });
        if (old.length) await tx.changeSet.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
      }
      return result;
    },
    { timeout: 20_000 },
  );
}

function rowsEqual(a: Row | null, b: Row | null) {
  const strip = (r: Row | null) => {
    if (!r) return null;
    const { updatedAt: _u, ...rest } = r;
    return stable(rest);
  };
  return strip(a) === strip(b);
}

async function step(budgetId: string, direction: "undo" | "redo") {
  return db.$transaction(
    async (tx) => {
      const set =
        direction === "undo"
          ? await tx.changeSet.findFirst({ where: { budgetId, undone: false }, orderBy: { seq: "desc" } })
          : await tx.changeSet.findFirst({ where: { budgetId, undone: true }, orderBy: { seq: "asc" } });
      if (!set) return null;
      const entries = set.entries as unknown as Entry[];

      // Refuse if something else changed these rows since (e.g. an edit from another tab).
      for (const e of entries) {
        const expected = decode(direction === "undo" ? e.after : e.before);
        const current = await snapshot(tx, e.table, decode(e.key)!);
        if (!rowsEqual(encode(current), encode(expected))) {
          throw new ConflictError(`Can't ${direction} "${set.label}": it was changed afterwards.`);
        }
      }

      await apply(
        tx,
        entries.map((e) => ({
          table: e.table,
          key: decode(e.key)!,
          row: decode(direction === "undo" ? e.before : e.after),
        })),
      );
      await tx.changeSet.update({ where: { id: set.id }, data: { undone: direction === "undo" } });
      return { label: set.label };
    },
    { timeout: 20_000 },
  );
}

export const undo = (budgetId: string) => step(budgetId, "undo");
export const redo = (budgetId: string) => step(budgetId, "redo");

export async function historyState(budgetId: string) {
  const [lastDone, nextRedo, recent] = await Promise.all([
    db.changeSet.findFirst({ where: { budgetId, undone: false }, orderBy: { seq: "desc" }, select: { label: true } }),
    db.changeSet.findFirst({ where: { budgetId, undone: true }, orderBy: { seq: "asc" }, select: { label: true } }),
    db.changeSet.findMany({
      where: { budgetId },
      orderBy: { seq: "desc" },
      take: 30,
      select: { id: true, label: true, undone: true, createdAt: true },
    }),
  ]);
  return { undoLabel: lastDone?.label ?? null, redoLabel: nextRedo?.label ?? null, recent };
}
