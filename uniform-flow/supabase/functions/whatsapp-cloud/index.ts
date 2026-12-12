// Optional. Real WhatsApp delivery through the official Business Cloud API.
// supabase secrets set WA_TOKEN=... WA_PHONE_ID=...   then: supabase functions deploy whatsapp-cloud
import { cors, json, requireAllowedUser } from "../_shared/auth.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!(await requireAllowedUser(req))) return json({ ok: false, error: "Not allowed" }, 401);

  const token = Deno.env.get("WA_TOKEN"), pid = Deno.env.get("WA_PHONE_ID");
  if (!token || !pid) return json({ ok: false, error: "WhatsApp Business Cloud API is not configured." }, 400);

  const p = await req.json().catch(() => ({}));
  const cc = String(p.countryCode ?? "").replace(/\D/g, "");
  const num = String(p.number ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (!/^\d{1,4}$/.test(cc) || !/^\d{6,14}$/.test(num) || (cc + num).length > 15)
    return json({ ok: false, error: "Enter a valid country code and WhatsApp number." }, 400);
  if (!/^[\w\-.()&]+\.pdf$/.test(String(p.fileName ?? ""))) return json({ ok: false, error: "Invalid file name." }, 400);

  const bytes = Uint8Array.from(atob(String(p.pdfBase64 ?? "")), (c) => c.charCodeAt(0));
  const base = `https://graph.facebook.com/v21.0/${pid}`;

  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", "application/pdf");
  form.append("file", new Blob([bytes], { type: "application/pdf" }), p.fileName);
  const up = await fetch(`${base}/media`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
  if (!up.ok) return json({ ok: false, error: `WhatsApp media upload failed (HTTP ${up.status}).` }, 502);
  const { id } = await up.json();

  const msg = await fetch(`${base}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: cc + num, type: "document",
      document: { id, filename: p.fileName, caption: String(p.message ?? "").slice(0, 1000) } }),
  });
  if (!msg.ok) return json({ ok: false, error: `WhatsApp rejected the message (HTTP ${msg.status}). The recipient may be outside the 24-hour window.` }, 502);
  return json({ ok: true, sentTo: "+" + cc + num });
});
