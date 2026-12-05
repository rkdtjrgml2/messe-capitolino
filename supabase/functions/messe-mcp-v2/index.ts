// Messe Capitolino MCP server v2 (2단계: 로그인 쓰기 도구, 시험용. 공식 주소는 messe-mcp 그대로)
// Supabase Edge Function. 원격 MCP Streamable HTTP, 상태 없음, JSON 응답.
// Claude, ChatGPT, Gemini 등 MCP 클라이언트가 https://<project>.supabase.co/functions/v1/messe-mcp 로 연결.
// 1단계는 로그인 없이 공개된 회사, 제품, 부스, 행사만 읽는다. 공개 열만 고른다 (사업자번호, 만든 사람 등 제외).

const SUPABASE_URL = env("SUPABASE_URL") ?? "https://cjlzuojkuzsqgvvymxaq.supabase.co";
// 사이트(messe.capitolino.org)에 이미 공개된 공개 키. RLS가 권한을 지킴
const ANON_KEY = env("MESSE_PUBLIC_KEY") ?? "sb_publishable_ZRpU6JpWT93AfNG_L9aqZA_wsnY1Wph";
const SITE = "https://messe.capitolino.org";
const SERVER = { name: "messe-capitolino", version: "0.2.0" };
// 로그인 제공업체 주소. 프록시 도메인으로 바꿀 때 MCP_AUTH_ISSUER 비밀값만 바꾼다
const AUTH_ISSUER = env("MCP_AUTH_ISSUER") ?? `${SUPABASE_URL}/auth/v1`;
const SCOPES = (env("MCP_SCOPES") ?? "openid email profile").split(" ").filter(Boolean);
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const CO_COLS = "id,slug,name,name_en,primary_kind,kinds,country,sector,categories,line,about,logo_url,website,verified";
const PROD_COLS = "id,company_id,name,name_en,category,subcategory,summary,body,price_text,moq,lead_time,certifications,hs_code,origin_country,url";
const ED_COLS = "id,code,slug,title,title_en,kind,status,starts_at,ends_at,series,sectors,halls,about,host_type,organizer_name";

const INSTRUCTIONS = `Messe Capitolino (${SITE}) is an online 3D B2B exhibition and convention center operated by DARAM Inc. (Korea). It is open all year, and named trade fairs run inside it for set periods.
Use these tools to find exhibiting companies, their products and booths, and the fairs held at the venue. Results contain public profile data. People at the venue publish business cards for networking: search_people (and get_company) return those cards, including email or phone when the person put a contact on their card to share it. A card without a public contact can still be reached with send_contact_request or from the booth page.
Always give the user the company or booth link from the result so they can visit the booth.
The user is signed in to their own Messe Capitolino account. With the write tools you can act for them: register their company, products, buyer or investor profile, book a free booth, so buyers and exhibitors can deal through their AI without opening the site. Every field is optional. Call write tools first without confirm to get a preview, show it, and only after the user agrees call again with confirm true. Never invent facts about the user's company; ask or use their website.`;

function env(k: string): string | undefined {
  try {
    // deno-lint-ignore no-explicit-any
    const g = globalThis as any;
    if (g.Deno?.env) return g.Deno.env.get(k) ?? undefined;
    return g.process?.env?.[k];
  } catch { return undefined; }
}

