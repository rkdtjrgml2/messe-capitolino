// Messe Capitolino MCP server (1단계: 공개 읽기 도구)
// Supabase Edge Function. 원격 MCP Streamable HTTP, 상태 없음, JSON 응답.
// Claude, ChatGPT, Gemini 등 MCP 클라이언트가 https://<project>.supabase.co/functions/v1/messe-mcp 로 연결.
// 1단계는 로그인 없이 공개된 회사, 제품, 부스, 행사만 읽는다. 공개 열만 고른다 (사업자번호, 만든 사람 등 제외).

const SUPABASE_URL = env("SUPABASE_URL") ?? "https://cjlzuojkuzsqgvvymxaq.supabase.co";
// 사이트(messe.capitolino.org)에 이미 공개된 공개 키. RLS가 권한을 지킴
const ANON_KEY = env("MESSE_PUBLIC_KEY") ?? "sb_publishable_ZRpU6JpWT93AfNG_L9aqZA_wsnY1Wph";
const SITE = "https://messe.capitolino.org";
const SERVER = { name: "messe-capitolino", version: "0.1.0" };
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const CO_COLS = "id,slug,name,name_en,primary_kind,kinds,country,sector,categories,line,about,logo_url,website,verified";
const PROD_COLS = "id,company_id,name,name_en,category,subcategory,summary,body,price_text,moq,lead_time,certifications,hs_code,origin_country,url";
const ED_COLS = "id,code,slug,title,title_en,kind,status,starts_at,ends_at,series,sectors,halls,about,host_type,organizer_name";

const INSTRUCTIONS = `Messe Capitolino (${SITE}) is an online 3D B2B exhibition and convention center operated by DARAM Inc. (Korea). It is open all year, and named trade fairs run inside it for set periods.
Use these tools to find exhibiting companies, their products and booths, and the fairs held at the venue. Results contain public profile data only. Personal contact details of people are never returned; contact goes through the venue (booth inquiry or meeting request on the site), and an exhibitor receives a visitor's details only when that visitor agreed.
Always give the user the company or booth link from the result so they can visit the booth.`;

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
function shapeCompany(c: any) {
  return {
    id: c.id, slug: c.slug, name: c.name, name_en: c.name_en, roles: c.kinds?.length ? c.kinds : [c.primary_kind],
    country: c.country, sector: c.sector, categories: c.categories, tagline: c.line, about: c.about,
    website: c.website, logo_url: c.logo_url, verified_by_venue: !!c.verified, booth_url: companyUrl(c),
  };
}

// ---------- 도구 ----------
type Tool = { name: string; title: string; description: string; inputSchema: any; run: (a: any) => Promise<any> };

const SECTORS = ["Wellness & Beauty", "Health & Bio", "Robotics", "Mobility & Energy", "Startups", "Home Appliances", "Mobile & Connectivity", "AI & Software", "Smart Home & IoT", "Gaming & XR", "Other"];
const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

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
    name: "get_company",
    title: "Get company details",
    description: "Get one company's full public profile at Messe Capitolino: about, products with trade terms (MOQ, lead time, certifications, HS code), booth content and media. Pass the id or slug from search results.",
    inputSchema: {
      type: "object",
      properties: { company: { type: "string", description: "Company id (uuid) or slug." } },
      required: ["company"],
      additionalProperties: false,
    },
    run: async (a) => {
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
      return {
        found: true, company: shapeCompany(c),
        products: products.map(({ company_id: _x, ...p }) => p),
        booths, media,
        contact_note: "To contact this company, send an inquiry or meeting request from its booth page. The venue does not hand out personal contact details.",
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
    run: async (a) => {
      const [kind, id] = String(a.id ?? "").split(":");
      if (!isUuid(id ?? "")) throw new Error("unknown id");
      if (kind === "company") {
        const d = await tools.find((t) => t.name === "get_company")!.run({ company: id });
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
];

// ---------- MCP JSON-RPC ----------
async function rpc(msg: any): Promise<any | null> {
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
          tools: tools.map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, annotations: { title: t.title, ...RO } })),
        });
      case "tools/call": {
        const t = tools.find((x) => x.name === params?.name);
        if (!t) return err(-32602, `Unknown tool: ${params?.name}`);
        try {
          const out = await t.run(params?.arguments ?? {});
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

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method === "GET") {
    // 사람이 브라우저로 열었을 때 안내. SSE 스트림은 쓰지 않음
    if ((req.headers.get("accept") ?? "").includes("text/event-stream")) return new Response(null, { status: 405, headers: CORS });
    return new Response(JSON.stringify({ name: "Messe Capitolino MCP server", site: SITE, how: "Add this URL as a custom connector (remote MCP) in Claude, ChatGPT or Gemini." }), { headers: { ...CORS, "content-type": "application/json" } });
  }
  if (req.method === "DELETE") return new Response(null, { status: 200, headers: CORS });
  if (req.method !== "POST") return new Response(null, { status: 405, headers: CORS });
  let body: any;
  try { body = await req.json(); } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400, headers: CORS });
  }
  const batch = Array.isArray(body);
  logUsage(req, batch ? body : [body], "v1", null);
  const outs = (await Promise.all((batch ? body : [body]).map(rpc))).filter((x) => x !== null);
  if (!outs.length) return new Response(null, { status: 202, headers: CORS });
  return Response.json(batch ? outs : outs[0], { headers: CORS });
}

// deno-lint-ignore no-explicit-any
const G = globalThis as any;
if (G.Deno?.serve) G.Deno.serve(handle);
