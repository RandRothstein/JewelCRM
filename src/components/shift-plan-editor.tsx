"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, toLocalInput } from "@/lib/client";
import { Field, Notice } from "@/components/ui";
import { t } from "@/lib/i18n";

type Person = { id: string; name: string; role: string };
type Rack = { id: string; code: string; name: string };
type Shift = {
  id: string;
  task: string | null;
  notes: string | null;
  plannedStart: string;
  plannedEnd: string;
  user: Person;
  rack: Rack | null;
};
type Draft = { id?: string; userId: string; rackId: string; task: string; notes: string; plannedStart: string; plannedEnd: string };

const emptyDraft = (): Draft => {
  const start = new Date();
  start.setDate(start.getDate() + 1);
  start.setHours(10, 0, 0, 0);
  const end = new Date(start);
  end.setHours(19, 0, 0, 0);
  return { userId: "", rackId: "", task: "", notes: "", plannedStart: toLocalInput(start), plannedEnd: toLocalInput(end) };
};

const toDraft = (shift: Shift): Draft => ({
  id: shift.id,
  userId: shift.user.id,
  rackId: shift.rack?.id || "",
  task: shift.task || "",
  notes: shift.notes || "",
  plannedStart: toLocalInput(new Date(shift.plannedStart)),
  plannedEnd: toLocalInput(new Date(shift.plannedEnd)),
});

export function ShiftPlanEditor({ shifts, users, racks }: { shifts: Shift[]; users: Person[]; racks: Rack[] }) {
  const router = useRouter();
  const [rows, setRows] = useState<Draft[]>(() => shifts.map(toDraft));
  const [fresh, setFresh] = useState<Draft>(emptyDraft);
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<{ row: number; error: string }[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  async function reload() {
    const data = await apiFetch<{ shifts: Shift[] }>("/api/shifts");
    setRows(data.shifts.map(toDraft));
    router.refresh();
  }

  function payload(draft: Draft) {
    return {
      id: draft.id,
      userId: draft.userId,
      rackId: draft.rackId || null,
      task: draft.task,
      notes: draft.notes,
      plannedStart: new Date(draft.plannedStart).toISOString(),
      plannedEnd: new Date(draft.plannedEnd).toISOString(),
    };
  }

  async function save(draft: Draft) {
    setError(null);
    setMessage(null);
    setRowErrors([]);
    setBusy(draft.id || "new");
    try {
      await apiFetch(draft.id ? "/api/shifts" : "/api/shifts", {
        method: draft.id ? "PATCH" : "POST",
        json: payload(draft),
      });
      if (!draft.id) setFresh(emptyDraft());
      setMessage(draft.id ? t("dashboard.shiftSaved") : t("dashboard.shiftAdded"));
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function remove(id: string) {
    setError(null);
    setMessage(null);
    setBusy(id);
    try {
      await apiFetch(`/api/shifts?id=${id}`, { method: "DELETE" });
      setMessage(t("dashboard.shiftRemoved"));
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function upload() {
    if (!file) return;
    setError(null);
    setMessage(null);
    setRowErrors([]);
    setBusy("import");
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/shifts/import", { method: "POST", body });
      const data = (await res.json().catch(() => null)) as { error?: string; imported?: number; skipped?: number; errors?: { row: number; error: string }[] } | null;
      if (!res.ok) throw new Error(data?.error || "Import failed");
      setFile(null);
      setFileKey((key) => key + 1);
      setRowErrors(data?.errors || []);
      setMessage(t("dashboard.shiftImported", { imported: data?.imported || 0, skipped: data?.skipped || 0 }));
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function fields(draft: Draft, onChange: (next: Draft) => void) {
    return (
      <div className="grid gap-3 md:grid-cols-6">
        <div className="md:col-span-2">
          <Field label="Staff member">
            <select value={draft.userId} onChange={(e) => onChange({ ...draft, userId: e.target.value })}>
              <option value="">Select…</option>
              {users.map((user) => <option key={user.id} value={user.id}>{user.name} · {user.role}</option>)}
            </select>
          </Field>
        </div>
        <div className="md:col-span-2">
          <Field label="Rack">
            <select value={draft.rackId} onChange={(e) => onChange({ ...draft, rackId: e.target.value })}>
              <option value="">No rack</option>
              {racks.map((rack) => <option key={rack.id} value={rack.id}>{rack.code} · {rack.name}</option>)}
            </select>
          </Field>
        </div>
        <div className="md:col-span-2">
          <Field label="Task"><input value={draft.task} onChange={(e) => onChange({ ...draft, task: e.target.value })} placeholder="Bridal counter" /></Field>
        </div>
        <div className="md:col-span-2">
          <Field label="Start"><input type="datetime-local" value={draft.plannedStart} onChange={(e) => onChange({ ...draft, plannedStart: e.target.value })} /></Field>
        </div>
        <div className="md:col-span-2">
          <Field label="End"><input type="datetime-local" value={draft.plannedEnd} onChange={(e) => onChange({ ...draft, plannedEnd: e.target.value })} /></Field>
        </div>
        <div className="md:col-span-2">
          <Field label="Notes"><input value={draft.notes} onChange={(e) => onChange({ ...draft, notes: e.target.value })} /></Field>
        </div>
      </div>
    );
  }

  return (
    <section className="card space-y-5 p-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="eyebrow">Upcoming</div>
          <h2 className="mt-1 font-serif text-2xl">{t("dashboard.shiftPlan")}</h2>
          <p className="mt-2 max-w-2xl text-sm text-stone-500">{t("dashboard.shiftPlanHint")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-56"><input key={fileKey} type="file" accept=".xlsx,.xls" onChange={(e) => setFile(e.target.files?.[0] || null)} /></div>
          <button className="gold-button" disabled={!file || busy === "import"} onClick={upload}>{t("dashboard.importShifts")}</button>
        </div>
      </div>
      <Notice error={error} message={message} />
      {rowErrors.length > 0 && (
        <ul className="max-h-40 overflow-y-auto rounded-xl bg-red-50 p-3 text-xs text-red-800">
          {rowErrors.map((row) => <li key={`${row.row}-${row.error}`}>Row {row.row}: {row.error}</li>)}
        </ul>
      )}

      {rows.length === 0 && <div className="text-sm text-stone-500">{t("dashboard.noShifts")}</div>}
      <div className="space-y-3">
        {rows.map((row, index) => (
          <div key={row.id} className="rounded-xl border border-[#d7e2dc] p-4">
            {fields(row, (next) => setRows(rows.map((item, i) => (i === index ? next : item))))}
            <div className="mt-3 flex gap-4">
              <button className="gold-button" disabled={busy === row.id || !row.userId} onClick={() => save(row)}>{t("dashboard.saveShift")}</button>
              <button className="text-sm font-semibold text-red-700" disabled={busy === row.id} onClick={() => row.id && remove(row.id)}>{t("dashboard.removeShift")}</button>
            </div>
          </div>
        ))}
      </div>

      <form
        className="rounded-xl border border-dashed border-[#d7e2dc] p-4"
        onSubmit={(e) => {
          e.preventDefault();
          save(fresh);
        }}
      >
        <div className="eyebrow mb-3">{t("dashboard.addShift")}</div>
        {fields(fresh, setFresh)}
        <button className="gold-button mt-3" disabled={busy === "new" || !fresh.userId}>{t("dashboard.addShift")}</button>
      </form>
    </section>
  );
}
