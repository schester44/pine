import { useMemo, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { ArrowRight, FileUp, Link2, ListFilter, Sparkles } from "lucide-react";
import {
  csvToIntakeRows,
  detectFormat,
  guessMapping,
  parseCsv,
  type CsvMapping,
  type DateFormat,
  type IntakeRow,
} from "@pine/budget";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getImportSettingsAction, importTransactionsAction, previewImportAction } from "@/entities/budget/actions";
import { useMoney } from "@/components/budget/demo-mode";
import { cn } from "@/lib/utils";

type Preview = Awaited<ReturnType<typeof previewImportAction>>;

const SOURCE = "csv";

export function ImportDialog({
  accountId,
  accountName,
  open,
  onOpenChange,
}: {
  accountId: string;
  accountName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [table, setTable] = useState<string[][] | null>(null);
  const [fileName, setFileName] = useState("");
  const [format, setFormat] = useState<string | null>(null);
  const [mapping, setMapping] = useState<CsvMapping | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setTable(null);
    setFileName("");
    setFormat(null);
    setMapping(null);
    setPreview(null);
  };
  const close = (o: boolean) => {
    if (!o) reset();
    onOpenChange(o);
  };

  const parsed = useMemo(() => (table && mapping ? csvToIntakeRows(table, mapping) : null), [table, mapping]);

  const loadFile = async (file: File) => {
    const text = await file.text();
    const t = parseCsv(text);
    if (t.length < 2) return toast.error("That file has no rows");
    const header = t[0]!;
    const known = detectFormat(header);
    let m: CsvMapping = known?.mapping ?? guessMapping(header);
    if (!known) {
      // A mapping saved from an earlier import of this account wins over the guess.
      const settings = await getImportSettingsAction({ data: { accountId } });
      const saved = settings.mapping as CsvMapping | null;
      if (saved && !saved.format && [saved.date, saved.description].every((c) => header.includes(c))) m = saved;
    }
    setFileName(file.name);
    setTable(t);
    setFormat(known?.label ?? null);
    setMapping(m);
    setPreview(null);
    if (known) await runPreview(csvToIntakeRows(t, m).rows);
  };

  const runPreview = async (rows: IntakeRow[]) => {
    if (rows.length === 0) return toast.error("No transactions found in the file");
    setBusy(true);
    try {
      setPreview(await previewImportAction({ data: { accountId, rows, source: SOURCE } }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Preview failed");
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!parsed) return;
    setBusy(true);
    try {
      const r = await importTransactionsAction({
        data: { accountId, rows: parsed.rows, source: SOURCE, mapping: format ? undefined : (mapping as Record<string, unknown>) },
      });
      const parts = [`${r.created} imported`];
      if (r.matched) parts.push(`${r.matched} matched to existing`);
      if (r.duplicates) parts.push(`${r.duplicates} already imported`);
      toast.success(parts.join(", "));
      close(false);
      await router.invalidate();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Import failed");
    } finally {
      setBusy(false);
    }
  };

  const counts = preview && {
    new: preview.filter((p) => p.status === "new").length,
    matched: preview.filter((p) => p.status === "matched").length,
    duplicate: preview.filter((p) => p.status === "duplicate").length,
    categorized: preview.filter((p) => p.status === "new" && p.category.id && !p.category.byRule).length,
    byRule: preview.filter((p) => p.status === "new" && p.category.byRule).length,
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[85vh] max-w-4xl overflow-hidden p-0 sm:max-w-4xl">
        <div className="flex max-h-[85vh] flex-col">
          <DialogHeader className="border-b border-line px-6 py-4">
            <DialogTitle>Import into {accountName}</DialogTitle>
          </DialogHeader>

          {!table ? (
            <label className="m-6 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-line px-6 py-14 text-center hover:border-brand">
              <FileUp className="size-8 text-ink-3" />
              <span className="text-[15px] font-semibold">Choose a CSV file</span>
              <span className="text-[13px] text-ink-3">
                Apple Card exports are recognized automatically. Other banks: map the columns once.
              </span>
              <input
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void loadFile(f);
                  e.target.value = "";
                }}
              />
            </label>
          ) : (
            <>
              <div className="flex items-center gap-3 border-b border-line px-6 py-3 text-[13px]">
                <span className="font-semibold">{fileName}</span>
                {format && <span className="rounded-md bg-brand-soft px-2 py-0.5 font-semibold text-brand-soft-ink">{format}</span>}
                <button onClick={reset} className="ml-auto text-ink-3 hover:text-ink">
                  Choose another file
                </button>
              </div>

              {!format && mapping && (
                <MappingForm
                  header={table[0]!}
                  mapping={mapping}
                  onChange={(m) => {
                    setMapping(m);
                    setPreview(null);
                  }}
                  onPreview={() => parsed && runPreview(parsed.rows)}
                  rowCount={parsed?.rows.length ?? 0}
                  errorCount={parsed?.errors.length ?? 0}
                  busy={busy}
                />
              )}

              {parsed && parsed.errors.length > 0 && (
                <div className="border-b border-line bg-warn/10 px-6 py-2 text-[12px] text-ink-2">
                  {parsed.errors.length} row{parsed.errors.length === 1 ? "" : "s"} skipped:{" "}
                  {parsed.errors
                    .slice(0, 3)
                    .map((e) => `line ${e.line}: ${e.message}`)
                    .join("; ")}
                  {parsed.errors.length > 3 && "…"}
                </div>
              )}

              {preview && counts && (
                <>
                  <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-line px-6 py-3 text-[13px]">
                    <span>
                      <b>{counts.new}</b> new
                      {counts.new > 0 && (
                        <span className="text-ink-3">
                          {" "}
                          ({counts.byRule > 0 && `${counts.byRule} by rules, `}
                          {counts.categorized} from your history)
                        </span>
                      )}
                    </span>
                    {counts.matched > 0 && (
                      <span>
                        <b>{counts.matched}</b> match transactions you entered
                      </span>
                    )}
                    {counts.duplicate > 0 && (
                      <span className="text-ink-3">
                        <b>{counts.duplicate}</b> already imported
                      </span>
                    )}
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto">
                    <PreviewTable preview={preview} />
                  </div>
                  <div className="flex items-center gap-3 border-t border-line px-6 py-3">
                    <span className="text-[12px] text-ink-3">New transactions arrive unapproved. Review and approve them in the register.</span>
                    <button
                      onClick={confirm}
                      disabled={busy || counts.new + counts.matched === 0}
                      className="ml-auto h-9 rounded-lg bg-brand px-4 text-[13px] font-bold text-brand-ink hover:brightness-110 disabled:opacity-50"
                    >
                      {counts.new + counts.matched === 0 ? "Nothing to import" : `Import ${counts.new + counts.matched}`}
                    </button>
                  </div>
                </>
              )}
              {busy && !preview && <div className="px-6 py-10 text-center text-[13px] text-ink-3">Matching against your history…</div>}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PreviewTable({ preview }: { preview: Preview }) {
  const money = useMoney();
  return (
    <table className="w-full table-fixed text-[13px]">
      <colgroup>
        <col className="w-24" />
        <col className="w-[34%]" />
        <col className="w-[22%]" />
        <col />
        <col className="w-28" />
      </colgroup>
      <thead className="sticky top-0 bg-surface-2 text-left text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-3">
        <tr>
          <th className="py-2 pl-6">Date</th>
          <th className="py-2">Bank description</th>
          <th className="py-2">Payee</th>
          <th className="py-2">Category</th>
          <th className="py-2 pr-6 text-right">Amount</th>
        </tr>
      </thead>
      <tbody>
        {preview.map((p, i) => (
          <tr key={i} className={cn("h-10 border-b border-line", p.status === "duplicate" && "text-ink-3 opacity-60")}>
            <td className="pl-6 tabular-nums">{p.row.date.slice(5).replace("-", "/")}</td>
            <td className="truncate pr-3" title={p.row.description}>
              {p.row.description}
            </td>
            {p.status === "duplicate" ? (
              <td colSpan={2} className="pr-3 italic">
                Already imported
              </td>
            ) : p.status === "matched" ? (
              <td colSpan={2} className="truncate pr-3">
                <Link2 className="mr-1 inline size-3.5 text-brand" />
                Matches your entry {p.matched?.payeeName ?? ""} on {p.matched?.date.slice(5).replace("-", "/")}
                {p.matched?.categoryName && <span className="text-ink-3"> · {p.matched.categoryName}</span>}
              </td>
            ) : (
              <>
                <td className="truncate pr-3 font-medium">
                  {p.payee.name}
                  {p.payee.isNew && <span className="ml-1.5 text-[11px] font-semibold text-ink-3">new</span>}
                </td>
                <td className="truncate pr-3">
                  {p.payee.transferAccountId ? (
                    <span className="text-ink-3">Transfer</span>
                  ) : p.category.id ? (
                    <span className="inline-flex items-center gap-1" title={p.category.byRule ? "Set by a rule" : "Learned from your history"}>
                      {p.category.byRule ? <ListFilter className="size-3.5 text-brand" /> : <Sparkles className="size-3.5 text-brand" />}
                      {p.category.name}
                    </span>
                  ) : p.category.alternatives.length ? (
                    <span className="text-ink-3">Maybe {p.category.alternatives.map((a) => a.name).join(" / ")}</span>
                  ) : (
                    <span className="text-ink-3">Needs category</span>
                  )}
                </td>
              </>
            )}
            <td className={cn("pr-6 text-right tabular-nums", p.row.amount > 0 && "text-brand")}>{money(p.row.amount)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MappingForm({
  header,
  mapping,
  onChange,
  onPreview,
  rowCount,
  errorCount,
  busy,
}: {
  header: string[];
  mapping: CsvMapping;
  onChange: (m: CsvMapping) => void;
  onPreview: () => void;
  rowCount: number;
  errorCount: number;
  busy: boolean;
}) {
  const split = !mapping.amount;
  const set = (patch: Partial<CsvMapping>) => onChange({ ...mapping, ...patch });
  const select = (label: string, value: string | null | undefined, on: (v: string | null) => void, optional = false) => (
    <label className="block space-y-1">
      <span className="text-[12px] font-semibold text-ink-2">{label}</span>
      <select
        className="h-8 w-full rounded-md border border-line bg-surface px-2 text-[13px]"
        value={value ?? ""}
        onChange={(e) => on(e.target.value || null)}
      >
        {optional && <option value="">None</option>}
        {header.map((h) => (
          <option key={h} value={h}>
            {h}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <div className="space-y-3 border-b border-line px-6 py-4">
      <p className="text-[13px] text-ink-2">Unrecognized format. Map the columns; the mapping is saved for this account.</p>
      <div className="grid grid-cols-3 gap-3">
        {select("Date", mapping.date, (v) => set({ date: v ?? "" }))}
        <label className="block space-y-1">
          <span className="text-[12px] font-semibold text-ink-2">Date format</span>
          <select
            className="h-8 w-full rounded-md border border-line bg-surface px-2 text-[13px]"
            value={mapping.dateFormat}
            onChange={(e) => set({ dateFormat: e.target.value as DateFormat })}
          >
            <option value="MDY">MM/DD/YYYY</option>
            <option value="DMY">DD/MM/YYYY</option>
            <option value="YMD">YYYY-MM-DD</option>
          </select>
        </label>
        {select("Description", mapping.description, (v) => set({ description: v ?? "" }))}
        <label className="block space-y-1">
          <span className="text-[12px] font-semibold text-ink-2">Amounts</span>
          <select
            className="h-8 w-full rounded-md border border-line bg-surface px-2 text-[13px]"
            value={split ? "split" : (mapping.amountSign ?? "outflow-negative")}
            onChange={(e) =>
              e.target.value === "split"
                ? set({ amount: null, outflow: mapping.outflow ?? header[0], inflow: mapping.inflow ?? header[0] })
                : set({ amount: mapping.amount ?? header[0], amountSign: e.target.value as CsvMapping["amountSign"] })
            }
          >
            <option value="outflow-negative">One column, spending negative</option>
            <option value="outflow-positive">One column, spending positive</option>
            <option value="split">Separate outflow / inflow columns</option>
          </select>
        </label>
        {split ? (
          <>
            {select("Outflow", mapping.outflow, (v) => set({ outflow: v }))}
            {select("Inflow", mapping.inflow, (v) => set({ inflow: v }))}
          </>
        ) : (
          select("Amount", mapping.amount, (v) => set({ amount: v }))
        )}
        {select("Merchant (optional)", mapping.payee, (v) => set({ payee: v }), true)}
        {select("Bank category (optional)", mapping.category, (v) => set({ category: v }), true)}
        {select("Memo (optional)", mapping.memo, (v) => set({ memo: v }), true)}
      </div>
      <div className="flex items-center gap-3">
        <span className="text-[12px] text-ink-3">
          {rowCount} rows read{errorCount ? `, ${errorCount} unreadable` : ""}
        </span>
        <button
          onClick={onPreview}
          disabled={busy || rowCount === 0}
          className="ml-auto flex h-8 items-center gap-1 rounded-lg bg-brand px-3 text-[13px] font-bold text-brand-ink hover:brightness-110 disabled:opacity-50"
        >
          Preview <ArrowRight className="size-4" />
        </button>
      </div>
    </div>
  );
}
