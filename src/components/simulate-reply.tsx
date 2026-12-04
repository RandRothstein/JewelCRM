"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/client";
import { Notice } from "@/components/ui";

const QUICK = ["HOLD", "BOOK", "9", "4", "STOP", "START"];

export function SimulateReply({ customerId }: { customerId: string }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(value: string) {
    if (!value.trim()) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const r = await apiFetch<{ action: string; reply: string }>("/api/whatsapp/simulate", { method: "POST", json: { customerId, text: value } });
      setMessage(`Bot handled ${r.action}. Reply: ${r.reply}`);
      setText("");
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-3 p-6">
      <div className="eyebrow">Simulate a customer WhatsApp reply</div>
      <p className="text-sm text-stone-500">Runs the same bot that handles real Meta webhooks: HOLD, BOOK, STOP/START, or an NPS score 0–10 after a feedback request.</p>
      <div className="flex flex-wrap gap-2">
        {QUICK.map((q) => (
          <button
            key={q}
            type="button"
            className="soft-button"
            disabled={busy}
            onClick={() => {
              setText(q);
              setError(null);
              setMessage(null);
            }}
          >
            {q}
          </button>
        ))}
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); send(text); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a customer message…" />
        <button className="gold-button" disabled={busy || !text.trim()}>Send</button>
      </form>
      <Notice error={error} message={message} />
    </section>
  );
}
