-- 명함(messe_people) 공개 조회. 석희 12/5: 명함을 올린 것 자체가 네트워킹하려는 것, MCP로 전부 조회되게.
-- 공개 범위는 사이트 명찰과 같다: 명찰 보이기(show_badge)가 꺼진 사람은 빼고,
-- 이메일과 전화는 본인이 명함 연락처 칸에 적어 공개한 경우(show_email, show_phone)에만 준다.
-- 로그인한 사용자만 호출 가능 (익명 대량 수집 방지).
create or replace function public.messe_people_public(
  p_q text default null, p_role text default null, p_country text default null,
  p_company uuid default null, p_limit int default 20)
returns table(id uuid, name text, title text, company_text text, company_id uuid, company_name text,
  company_slug text, country text, role text, roles text[], email text, phone text, links jsonb, updated_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, p.title, p.company_text, m.company_id, c.name, c.slug, p.country, p.primary_role, p.roles,
    case when coalesce((p.prefs->>'show_email')::boolean, false) then p.email end,
    case when coalesce((p.prefs->>'show_phone')::boolean, false) then p.phone end,
    coalesce(p.prefs->'links', '{}'::jsonb), p.updated_at
  from messe_people p
  left join lateral (
    select mm.company_id from messe_company_members mm
    where mm.person_id = p.id and mm.status = 'active'
    order by (mm.role = 'admin') desc, mm.created_at limit 1) m on true
  left join messe_companies c on c.id = m.company_id and c.status = 'active'
  where auth.uid() is not null
    and coalesce((p.prefs->>'show_badge')::boolean, true)
    and nullif(trim(p.name), '') is not null
    and (nullif(trim(p_q), '') is null
      or p.name ilike '%' || trim(p_q) || '%' or p.title ilike '%' || trim(p_q) || '%'
      or p.company_text ilike '%' || trim(p_q) || '%' or c.name ilike '%' || trim(p_q) || '%')
    and (nullif(trim(p_role), '') is null or p.primary_role = trim(p_role) or trim(p_role) = any(p.roles))
    and (nullif(trim(p_country), '') is null or upper(p.country) = upper(trim(p_country)))
    and (p_company is null or m.company_id = p_company)
  order by coalesce(p.prefs->>'show_email' = 'true' or p.prefs->>'show_phone' = 'true', false) desc, p.updated_at desc nulls last
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;
revoke all on function public.messe_people_public(text, text, text, uuid, int) from public, anon;
grant execute on function public.messe_people_public(text, text, text, uuid, int) to authenticated;