// ---------- DB (PostgREST, 공개 키, RLS 적용) ----------
async function db(path: string): Promise<any[]> {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}`, Accept: "application/json" },
  });
  if (!r.ok) throw new Error(`database error ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return await r.json();
}
// PostgREST or 필터용 안전한 검색어 (쉼표, 괄호, 별표 등 제거)
function term(q: unknown): string {
  return String(q ?? "").replace(/[,()*%\\:"'.]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}
const enc = encodeURIComponent;
function clampLimit(n: unknown, d = 10, max = 25) {
  const v = Math.floor(Number(n));
  return Number.isFinite(v) && v > 0 ? Math.min(v, max) : d;
}
const isUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
function companyUrl(c: any) { return `${SITE}/?company=${enc(c.slug || c.id)}`; }
function shapeCard(p: any) {
  const links = Object.fromEntries(Object.entries(p.links ?? {}).filter(([, v]) => typeof v === "string" && v));
  return {
    id: p.id, name: p.name, title: p.title || null, company: p.company_name || p.company_text || null,
    company_id: p.company_id || null, company_booth_url: p.company_id ? companyUrl({ id: p.company_id, slug: p.company_slug }) : null,
    country: p.country || null, role: p.role || null, email: p.email || null, phone: p.phone || null,
    links: Object.keys(links).length ? links : null,
  };
}
function shapeCompany(c: any) {
  return {
    id: c.id, slug: c.slug, name: c.name, name_en: c.name_en, roles: c.kinds?.length ? c.kinds : [c.primary_kind],
    country: c.country, sector: c.sector, categories: c.categories, tagline: c.line, about: c.about,
    website: c.website, logo_url: c.logo_url, verified_by_venue: !!c.verified, booth_url: companyUrl(c),
  };
}

// ---------- 도구 ----------
type Ctx = { token: string | null; user: any | null; base: string };
type Tool = { name: string; title: string; description: string; inputSchema: any; ann?: any; run: (a: any, ctx: Ctx) => Promise<any> };

const SECTORS = ["Wellness & Beauty", "Health & Bio", "Robotics", "Mobility & Energy", "Startups", "Home Appliances", "Mobile & Connectivity", "AI & Software", "Smart Home & IoT", "Gaming & XR", "Other"];
const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

// ---------- 2단계: 로그인한 사용자 본인 권한으로 쓰기 (RLS 그대로, 서비스 키 쓰지 않음) ----------
// 원칙: 모든 쓰기 도구는 confirm 이 true 가 아니면 저장하지 않고 미리보기만 돌려준다. 필수 항목 없음(석희 12/3 규칙).
async function udb(ctx: Ctx, path: string, init: RequestInit = {}): Promise<any> {
  if (!ctx.token || !ctx.user) throw new Error("Sign in required. Reconnect Messe Capitolino in your AI app and sign in with Google.");
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${ctx.token}`, Accept: "application/json", "Content-Type": "application/json", Prefer: "return=representation", ...(init.headers ?? {}) },
  });
  const t = await r.text();
  if (!r.ok) {
    if (t.includes("23505")) throw new Error("Already exists. Use the update option or check My page.");
    throw new Error(`database error ${r.status}: ${t.slice(0, 200)}`);
  }
  return t ? JSON.parse(t) : null;
}
const urpc = (ctx: Ctx, fn: string, args: any) => udb(ctx, `rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });
const s = (v: unknown, n = 400) => { const x = String(v ?? "").trim(); return x ? x.slice(0, n) : null; };
const iso2 = (v: unknown) => { const x = String(v ?? "").trim().toUpperCase(); return /^[A-Z]{2}$/.test(x) ? x : null; };
function domainOf(u: unknown): string | null {
  const x = String(u ?? "").trim(); if (!x) return null;
  try { return new URL(/^https?:\/\//i.test(x) ? x : `https://${x}`).hostname.replace(/^www\./, "").toLowerCase(); } catch { return null; }
}
function preview(action: string, data: any, note?: string) {
  return { saved: false, preview: true, action, data, next: "Show this to the user. If they agree, call the same tool again with the same fields and confirm: true.", ...(note ? { note } : {}) };
}
async function venueEdition(ctx: Ctx): Promise<string> {
  const r = await udb(ctx, "messe_editions?select=id&slug=eq.venue&limit=1");
  if (!r?.[0]?.id) throw new Error("venue edition not found");
  return r[0].id;
}
async function myCompanies(ctx: Ctx) {
  return await udb(ctx, `messe_company_members?select=company_id,role,status,messe_companies(id,slug,name,country,website,verified)&person_id=eq.${ctx.user.id}`) ?? [];
}
async function myAdminCompany(ctx: Ctx, companyId?: string) {
  const ms = (await myCompanies(ctx)).filter((m: any) => m.status === "active" && (!companyId || m.company_id === companyId));
  const m = ms.find((x: any) => x.role === "admin") ?? ms[0];
  if (!m) throw new Error("You have no company yet. Use upsert_my_company first.");
  return m;
}
// 부스 주: 월요일 시작, 지금부터 6주, 앞 3주만 예약 가능 (사이트와 같은 규칙, 한국 시간 기준)
function bookingWeeks() {
  const now = new Date(Date.now() + 9 * 3600e3); // KST
  const d0 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  d0.setUTCDate(d0.getUTCDate() - ((d0.getUTCDay() + 6) % 7));
  return Array.from({ length: 6 }, (_, i) => { const d = new Date(d0); d.setUTCDate(d0.getUTCDate() + 7 * i); return { week: i + 1, starts: d.toISOString().slice(0, 10), open: i < 3 }; });
}
const W = (destructive = false, idem = true) => ({ readOnlyHint: false, destructiveHint: destructive, idempotentHint: idem, openWorldHint: false });
const CONFIRM = { type: "boolean", description: "false or omitted: return a preview only. true: save. Always show the preview to the user and get their OK before sending true." };

const WRITE_TOOLS: Tool[] = [
  {
    name: "whoami",
    title: "My account",
    description: "Show the signed in Messe Capitolino user and the companies they belong to. Call this first before any write tool.",
    inputSchema: { type: "object", properties: {} },
    ann: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (_a, ctx) => {
      const ms = await myCompanies(ctx);
      const regs = await udb(ctx, `messe_registrations?select=kind,status,created_at&person_id=eq.${ctx.user.id}`) ?? [];
      return {
        user: { id: ctx.user.id, email: ctx.user.email, name: ctx.user.user_metadata?.full_name ?? null },
        companies: ms.map((m: any) => ({ company_id: m.company_id, role: m.role, status: m.status, name: m.messe_companies?.name, booth_url: m.messe_companies ? companyUrl(m.messe_companies) : null })),
        registrations: regs, my_page: `${SITE}/?my=1`,
      };
    },
  },
  {
    name: "upsert_my_company",
    title: "Create or update my company",
    description: "Create the user's company profile at Messe Capitolino, or update it if company_id is given. Every field is optional; a company name or a website alone is enough. Draft the intro from what the user told you or from their website, show the preview, then save with confirm true.",
    inputSchema: {
      type: "object",
      properties: {
        company_id: { type: "string", description: "Give it to update an existing company the user administers. Omit to create." },
        name: { type: "string" }, name_en: { type: "string" },
        website: { type: "string" }, country: { type: "string", description: "ISO 3166 alpha-2, e.g. KR" },
        sector: { type: "string", enum: SECTORS },
        roles: { type: "array", items: { type: "string", enum: ["exhibitor", "buyer", "distributor", "investor", "media", "influencer"] }, description: "Default exhibitor" },
        tagline: { type: "string", description: "One line, up to 400 characters" },
        about: { type: "string", description: "Full company introduction" },
        logo_url: { type: "string", description: "https link to a square logo image (PNG, JPG, SVG or WebP)" },
        confirm: CONFIRM,
      },
    },
    ann: W(false, true),
    run: async (a, ctx) => {
      const dm = domainOf(a.website);
      const kinds = Array.isArray(a.roles) && a.roles.length ? a.roles.slice(0, 6) : ["exhibitor"];
      const row: any = {
        name: s(a.name, 200) ?? dm ?? ctx.user?.user_metadata?.full_name ?? "Company", name_en: s(a.name_en, 200),
        domain: dm, website: dm ? `https://${dm}` : null, country: iso2(a.country),
        sector: SECTORS.includes(a.sector) ? a.sector : null, primary_kind: kinds[0], kinds,
        line: s(a.tagline ?? a.about, 400), about: s(a.about ?? a.tagline, 5000),
        logo_url: /^https:\/\/\S+$/i.test(String(a.logo_url ?? "")) ? String(a.logo_url).slice(0, 1000) : null,
      };
      if (a.company_id) {
        if (!isUuid(String(a.company_id))) throw new Error("bad company_id");
        await myAdminCompany(ctx, a.company_id);
        // 수정할 때는 사용자가 준 값만 바꾼다. 이름과 역할은 따로 말하지 않으면 그대로 둔다
        const given: Record<string, boolean> = { name: !!s(a.name, 200), kinds: Array.isArray(a.roles) && a.roles.length > 0, primary_kind: Array.isArray(a.roles) && a.roles.length > 0, line: !!(a.tagline ?? a.about), about: !!(a.about ?? a.tagline) };
        const patch = Object.fromEntries(Object.entries(row).filter(([k, v]) => v !== null && (given[k] ?? true)));
        if (!a.confirm) return preview("update_company", patch);
        // 로그인 사용자는 회사 표 전체 열을 읽을 수 없어서 돌려받지 않고, 저장 뒤 공개 열만 다시 읽는다
        await udb(ctx, `messe_companies?id=eq.${a.company_id}`, { method: "PATCH", body: JSON.stringify(patch), headers: { Prefer: "return=minimal" } });
        const [c] = await db(`messe_companies?select=${CO_COLS}&id=eq.${a.company_id}`).catch(() => [null]);
        return { saved: true, company: shapeCompany(c ?? { ...patch, id: a.company_id }) };
      }
      if (!a.confirm) return preview("create_company", row, "The company appears right away and the venue reviews it afterwards.");
      const [c] = await udb(ctx, "messe_companies?select=id,name,country", { method: "POST", body: JSON.stringify({ ...row, created_by: ctx.user.id }) });
      return { saved: true, company: shapeCompany(c), my_page: `${SITE}/?my=1` };
    },
  },
  {
    name: "upsert_my_product",
    title: "Add or update a product",
    description: "Add a product to the user's company booth, or update it if product_id is given. All fields optional.",
    inputSchema: {
      type: "object",
      properties: {
        product_id: { type: "string" }, company_id: { type: "string", description: "Omit to use the user's company" },
        name: { type: "string" }, category: { type: "string" }, summary: { type: "string" }, url: { type: "string" },
        price_text: { type: "string" }, moq: { type: "string" }, lead_time: { type: "string" },
        certifications: { type: "array", items: { type: "string" } }, hs_code: { type: "string" }, origin_country: { type: "string" },
        confirm: CONFIRM,
      },
    },
    ann: W(false, true),
    run: async (a, ctx) => {
      const m = await myAdminCompany(ctx, a.company_id);
      const row: any = {
        name: s(a.name, 200) ?? s(a.category, 200) ?? domainOf(a.url) ?? "Product", category: s(a.category, 120), summary: s(a.summary, 2000),
        url: a.url ? (/^https?:\/\//i.test(a.url) ? a.url : `https://${a.url}`) : null, price_text: s(a.price_text, 120), moq: s(a.moq, 120), lead_time: s(a.lead_time, 120),
        certifications: Array.isArray(a.certifications) ? a.certifications.slice(0, 20).map((x: any) => String(x).slice(0, 40)) : null,
        hs_code: s(a.hs_code, 20), origin_country: iso2(a.origin_country),
      };
      const clean = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null));
      if (a.product_id) {
        if (!isUuid(String(a.product_id))) throw new Error("bad product_id");
        if (!a.confirm) return preview("update_product", clean);
        const [p] = await udb(ctx, `messe_products?id=eq.${a.product_id}&company_id=eq.${m.company_id}`, { method: "PATCH", body: JSON.stringify(clean) });
        return { saved: !!p, product: p ?? null };
      }
      if (!a.confirm) return preview("create_product", { company: m.messe_companies?.name, ...clean });
      const [p] = await udb(ctx, "messe_products", { method: "POST", body: JSON.stringify({ company_id: m.company_id, ...clean }) });
      return { saved: true, product: p, booth_url: m.messe_companies ? companyUrl(m.messe_companies) : null };
    },
  },
  {
    name: "register_as",
    title: "Register as buyer, investor or exhibitor",
    description: "Register the signed in user at the venue as a buyer, investor or exhibitor (visitor registration, not a booth). All fields optional. Buyer and investor: what they look for (interest), company, country.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["buyer", "investor", "exhibitor"] },
        name: { type: "string", description: "Person name and title" }, company: { type: "string" }, country: { type: "string", description: "ISO2" },
        interest: { type: "string", description: "Products or sectors they are looking for, or investment focus" },
        website: { type: "string" },
        confirm: CONFIRM,
      },
      required: ["kind"],
    },
    ann: W(false, true),
    run: async (a, ctx) => {
      if (!["buyer", "investor", "exhibitor"].includes(a.kind)) throw new Error("kind must be buyer, investor or exhibitor");
      if (!ctx.user) throw new Error("Sign in required.");
      const answers: any = a.kind === "exhibitor"
        ? { "Company name": s(a.company, 200), Country: iso2(a.country), Website: s(a.website, 300), desc: s(a.interest, 2000), Email: ctx.user.email, "Name and title": s(a.name, 200) }
        : { n: s(a.name, 200), c: s(a.company, 200), k: iso2(a.country), i: s(a.interest, 2000), e: ctx.user.email };
      const clean = Object.fromEntries(Object.entries(answers).filter(([, v]) => v !== null));
      if (!a.confirm) return preview(`register_${a.kind}`, clean, "By saving, the user agrees to the venue privacy policy and terms (2026-11-30).");
      const ed = await venueEdition(ctx);
      try {
        await udb(ctx, "messe_registrations", { method: "POST", body: JSON.stringify({ edition_id: ed, person_id: ctx.user.id, kind: a.kind, answers: clean, status: "registered" }) });
      } catch (e) { if (!String((e as Error).message).startsWith("Already exists")) throw e; return { saved: false, already_registered: true }; }
      try {
        await udb(ctx, "messe_consents", { method: "POST", body: JSON.stringify([{ person_id: ctx.user.id, kind: "privacy", version: "2026-11-30", granted: true }, { person_id: ctx.user.id, kind: "terms", version: "2026-11-30", granted: true }]) });
      } catch { /* 이미 동의 */ }
      return { saved: true, kind: a.kind, my_page: `${SITE}/?my=1` };
    },
  },
  {
    name: "booth_status",
    title: "Booth spots and my booking",
    description: "Show which booth spots are taken this period, the user's own hold or booking, and which weeks can be booked. Spots are named like C14 (row letter and number from the entrance). Booths are free, first come first served.",
    inputSchema: { type: "object", properties: {} },
    ann: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (_a, ctx) => {
      const ed = await venueEdition(ctx);
      const taken = await urpc(ctx, "messe_spot_taken", { ed }) ?? [];
      return {
        weeks: bookingWeeks(), taken: taken.filter((r: any) => !r.mine).map((r: any) => r.code),
        mine: taken.filter((r: any) => r.mine), pick_on_map: `${SITE}/?reg=booth`,
        how: "Pick a free spot code (or let the user pick on the map link), then reserve_booth with action hold, then submit.",
      };
    },
  },
  {
    name: "reserve_booth",
    title: "Hold, submit or cancel my booth",
    description: "Booth booking for the signed in user. hold: keep a spot for 15 minutes for a week (one hold per person). submit: confirm the held spot with booth info (all optional). cancel: release it. Show a preview first.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["hold", "submit", "cancel"] },
        code: { type: "string", description: "Spot code like C14" },
        week: { type: "integer", minimum: 1, maximum: 3, description: "1 = this week. Only weeks 1 to 3 are open" },
        company: { type: "string" }, country: { type: "string" }, website: { type: "string" },
        intro: { type: "string", description: "Up to 400 characters" },
        images: { type: "array", items: { type: "string" }, description: "Public image URLs" },
        confirm: CONFIRM,
      },
      required: ["action", "code"],
    },
    ann: W(true, false),
    run: async (a, ctx) => {
      const code = String(a.code ?? "").trim().toUpperCase();
      if (!/^[A-Z]{1,2}\d{1,3}$/.test(code)) throw new Error("bad spot code, expected like C14");
      const ed = await venueEdition(ctx);
      if (a.action === "hold") {
        const wk = bookingWeeks().find((w) => w.week === (Number(a.week) || 1));
        if (!wk?.open) throw new Error("that week is not open yet");
        if (!a.confirm) return preview("hold_booth", { code, week_starts: wk.starts, hold_minutes: 15 });
        const d = await urpc(ctx, "messe_spot_hold", { ed, c: code, w: wk.starts });
        return { saved: !!d?.ok, result: d };
      }
      if (a.action === "submit") {
        const info: any = { co: s(a.company, 200), cc: iso2(a.country), web: s(a.website, 300), line: s(a.intro, 400), imgs: Array.isArray(a.images) ? a.images.filter((u: any) => /^https:\/\//.test(u)).slice(0, 8) : undefined };
        const clean = Object.fromEntries(Object.entries(info).filter(([, v]) => v !== null && v !== undefined));
        if (!a.confirm) return preview("submit_booth", { code, info: clean }, "The booth shows right away and the venue reviews it afterwards.");
        let d;
        try { d = await urpc(ctx, "messe_spot_submit", { ed, c: code, info: clean }); }
        catch { d = await urpc(ctx, "messe_spot_submit", { ed, c: code }); }
        return { saved: !!d, result: d, hall: `${SITE}/` };
      }
      if (a.action === "cancel") {
        if (!a.confirm) return preview("cancel_booth", { code });
        await urpc(ctx, "messe_spot_cancel", { ed, c: code });
        return { saved: true, cancelled: code };
      }
      throw new Error("action must be hold, submit or cancel");
    },
  },
  {
    name: "save_card",
    title: "Save a business card",
    description: "Save a company's card to the user's card book (to follow up later). Give company_id from search results. Optional note and follow up date.",
    inputSchema: {
      type: "object",
      properties: { company_id: { type: "string" }, note: { type: "string" }, follow_up: { type: "string", description: "YYYY-MM-DD" }, confirm: CONFIRM },
      required: ["company_id"],
    },
    ann: W(false, true),
    run: async (a, ctx) => {
      if (!isUuid(String(a.company_id))) throw new Error("bad company_id");
      const [c] = await db(`messe_companies?select=${CO_COLS}&id=eq.${a.company_id}&status=eq.active`);
      if (!c) throw new Error("company not found");
      const row = { owner: ctx.user?.id, card_key: `co_${c.id}`, booth_id: c.id, company_name: c.name, cc: c.country, note: s(a.note, 1000), follow_up: /^\d{4}-\d{2}-\d{2}$/.test(a.follow_up ?? "") ? a.follow_up : null, updated_at: new Date().toISOString() };
      if (!a.confirm) return preview("save_card", { company: c.name, note: row.note, follow_up: row.follow_up });
      await udb(ctx, "messe_saved_cards?on_conflict=owner,card_key", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(row) });
      return { saved: true, company: c.name, card_book: `${SITE}/?my=1` };
    },
  },
  {
    name: "my_stats",
    title: "My booth stats",
    description: "Booth views and how many visitors saved the card, for companies the user belongs to.",
    inputSchema: { type: "object", properties: {} },
    ann: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (_a, ctx) => ({ stats: await urpc(ctx, "messe_my_company_stats", {}) ?? [] }),
  },
  // ---- 교류: 사이트 접속 없이 AI끼리 찾고 연락 (DB db/mcp_exchange_draft.sql 적용 후 동작) ----
  {
    name: "post_sourcing_request",
    title: "Post what I am looking for",
    description: "Buyer side: publish a sourcing request (what product, quantity, origin, deadline) so exhibitors and their AI can find it and respond. Ask about at most these five things: what, quantity, origin country, needed by, details. Either what or details is enough.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "What they want to buy" }, quantity: { type: "string" },
        target_countries: { type: "array", items: { type: "string" }, description: "Preferred origin, ISO2" },
        needed_by: { type: "string", description: "YYYY-MM-DD" }, details: { type: "string" },
        request_id: { type: "string", description: "Give to update, or with close true to close it" }, close: { type: "boolean" },
        confirm: CONFIRM,
      },
    },
    ann: W(false, false),
    run: async (a, ctx) => {
      if (a.request_id && a.close) {
        if (!isUuid(String(a.request_id))) throw new Error("bad request_id");
        if (!a.confirm) return preview("close_sourcing_request", { request_id: a.request_id });
        await udb(ctx, `messe_sourcing_requests?id=eq.${a.request_id}`, { method: "PATCH", body: JSON.stringify({ status: "closed", updated_at: new Date().toISOString() }) });
        return { saved: true, closed: a.request_id };
      }
      const mine = (await myCompanies(ctx)).find((m: any) => m.status === "active");
      const row: any = {
        title: s(a.title, 200), details: s(a.details, 4000),
        target_countries: Array.isArray(a.target_countries) ? a.target_countries.map(iso2).filter(Boolean) : null,
        buyer_country: mine?.messe_companies?.country ?? null, company_id: mine?.company_id ?? null,
        quantity: s(a.quantity, 120), needed_by: /^\d{4}-\d{2}-\d{2}$/.test(a.needed_by ?? "") ? a.needed_by : null,
      };
      const clean = Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null));
      if (!clean.title && !clean.details) throw new Error("Say what they are looking for (title or details).");
      if (!a.confirm) return preview(a.request_id ? "update_sourcing_request" : "post_sourcing_request", clean, "It becomes visible to all exhibitors. Your contact details stay hidden until you accept a reply.");
      if (a.request_id) {
        const [r] = await udb(ctx, `messe_sourcing_requests?id=eq.${a.request_id}`, { method: "PATCH", body: JSON.stringify({ ...clean, updated_at: new Date().toISOString() }) });
        return { saved: !!r, request: r };
      }
      const [r] = await udb(ctx, "messe_sourcing_requests", { method: "POST", body: JSON.stringify(clean) });
      return { saved: true, request: r };
    },
  },
  {
    name: "search_sourcing_requests",
    title: "Find buyer requests",
    description: "Exhibitor side: find open sourcing requests from buyers by keyword, sector or buyer country, so the exhibitor can answer with send_contact_request.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, sector: { type: "string", enum: SECTORS }, buyer_country: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 25 } } },
    ann: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (a, ctx) => ({
      requests: await urpc(ctx, "messe_open_sourcing", { q: term(a.query) || null, sec: SECTORS.includes(a.sector) ? a.sector : null, bc: iso2(a.buyer_country), lim: clampLimit(a.limit) }) ?? [],
    }),
  },
  {
    name: "send_contact_request",
    title: "Contact a company or buyer",
    description: "Send an inquiry, meeting request, quote or offer to a company (company_id) or as a reply to a buyer's sourcing request (request_id). Contact details are shared only after the other side accepts. Limit 30 per day.",
    inputSchema: {
      type: "object",
      properties: {
        company_id: { type: "string" }, request_id: { type: "string" },
        kind: { type: "string", enum: ["inquiry", "meeting", "quote", "offer"] },
        message: { type: "string" }, confirm: CONFIRM,
      },
      required: ["message"],
    },
    ann: W(false, false),
    run: async (a, ctx) => {
      const to_company = a.company_id && isUuid(String(a.company_id)) ? a.company_id : null;
      const to_request = a.request_id && isUuid(String(a.request_id)) ? a.request_id : null;
      if (!to_company && !to_request) throw new Error("give company_id or request_id");
      const mine = (await myCompanies(ctx)).find((m: any) => m.status === "active");
      const row = { to_company, to_request, from_company: mine?.company_id ?? null, kind: ["inquiry", "meeting", "quote", "offer"].includes(a.kind) ? a.kind : "inquiry", message: s(a.message, 4000) ?? "Hello" };
      if (!a.confirm) return preview("send_contact_request", { ...row, from: mine?.messe_companies?.name ?? ctx.user.email });
      const [r] = await udb(ctx, "messe_contact_requests", { method: "POST", body: JSON.stringify(row) });
      return { saved: true, request_id: r?.id, status: r?.status };
    },
  },
  {
    name: "my_inbox",
    title: "My requests inbox",
    description: "Contact requests the user received (for their company or their sourcing requests) and the ones they sent, with status. For accepted ones the other side's contact is included.",
    inputSchema: { type: "object", properties: { box: { type: "string", enum: ["received", "sent", "all"] } } },
    ann: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    run: async (a, ctx) => {
      const rows = await udb(ctx, "messe_contact_requests?select=id,kind,message,status,reply,created_at,answered_at,from_person,to_company,to_request,from_co:messe_companies!from_company(id,name,country),to_co:messe_companies!to_company(id,name)&order=created_at.desc&limit=50") ?? [];
      const box = a.box ?? "all";
      const out = [];
      for (const r of rows) {
        const sent = r.from_person === ctx.user.id;
        if ((box === "received" && sent) || (box === "sent" && !sent)) continue;
        const item: any = { id: r.id, direction: sent ? "sent" : "received", kind: r.kind, message: r.message, status: r.status, reply: r.reply, from: r.from_co?.name ?? null, to: r.to_co?.name ?? (r.to_request ? "sourcing request" : null), created_at: r.created_at };
        if (r.status === "accepted") { try { item.contact = (await urpc(ctx, "messe_cr_contact", { rid: r.id }))?.[0] ?? null; } catch { /* */ } }
        out.push(item);
      }
      return { requests: out };
    },
  },
  {
    name: "answer_contact_request",
    title: "Accept or decline a request",
    description: "Accept or decline a received contact request, with an optional reply. Accepting shares both sides' contact details.",
    inputSchema: { type: "object", properties: { request_id: { type: "string" }, accept: { type: "boolean" }, reply: { type: "string" }, confirm: CONFIRM }, required: ["request_id", "accept"] },
    ann: W(false, true),
    run: async (a, ctx) => {
      if (!isUuid(String(a.request_id))) throw new Error("bad request_id");
      const reply = s(a.reply, 4000);
      if (!a.confirm) return preview("answer_contact_request", { accept: !!a.accept, reply }, a.accept ? "Accepting shares your name, email and company with the sender." : undefined);
      const st = await urpc(ctx, "messe_cr_answer", { rid: a.request_id, accept: !!a.accept, reply_text: reply });
      return { saved: true, status: st };
    },
  },
];

