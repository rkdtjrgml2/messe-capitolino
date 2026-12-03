-- MCP 사용 집계 (석희 12/3). 함수(messe-mcp, messe-mcp-v2)가 서비스 키로만 기록한다.
-- 공개 키와 로그인 사용자는 읽지도 쓰지도 못한다 (RLS 켜고 정책 없음). 운영자 화면은 messe_mcp_stats 를 감싸서 쓴다.
create table if not exists public.messe_mcp_usage (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  server text not null,            -- v1 조회용, v2 로그인용
  method text not null,            -- initialize, tools/list, tools/call ...
  tool text,
  client text,                     -- initialize 때 AI가 알려 준 이름
  client_version text,
  user_agent text,
  ip_hash text,                    -- IP 원문은 저장하지 않음
  user_id uuid,                    -- v2 로그인 사용자
  test boolean not null default false
);
alter table public.messe_mcp_usage enable row level security;
revoke all on public.messe_mcp_usage from anon, authenticated;
create index if not exists messe_mcp_usage_at on public.messe_mcp_usage (at);

create or replace function public.messe_mcp_ai(p_client text, p_ua text) returns text
language sql immutable as $$
  select case
    when coalesce(p_client,'') || ' ' || coalesce(p_ua,'') ilike any (array['%claude%','%anthropic%']) then 'Claude'
    when coalesce(p_client,'') || ' ' || coalesce(p_ua,'') ilike any (array['%openai%','%chatgpt%']) then 'ChatGPT'
    when coalesce(p_client,'') || ' ' || coalesce(p_ua,'') ilike any (array['%grok%','%xai%']) then 'Grok'
    when coalesce(p_client,'') || ' ' || coalesce(p_ua,'') ilike any (array['%gemini%','%google%']) then 'Gemini'
    when coalesce(p_client,'') || ' ' || coalesce(p_ua,'') ilike any (array['%cursor%']) then 'Cursor'
    else 'other' end
$$;

-- 날짜(한국 시간)별, 서버별, AI별: 연결 수(initialize), 도구 사용 수, 로그인 사람 수(v2), 접속 출처 수
create or replace function public.messe_mcp_stats(p_days int default 30, p_include_test boolean default false)
returns table (day date, server text, ai text, connects bigint, tool_calls bigint, users bigint, sources bigint)
language sql stable security definer set search_path = public as $$
  select (at at time zone 'Asia/Seoul')::date, server, messe_mcp_ai(client, user_agent),
         count(*) filter (where method = 'initialize'),
         count(*) filter (where method = 'tools/call'),
         count(distinct user_id),
         count(distinct ip_hash)
  from messe_mcp_usage
  where at > now() - make_interval(days => greatest(1, least(p_days, 365)))
    and (p_include_test or not test)
  group by 1, 2, 3
  order by 1 desc, 2, 3
$$;
revoke all on function public.messe_mcp_stats(int, boolean) from public, anon, authenticated;
