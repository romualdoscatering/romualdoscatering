// Romualdo's · meta-webhook
// Receives Facebook Page (Messenger) and Instagram messages from Meta and saves them as inquiries in the staff app
// (database function social_ingest, SQL 97). Staff replies sent from Meta Business Suite come back as "echo" messages,
// so the app knows a conversation was answered.
// Settings: Verify JWT OFF (Meta calls it; every POST is checked with the app secret instead).
// Secrets (Edge Functions → Secrets): META_VERIFY_TOKEN (any long random text, also typed in Meta),
//   META_APP_SECRET (Meta app → App settings → Basic), META_PAGE_TOKEN (Page access token, to look up customer names;
//   optional: without it inquiries show "Facebook customer"). SERVICE_KEY is already there.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const GRAPH = "https://graph.facebook.com/v21.0";
const ok = (body = "ok", status = 200) => new Response(body, { status, headers: { "Content-Type": "text/plain" } });

async function validSignature(raw: string, header: string | null, secret: string): Promise<boolean> {
  if (!header?.startsWith("sha256=") || !secret) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
  const got = header.slice(7);
  if (got.length !== hex.length) return false;
  let diff = 0;
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

async function lookupName(platform: string, id: string, token: string): Promise<string | null> {
  if (!token) return null;
  try {
    const fields = platform === "instagram" ? "name,username" : "first_name,last_name,name";
    const r = await fetch(`${GRAPH}/${encodeURIComponent(id)}?fields=${fields}&access_token=${encodeURIComponent(token)}`);
    if (!r.ok) return null;
    const j = await r.json();
    return (j.name || [j.first_name, j.last_name].filter(Boolean).join(" ") || (j.username ? "@" + j.username : "")).slice(0, 120) || null;
  } catch (_) { return null; }
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  // 1) Meta checks the address once when the webhook is set up
  if (req.method === "GET") {
    const mode = url.searchParams.get("hub.mode"), token = url.searchParams.get("hub.verify_token"), challenge = url.searchParams.get("hub.challenge") ?? "";
    const want = Deno.env.get("META_VERIFY_TOKEN") ?? "";
    return mode === "subscribe" && want && token === want ? ok(challenge) : ok("Forbidden", 403);
  }
  if (req.method !== "POST") return ok("Method not allowed", 405);

  // 2) messages: only accept what Meta signed with our app secret
  const raw = await req.text();
  if (!(await validSignature(raw, req.headers.get("x-hub-signature-256"), Deno.env.get("META_APP_SECRET") ?? ""))) return ok("Bad signature", 401);
  let body: any; try { body = JSON.parse(raw); } catch (_) { return ok("Bad JSON", 400); }
  const platform = body.object === "instagram" ? "instagram" : body.object === "page" ? "facebook" : null;
  if (!platform) return ok();

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SERVICE_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const token = Deno.env.get("META_PAGE_TOKEN") ?? "";
  const known = new Map<string, boolean>();
  for (const entry of body.entry ?? []) {
    const pageId = String(entry.id ?? "");
    for (const ev of entry.messaging ?? []) {
      const m = ev.message;
      if (!m || !m.mid || m.is_deleted) continue;
      const echo = !!m.is_echo || String(ev.sender?.id ?? "") === pageId;
      const thread = String(echo ? ev.recipient?.id : ev.sender?.id ?? "");
      if (!thread) continue;
      // name: only looked up for a customer we have not seen yet
      let name: string | null = null;
      if (!echo && !known.has(thread)) {
        const { data } = await db.from("social_threads").select("name").eq("platform", platform).eq("thread_id", thread).maybeSingle();
        known.set(thread, true);
        if (!data?.name) name = await lookupName(platform, thread, token);
      }
      const att = Array.isArray(m.attachments) ? m.attachments.map((a: any) => ({ type: a.type })) : null;
      const text = m.text ?? (att?.length ? `[${att.map((a: any) => a.type === "image" ? "photo" : a.type).join(", ")} sent]` : "");   // photos stay in Business Suite
      const { error } = await db.rpc("social_ingest", { p: {
        platform, thread, direction: echo ? "out" : "in", mid: m.mid, text, attachments: att, name,
        at: new Date(Number(ev.timestamp) || Date.now()).toISOString(),
      } });
      if (error) console.error("social_ingest", error.message);
    }
  }
  return ok(); // always 200 quickly, or Meta retries and may turn the webhook off
});