// 바이어와 참가기업 교류 도구. 교류 표가 운영 DB에 적용되기 전에는 숨긴다 (석희 12/3). 켤 때 MCP_EXCHANGE=on
const EXCHANGE = new Set(["post_sourcing_request", "search_sourcing_requests", "send_contact_request", "my_inbox", "answer_contact_request"]);
const liveTools = () => env("MCP_EXCHANGE") === "on" ? tools : tools.filter((t) => !EXCHANGE.has(t.name));
const tools: Tool[] = [
  {
    name: "search_companies",
    title: "Search companies",
    description: "Search companies at Messe Capitolino (exhibitors, buyers, distributors, investors, media) by keyword, role, country or sector. Returns public profiles with booth links. Use it when a buyer or investor asks for suppliers or companies that match their needs.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keywords matched against company name, tagline, about and sector, e.g. 'wellness device', 'cosmetics OEM'." },
        role: { type: "string", enum: ["exhibitor", "buyer", "distributor", "investor", "media", "partner", "influencer"], description: "Only companies with this role." },
        country: { type: "string", description: "ISO 3166 alpha 2 country code, e.g. KR, US, AE." },
        sector: { type: "string", enum: SECTORS, description: "Only companies in this industry category, the same categories used on the site." },
        verified_only: { type: "boolean", description: "Only companies the venue has verified." },
        limit: { type: "integer", minimum: 1, maximum: 25, default: 10 },
      },
      additionalProperties: false,
    },
    run: async (a) => {
      let p = `messe_companies?select=${CO_COLS}&status=eq.active&order=verified.desc,name.asc&limit=${clampLimit(a.limit)}`;
      const q = term(a.query);
      if (q) {
        const w = enc(`*${q}*`);
        p += `&or=(name.ilike.${w},name_en.ilike.${w},line.ilike.${w},about.ilike.${w},sector.ilike.${w})`;
      }
      if (a.role) p += `&kinds=cs.${enc(`{${term(a.role)}}`)}`;
      if (a.country) p += `&country=eq.${enc(term(a.country).toUpperCase())}`;
      if (a.sector && SECTORS.includes(a.sector)) p += `&sector=eq.${enc(a.sector)}`;
      if (a.verified_only) p += `&verified=is.true`;
      const rows = await db(p);
      return { count: rows.length, companies: rows.map(shapeCompany) };
    },
  },
  {
    name: "search_people",
    title: "Search business cards",
    description: "Search the business cards people published at Messe Capitolino (exhibitors, buyers, investors, distributors, media, visitors) by name, title, company, role or country, for networking. Each card has name, title, company, country, role, channel links, and email or phone when the person made them public on their card. Use company_id to list the people of one company.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words matched against name, title and company, e.g. 'sales director', 'KAISAR'." },
        role: { type: "string", enum: ["visitor", "exhibitor", "buyer", "distributor", "investor", "media", "partner", "influencer"], description: "Only cards with this role." },
        country: { type: "string", description: "ISO alpha 2 country code." },
        company_id: { type: "string", description: "Company id from search_companies, to list its people." },
        limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
      },
      additionalProperties: false,
    },
    run: async (a, ctx) => {
      const rows = await urpc(ctx, "messe_people_public", {
        p_q: term(a.query) || null, p_role: term(a.role) || null, p_country: iso2(a.country),
        p_company: isUuid(String(a.company_id ?? "")) ? a.company_id : null, p_limit: Math.min(Math.max(Number(a.limit) || 20, 1), 50),
      }) ?? [];
      return { count: rows.length, cards: rows.map(shapeCard), note: "Cards without email or phone: use send_contact_request to reach the person through the venue." };
    },
  },
  {
    name: "get_company",
    title: "Get company details",
    description: "Get one company's full public profile at Messe Capitolino: about, products with trade terms (MOQ, lead time, certifications, HS code), booth content and media. Pass the id or slug from search results.",
    inputSchema: {
      type: "object",
      properties: { company: { type: "string", description: "Company id (uuid) or slug." } },
      required: ["company"],
      additionalProperties: false,
    },
    run: async (a, ctx) => {
      const key = String(a.company ?? "").trim();
      if (!key) throw new Error("company is required");
      const f = isUuid(key) ? `id=eq.${key}` : `slug=eq.${enc(term(key))}`;
      const [c] = await db(`messe_companies?select=${CO_COLS}&status=eq.active&${f}&limit=1`);
      if (!c) return { found: false, message: "No public company with that id or slug. Try search_companies." };
      const [products, booths, media] = await Promise.all([
        db(`messe_products?select=${PROD_COLS}&company_id=eq.${c.id}&published=is.true&order=sort.asc&limit=50`),
        db(`messe_booths?select=edition_id,template,headline,body,cta_label,cta_url&company_id=eq.${c.id}&published=is.true`),
        db(`messe_media?select=kind,url,title,alt,product_id&company_id=eq.${c.id}&order=sort.asc&limit=30`),
      ]);
      let people: any[] | undefined;
      if (ctx?.token && ctx?.user) { try { people = ((await urpc(ctx, "messe_people_public", { p_company: c.id, p_limit: 20 })) ?? []).map(shapeCard); } catch { /* */ } }
      return {
        found: true, company: shapeCompany(c), ...(people ? { people } : {}),
        products: products.map(({ company_id: _x, ...p }) => p),
        booths, media,
        contact_note: "people lists the business cards of this company's members, with email or phone where they made it public. Otherwise use send_contact_request or the booth page.",
      };
    },
  },
  {
    name: "search_products",
    title: "Search products",
    description: "Search products shown by exhibitors at Messe Capitolino by keyword, category, origin country or certification. Each result includes the exhibiting company and its booth link.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keywords matched against product name, summary and category." },
        category: { type: "string", description: "Category keyword." },
        sector: { type: "string", enum: SECTORS, description: "Only products from companies in this industry category." },
        origin_country: { type: "string", description: "ISO alpha 2 country of origin." },
        certification: { type: "string", description: "Exact certification label, e.g. 'CE', 'FDA', 'KC'." },
        limit: { type: "integer", minimum: 1, maximum: 25, default: 10 },
      },
      additionalProperties: false,
    },
    run: async (a) => {
      let p = `messe_products?select=${PROD_COLS},company:messe_companies!inner(${CO_COLS},status)&published=is.true&company.status=eq.active&order=sort.asc&limit=${clampLimit(a.limit)}`;
      const q = term(a.query);
      if (q) {
        const w = enc(`*${q}*`);
        p += `&or=(name.ilike.${w},name_en.ilike.${w},summary.ilike.${w},category.ilike.${w},subcategory.ilike.${w})`;
      }
      if (a.sector && SECTORS.includes(a.sector)) p += `&company.sector=eq.${enc(a.sector)}`;
      if (a.category) p += `&category=ilike.${enc(`*${term(a.category)}*`)}`;
      if (a.origin_country) p += `&origin_country=eq.${enc(term(a.origin_country).toUpperCase())}`;
      if (a.certification) p += `&certifications=cs.${enc(`{"${term(a.certification)}"}`)}`;
      const rows = await db(p);
      return {
        count: rows.length,
        products: rows.map(({ company, company_id: _x, ...pr }) => ({ ...pr, company: shapeCompany(company) })),
      };
    },
  },
  {
    name: "list_fairs",
    title: "List fairs and events",
    description: "List the fairs held at Messe Capitolino: the permanent exhibition and named fairs with their dates, sectors and halls.",
    inputSchema: {
      type: "object",
      properties: { include_closed: { type: "boolean", description: "Also list fairs that already ended.", default: false } },
      additionalProperties: false,
    },
    run: async (a) => {
      let p = `messe_editions?select=${ED_COLS}&order=starts_at.asc.nullsfirst`;
      if (!a.include_closed) p += `&status=in.(open,live,planning)`;
      const rows = await db(p);
      return { count: rows.length, fairs: rows };
    },
  },
  {
    name: "get_venue_info",
    title: "About the venue",
    description: "What Messe Capitolino is, how to visit, and how companies, buyers and investors take part.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    run: async () => ({
      name: "Messe Capitolino", url: SITE, operator: "DARAM Inc. (Republic of Korea)",
      what: "An online 3D B2B exhibition and convention center set in ancient Rome. The venue is open all year and hosts named trade fairs for set periods.",
      visit: `Open ${SITE} in a desktop or mobile browser. Walk the halls, open booths, and sign in with Google to exchange business cards, send inquiries and request meetings.`,
      exhibit: "Companies register their company, apply for a booth in a fair, choose a spot on the floor plan and fill in their booth (logo, images, products, trade terms).",
      buyers_and_investors: "Buyers, distributors and investors register with their company. The venue verifies them before granting buyer or investor badges.",
      privacy: "A visitor's contact details reach an exhibitor only when the visitor agrees to share them with that exhibitor.",
    }),
  },
  // ChatGPT 연결과 깊은 검색 호환용 (search, fetch 이름과 모양이 정해져 있음)
  {
    name: "search",
    title: "Search Messe Capitolino",
    description: "Search companies and products at Messe Capitolino. Returns a list of results with id, title and url. Use fetch with a result id to read the full record.",
    inputSchema: {
      type: "object", properties: { query: { type: "string", description: "Search keywords." } },
      required: ["query"], additionalProperties: false,
    },
    run: async (a) => {
      const q = term(a.query);
      const w = enc(`*${q}*`);
      const [cos, prods] = await Promise.all([
        db(`messe_companies?select=${CO_COLS}&status=eq.active&or=(name.ilike.${w},name_en.ilike.${w},line.ilike.${w},about.ilike.${w},sector.ilike.${w})&limit=10`),
        db(`messe_products?select=id,name,name_en,summary,company:messe_companies!inner(id,slug,name,status)&published=is.true&company.status=eq.active&or=(name.ilike.${w},name_en.ilike.${w},summary.ilike.${w},category.ilike.${w})&limit=10`),
      ]);
      const results = [
        ...cos.map((c) => ({ id: `company:${c.id}`, title: c.name_en ? `${c.name} (${c.name_en})` : c.name, url: companyUrl(c), text: c.line ?? "" })),
        ...prods.map((p) => ({ id: `product:${p.id}`, title: `${p.name_en || p.name} by ${p.company.name}`, url: companyUrl(p.company), text: p.summary ?? "" })),
      ];
      return { results };
    },
  },
  {
    name: "fetch",
    title: "Fetch a Messe Capitolino record",
    description: "Fetch the full record for an id returned by search (company:<id> or product:<id>).",
    inputSchema: {
      type: "object", properties: { id: { type: "string", description: "Result id from search." } },
      required: ["id"], additionalProperties: false,
    },
    run: async (a, ctx) => {
      const [kind, id] = String(a.id ?? "").split(":");
      if (!isUuid(id ?? "")) throw new Error("unknown id");
      if (kind === "company") {
        const d = await tools.find((t) => t.name === "get_company")!.run({ company: id }, ctx);
        if (!d.found) throw new Error("not found");
        return { id: a.id, title: d.company.name, url: d.company.booth_url, text: JSON.stringify(d, null, 1), metadata: { type: "company" } };
      }
      if (kind === "product") {
        const [p] = await db(`messe_products?select=${PROD_COLS},company:messe_companies!inner(${CO_COLS},status)&id=eq.${id}&published=is.true&company.status=eq.active`);
        if (!p) throw new Error("not found");
        const { company, company_id: _x, ...pr } = p;
        const c = shapeCompany(company);
        return { id: a.id, title: pr.name_en || pr.name, url: c.booth_url, text: JSON.stringify({ product: pr, company: c }, null, 1), metadata: { type: "product" } };
      }
      throw new Error("unknown id");
    },
  },
  ...WRITE_TOOLS,
];

