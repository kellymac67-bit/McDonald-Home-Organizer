// McDonald Home: emergency page for fire / EMS (Supabase Edge Function "emergency").
// Deploy: Supabase > Edge Functions > Deploy a new function > Via Editor > name it "emergency" > paste > Deploy,
// then turn OFF "Verify JWT" (responders aren't signed in; this function checks the code itself).
// Needs supabase/020_emergency.sql (and 019_house_tour.sql for the photos). No secrets to add.
//
// POST { code?: string }  ->  the responder part of the house tour (photos marked Family only are left out),
// shutoffs / exits / hazards / safety gear / pets, people, phone numbers, entry info and the floor plan,
// with photo links that work for 3 hours. Without the right code it only answers during fire mode.
// Wrong codes: 8 an hour from one address (40 overall) and the page stops trying for an hour.

import postgres from "npm:postgres@3.4.5";
import { createClient } from "npm:@supabase/supabase-js@2.117.2";

const ALLOWED_ORIGINS = ["https://mcdonald-home-organizer.netlify.app"];
const URL_HOURS = 3;
const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 3, idle_timeout: 20 });

function serviceKey(): string {
  try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}"); if (k.default) return k.default; } catch (_) { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
}
const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(), { auth: { persistSession: false } });

function cors(origin: string | null) {
  const allow = origin && (ALLOWED_ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) ? origin : ALLOWED_ORIGINS[0];
  return { "Access-Control-Allow-Origin": allow, "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
           "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin", "Cache-Control": "no-store" };
}
const json = (body: unknown, status: number, h: Record<string, string>) =>
  new Response(JSON.stringify(body), { status, headers: { ...h, "Content-Type": "application/json" } });

type Hot = { id: string; kind: string; pitch: number; yaw: number; target?: string; type?: string; text?: string; photo?: string };
type Scene = { id: string; n: number; name: string; group: string; familyOnly?: boolean; removed?: boolean; hotspots?: Hot[] };

Deno.serve(async (req) => {
  const h = cors(req.headers.get("Origin"));
  if (req.method === "OPTIONS") return new Response(null, { headers: h });
  if (req.method !== "POST") return json({ error: "Not found" }, 404, h);
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim().slice(0, 64);
  const agent = (req.headers.get("user-agent") || "").slice(0, 200);
  try {
    const body = await req.json().catch(() => ({}));
    const code = String(body?.code || "").replace(/\s/g, "").toUpperCase().slice(0, 64);

    const [info] = await sql`select *, (fire_until is not null and fire_until > now()) as fire_on from public.emergency_info where id = 1`;
    if (!info || !info.enabled) return json({ error: "This page is turned off." }, 403, h);

    let event = "fire_open";
    if (!info.fire_on) {
      const [{ mine, total }] = await sql`select count(*) filter (where ip = ${ip})::int as mine, count(*)::int as total
        from public.emergency_views where event = 'failed' and at > now() - interval '1 hour'`;
      if (mine >= 8 || total >= 40) return json({ error: "Too many wrong codes. Try again in an hour.", locked: true }, 429, h);
      if (!code) return json({ error: "Enter the code.", needCode: true }, 401, h);
      const [row] = await sql`select (code_hash = extensions.crypt(${code}, code_hash)) as ok from private.emergency_code where id = 1`;
      if (!row?.ok) {
        // phone alert on the 3rd wrong code in 10 minutes from the same place
        const [{ recent }] = await sql`select count(*)::int as recent from public.emergency_views
          where event = 'failed' and ip = ${ip} and at > now() - interval '10 minutes'`;
        await sql`insert into public.emergency_views (event, ip, agent, notify) values ('failed', ${ip}, ${agent}, ${recent === 2})`;
        return json({ error: row ? "That code isn't right." : "No code has been set yet.", needCode: true }, 401, h);
      }
      event = "opened";
    }
    // one phone alert per device per 15 minutes
    const [{ seen }] = await sql`select count(*)::int as seen from public.emergency_views
      where event in ('opened','fire_open') and ip = ${ip} and at > now() - interval '15 minutes'`;
    await sql`insert into public.emergency_views (event, ip, agent, notify) values (${event}, ${ip}, ${agent}, ${seen === 0})`;

    // Responder part of the tour
    const [tourRow] = await sql`select data from public.house_tour where id = 1`.catch(() => [undefined]);
    const all: Record<string, Scene> = tourRow?.data?.scenes || {};
    const keep = Object.values(all).filter((s) => !s.removed && !s.familyOnly).sort((a, b) => a.n - b.n);
    const ok = new Set(keep.map((s) => s.id));
    const paths: string[] = [];
    const scenes = keep.map((s) => {
      const hotspots = (s.hotspots || [])
        .filter((x) => x.kind === "pin" || (x.target && ok.has(x.target)))
        .map((x) => ({ id: x.id, kind: x.kind, pitch: x.pitch, yaw: x.yaw, target: x.target, type: x.type, text: x.text, photo: x.photo }));
      for (const x of hotspots) if (x.photo) paths.push(x.photo);
      paths.push(`scenes/p${s.id}.jpg`, `scenes/p${s.id}-sm.jpg`);
      return { id: s.id, name: s.name, group: s.group, hotspots };
    });
    const plans: { label: string; path: string }[] = (Array.isArray(info.floorplans) && info.floorplans.length ? info.floorplans
      : info.floorplan_path ? [{ label: "Floor plan", path: info.floorplan_path }] : []).filter((x: any) => x && x.path);
    for (const pl of plans) paths.push(pl.path);
    const urls: Record<string, string> = {};
    for (let i = 0; i < paths.length; i += 100) {
      const { data } = await admin.storage.from("tour").createSignedUrls(paths.slice(i, i + 100), URL_HOURS * 3600);
      for (const d of data || []) if (d.signedUrl && d.path) urls[d.path] = d.signedUrl;
    }
    const start = tourRow?.data?.start && ok.has(tourRow.data.start) ? tourRow.data.start
      : (keep.find((s) => /front driveway/i.test(s.name)) || keep[0])?.id || null;

    return json({
      fireOn: info.fire_on, fireUntil: info.fire_until,
      info: { people: info.people, contacts: info.contacts, entry: info.entry, notes: info.notes,
              floorplans: plans.map((pl) => ({ label: pl.label || "Floor plan", url: urls[pl.path] || null })).filter((pl) => pl.url),
              floorplan: plans[0] ? urls[plans[0].path] || null : null },
      tour: { start, scenes, urls },
      expiresInHours: URL_HOURS,
    }, 200, h);
  } catch (e) {
    console.error(e);
    return json({ error: "Something went wrong. Try again." }, 500, h);
  }
});
