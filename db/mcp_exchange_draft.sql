-- 초안, 아직 적용 안 함. MCP만으로 바이어와 참가기업이 정보를 주고받게 하는 테이블 (석희 12/3 18:35 KST 방향)
-- 적용은 석희 승인 후, 사이트 스레드와 맞춰서.

-- 1) 구매 요청 (바이어가 찾는 것). 공개로 읽힘. 참가기업 AI가 검색해서 응답
create table if not exists public.messe_sourcing_requests (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  company_id uuid references public.messe_companies(id) on delete set null,
  title text not null check (char_length(title) between 1 and 200),
  details text check (char_length(details) <= 4000),
  sector text,
  categories text[],
  target_countries text[],            -- 공급 받고 싶은 원산지 ISO2
  buyer_country text,                 -- 바이어 국가 ISO2
  quantity text,
  budget_text text,
  needed_by date,
  status text not null default 'open' check (status in ('open','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.messe_sourcing_requests enable row level security;
create policy sr_read on public.messe_sourcing_requests for select using (status = 'open' or owner = auth.uid());
create policy sr_ins on public.messe_sourcing_requests for insert with check (owner = auth.uid());
create policy sr_upd on public.messe_sourcing_requests for update using (owner = auth.uid()) with check (owner = auth.uid());
create index if not exists sr_open_idx on public.messe_sourcing_requests (status, created_at desc);

-- 2) 연락 요청 (사람 또는 회사 → 회사, 또는 회사 → 구매 요청 올린 사람)
-- 연락처는 받는 쪽이 수락했을 때만 서로에게 보인다 (사이트 원칙과 같음)
create table if not exists public.messe_contact_requests (
  id uuid primary key default gen_random_uuid(),
  from_person uuid not null default auth.uid() references auth.users(id) on delete cascade,
  from_company uuid references public.messe_companies(id) on delete set null,
  to_company uuid references public.messe_companies(id) on delete cascade,
  to_request uuid references public.messe_sourcing_requests(id) on delete cascade,
  kind text not null default 'inquiry' check (kind in ('inquiry','meeting','quote','offer')),
  message text not null check (char_length(message) between 1 and 4000),
  status text not null default 'sent' check (status in ('sent','accepted','declined')),
  reply text check (char_length(reply) <= 4000),
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  answered_by uuid references auth.users(id),
  check (to_company is not null or to_request is not null)
);
alter table public.messe_contact_requests enable row level security;
-- 받는 쪽 판단: to_company 의 활성 멤버, 또는 to_request 의 owner
create or replace function public.messe_cr_is_recipient(r public.messe_contact_requests) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from messe_company_members m where m.company_id = r.to_company and m.person_id = auth.uid() and m.status = 'active')
      or exists (select 1 from messe_sourcing_requests s where s.id = r.to_request and s.owner = auth.uid());
$$;
create policy cr_read on public.messe_contact_requests for select using (from_person = auth.uid() or public.messe_cr_is_recipient(messe_contact_requests));
create policy cr_ins on public.messe_contact_requests for insert with check (from_person = auth.uid());
create policy cr_upd on public.messe_contact_requests for update using (public.messe_cr_is_recipient(messe_contact_requests));
-- 스팸 방지: 한 사람 하루 30건
create or replace function public.messe_cr_limit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from messe_contact_requests where from_person = new.from_person and created_at > now() - interval '1 day') >= 30 then
    raise exception 'daily contact request limit reached';
  end if;
  return new;
end $$;
create trigger cr_limit before insert on public.messe_contact_requests for each row execute function public.messe_cr_limit();

-- 3) 수락된 요청의 상대 연락처 (수락 후에만). 보낸 사람에게는 수락한 사람, 받은 쪽에게는 보낸 사람
create or replace function public.messe_cr_contact(rid uuid) returns table(name text, email text, company text)
language sql stable security definer set search_path = public as $$
  select coalesce(u.raw_user_meta_data->>'full_name',''), u.email::text, c.name
  from messe_contact_requests r
  join auth.users u on u.id = case when r.from_person = auth.uid() then r.answered_by else r.from_person end
  left join messe_companies c on c.id = case when r.from_person = auth.uid() then r.to_company else r.from_company end
  where r.id = rid and r.status = 'accepted' and (r.from_person = auth.uid() or messe_cr_is_recipient(r));
$$;