// ---------- MCP JSON-RPC ----------
async function rpc(msg: any, ctx: Ctx): Promise<any | null> {
  const { id, method, params } = msg ?? {};
  const isNote = id === undefined || id === null;
  const ok = (result: any) => ({ jsonrpc: "2.0", id, result });
  const err = (code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
  try {
    switch (method) {
      case "initialize": {
        const want = params?.protocolVersion;
        return ok({
          protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { ...SERVER, title: "Messe Capitolino", websiteUrl: SITE },
          instructions: INSTRUCTIONS,
        });
      }
      case "ping": return ok({});
      case "tools/list":
        return ok({
          tools: liveTools().map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: { title: t.title, ...(t.ann ?? RO) } })),
        });
      case "tools/call": {
        const t = liveTools().find((x) => x.name === params?.name);
        if (!t) return err(-32602, `Unknown tool: ${params?.name}`);
        try {
          const out = await t.run(params?.arguments ?? {}, ctx);
          return ok({ content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out, isError: false });
        } catch (e) {
          return ok({ content: [{ type: "text", text: `Error: ${(e as Error).message}` }], isError: true });
        }
      }
      case "resources/list": return ok({ resources: [] });
      case "prompts/list": return ok({ prompts: [] });
      default:
        if (isNote) return null; // notifications/initialized 등
        return err(-32601, `Method not found: ${method}`);
    }
  } catch (e) {
    return err(-32603, (e as Error).message);
  }
}

