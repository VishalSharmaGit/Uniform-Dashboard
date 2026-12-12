// Optional. Fetches report images server-side (browsers can't because of CORS) and returns data URIs.
// Deploy: supabase functions deploy image-proxy
import { cors, json, requireAllowedUser } from "../_shared/auth.ts";

const MAX_BYTES = 3 * 1024 * 1024;
const isPrivateHost = (h: string) =>
  h === "localhost" || h.endsWith(".internal") || h.endsWith(".local") || /^[\d.]+$/.test(h) || h.includes(":");

function b64(bytes: Uint8Array) {
  let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!(await requireAllowedUser(req))) return json({ ok: false, error: "Not allowed" }, 401);

  const { urls } = await req.json().catch(() => ({ urls: [] }));
  const gtoken = req.headers.get("x-google-token") ?? "";
  const out: Record<string, string | null> = {};

  await Promise.all((urls ?? []).slice(0, 10).map(async (u: string) => {
    out[u] = null;
    try {
      const url = new URL(u);
      if (url.protocol !== "https:" || isPrivateHost(url.hostname)) return;
      let target = u;
      const isGoogle = /(^|\.)(google|googleusercontent|googleapis)\.com$/.test(url.hostname);
      const m = /drive\.google\.com|docs\.google\.com/.test(url.hostname) ? /\/d\/([\w-]{20,})|[?&]id=([\w-]{20,})/.exec(u) : null;
      if (m) target = `https://drive.google.com/thumbnail?id=${m[1] || m[2]}&sz=w400`;
      const res = await fetch(target, { headers: isGoogle && gtoken ? { Authorization: `Bearer ${gtoken}` } : {}, redirect: "follow" });
      const type = res.headers.get("content-type") ?? "";
      if (!res.ok || !/^image\/(png|jpe?g|gif|webp)/i.test(type)) return;
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length > MAX_BYTES) return;
      out[u] = `data:${type.split(";")[0]};base64,${b64(buf)}`;
    } catch (_) { /* leave null */ }
  }));
  return json({ ok: true, images: out });
});
