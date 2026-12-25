"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { notify } from "@/components/toaster";
import { Button, Input } from "@/components/ui";
import { api } from "@/lib/client";

export function StudentActions({ id, name, active }: { id: string; name: string; active: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);
  async function save(patch: { name?: string; active?: boolean }) {
    setBusy(true);
    try { await api(`students/${id}`, { method: "PATCH", body: patch }); setEditing(false); router.refresh();
      notify.ok(patch.name ? "Name updated" : patch.active ? "Student reactivated" : "Student marked inactive"); }
    catch (e) { notify.fail(e); } finally { setBusy(false); }
  }
  return (
    <div className="flex flex-col items-end gap-2">
      {editing ? (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void save({ name: value.trim() }); }}>
          <Input aria-label="Student name" value={value} maxLength={120} onChange={(e) => setValue(e.target.value)} required />
          <Button variant="primary" type="submit" busy={busy}>Save</Button><Button type="button" onClick={() => setEditing(false)}>Cancel</Button>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Link href={`/reports?student=${id}`} className="inline-flex h-9 items-center rounded-lg bg-ink px-3.5 text-[13px] font-medium text-white hover:bg-ink-2">Excel report</Link>
          <Button onClick={() => setEditing(true)}>Edit name</Button>
          <Button variant={active ? "danger" : "secondary"} busy={busy}
            onClick={() => { if (!active || confirm("Mark this student inactive? Their records are kept, but they leave the class lists.")) void save({ active: !active }); }}>
            {active ? "Mark inactive" : "Reactivate"}
          </Button>
        </div>
      )}
    </div>
  );
}