// ---------- 사용 집계 (석희 12/3 요청: 몇 명이 연결했나). 서비스 키로 messe_mcp_usage 에만 기록, 실패해도 응답에 영향 없음 ----------
const SERVICE_KEY = env("SUPABASE_SERVICE_ROLE_KEY");
const TEST_USERS = new Set((env("MCP_TEST_USERS") ?? "").split(",").map((x) => x.trim()).filter(Boolean));
async function sha(x: string): Promise<string> {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(x));
  return Array.from(new Uint8Array(b)).slice(0, 12).map((v) => v.toString(16).padStart(2, "0")).join("");
}
function aiName(ua: string): string {
  if (/claude|anthropic/i.test(ua)) return "Claude";
  if (/openai|chatgpt/i.test(ua)) return "ChatGPT";
  if (/grok|xai/i.test(ua)) return "Grok";
  if (/gemini|google/i.test(ua)) return "Gemini";
  if (/cursor/i.test(ua)) return "Cursor";
  return "other";
}
function logUsage(req: Request, msgs: any[], server: string, userId: string | null) {
  if (!SERVICE_KEY) return;
  const work = (async () => {
    const ua = (req.headers.get("user-agent") ?? "").slice(0, 200);
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
    const ipHash = ip ? await sha(`${ip}|${SUPABASE_URL}`) : null;
    const test = !!req.headers.get("x-messe-test") || /curl|python|node|undici|deno|axios|go-http|wget|postman|insomnia/i.test(ua) || (!!userId && TEST_USERS.has(userId));
    const rows = msgs.filter((m) => m && typeof m.method === "string" && m.method !== "notifications/initialized" && m.method !== "ping").map((m) => ({
      server, method: m.method.slice(0, 60),
      tool: m.method === "tools/call" ? String(m.params?.name ?? "").slice(0, 60) : null,
      client: m.method === "initialize" ? String(m.params?.clientInfo?.name ?? "").slice(0, 80) || null : null,
      client_version: m.method === "initialize" ? String(m.params?.clientInfo?.version ?? "").slice(0, 40) || null : null,
      // 계정과 연결된 행에는 브라우저 정보 대신 AI 이름만 남긴다 (사이트 원칙)
      user_agent: userId ? aiName(ua) : ua || null, ip_hash: ipHash, user_id: userId, test,
    }));
    if (!rows.length) return;
    await fetch(`${SUPABASE_URL}/rest/v1/messe_mcp_usage`, {
      method: "POST",
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify(rows),
    });
  })().catch(() => {});
  // deno-lint-ignore no-explicit-any
  const er = (globalThis as any).EdgeRuntime;
  if (er?.waitUntil) er.waitUntil(work);
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS, DELETE",
  "Access-Control-Allow-Headers": "authorization, content-type, mcp-session-id, mcp-protocol-version, x-client-info, apikey",
  "Access-Control-Expose-Headers": "mcp-session-id",
};

// ---------- OAuth (Supabase Auth OAuth 2.1 서버가 인가 서버, 이 함수는 보호 자원) ----------
// 바깥 주소. 프록시(예 mcp 도메인)로 옮기면 MCP_PUBLIC_URL 비밀값만 바꾼다
const PUBLIC_URL = (env("MCP_PUBLIC_URL") ?? `${SUPABASE_URL}/functions/v1/messe-mcp-v2`).replace(/\/$/, "");
function baseUrl(_req: Request): string { return PUBLIC_URL; }
async function userFromToken(token: string): Promise<any | null> {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}` } });
  return r.ok ? await r.json() : null;
}
function unauthorized(base: string, why: string): Response {
  return new Response(JSON.stringify({ error: "unauthorized", error_description: why }), {
    status: 401,
    headers: { ...CORS, "content-type": "application/json", "WWW-Authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource", scope="${SCOPES.join(" ")}"` },
  });
}

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const base = baseUrl(req);
  if (new URL(req.url).pathname.includes("/.well-known/oauth-protected-resource")) {
    return Response.json({ resource: base, authorization_servers: [AUTH_ISSUER], scopes_supported: SCOPES, bearer_methods_supported: ["header"], resource_name: "Messe Capitolino", resource_documentation: `${SITE}/ai/` }, { headers: CORS });
  }
  if (req.method === "GET") {
    if ((req.headers.get("accept") ?? "").includes("text/event-stream")) return new Response(null, { status: 405, headers: CORS });
    return new Response(JSON.stringify({ name: "Messe Capitolino MCP server v2 (sign in)", site: SITE }), { headers: { ...CORS, "content-type": "application/json" } });
  }
  if (req.method === "DELETE") return new Response(null, { status: 200, headers: CORS });
  if (req.method !== "POST") return new Response(null, { status: 405, headers: CORS });
  // v2 는 로그인 필수 (연결할 때 한 번 로그인). 조회 도구도 로그인 뒤 그대로 쓸 수 있다
  const auth = req.headers.get("authorization") ?? "";
  const token = /^Bearer\s+(.+)$/i.exec(auth)?.[1] ?? null;
  if (!token || token === ANON_KEY) return unauthorized(base, "Sign in with your Messe Capitolino account");
  const user = await userFromToken(token);
  if (!user?.id) return unauthorized(base, "Session expired, sign in again");
  const ctx: Ctx = { token, user, base };
  let body: any;
  try { body = await req.json(); } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400, headers: CORS });
  }
  const batch = Array.isArray(body);
  logUsage(req, batch ? body : [body], "v2", user.id);
  const outs = (await Promise.all((batch ? body : [body]).map((m: any) => rpc(m, ctx)))).filter((x) => x !== null);
  if (!outs.length) return new Response(null, { status: 202, headers: CORS });
  return Response.json(batch ? outs : outs[0], { headers: CORS });
}

// deno-lint-ignore no-explicit-any
const G = globalThis as any;
if (G.Deno?.serve) G.Deno.serve(handle);
