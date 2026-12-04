-- 초안 v2, 아직 적용 안 함. MCP만으로 바이어와 참가기업이 정보를 주고받게 하는 테이블 (석희 12/3 18:35 KST 방향)
-- 사이트 스레드 리뷰 반영(12/3). drop 문 없음, create or replace 위주. 적용은 석희 승인 후.

-- 1) 구매 요청 (바이어가 찾는 것). 테이블은 본인만, 공개 목록은 RPC로(owner 숨김)
create table if not exists public.messe_sourcing_requests (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users(id) on delete cascade,
  company_id uuid references public.messe_companies(id) on delete set null,
  title text check (char_length(title) <= 200),
  details text check (char_length(details) <= 4000),
  sector text,
  target_countries text[],
  buyer_country text,
  quantity text,
  needed_by date,
  status text not null default 'open' check (status in ('open','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (coalesce(nullif(trim(title),''), nullif(trim(details),'')) is not null)
);
alter table public.messe_sourcing_requests enable row level security;
create policy sr_own_read on public.messe_sourcing_requests for select using (owner = auth.uid());
create policy sr_ins on public.messe_sourcing_requests for insert with check (
  owner = auth.uid() and (company_id is null or exists (select 1 from public.messe_company_members m where m.company_id = messe_sourcing_requests.company_id and m.person_id = auth.uid() and m.status = 'active')));
create policy sr_upd on public.messe_sourcing_requests for update using (owner = auth.uid()) with check (
  owner = auth.uid() and (company_id is null or exists (select 1 from public.messe_company_members m where m.company_id = messe_sourcing_requests.company_id and m.person_id = auth.uid() and m.status = 'active')));
create index if not exists sr_open_idx on public.messe_sourcing_requests (status, created_at desc);

-- 공개 목록: owner 없음, 검증 안 된 회사면 회사도 숨김
create or replace function public.messe_open_sourcing(q text default null, sec text default null, bc text default null, lim int default 10)
returns table(id uuid, title text, details text, sector text, target_countries text[], buyer_country text, quantity text, needed_by date, created_at timestamptz, company_id uuid, company_name text, mine boolean)
language sql stable security definer set search_path = public as $$
  select s.id, s.title, s.details, s.sector, s.target_countries, s.buyer_country, s.quantity, s.needed_by, s.created_at,
         case when c.verified then c.id end, case when c.verified then c.name end, s.owner = auth.uid()
  from messe_sourcing_requests s left join messe_companies c on c.id = s.company_id
  where s.status = 'open'
    and (q is null or s.title ilike '%'||q||'%' or s.details ilike '%'||q||'%')
    and (sec is null or s.sector = sec)
    and (bc is null or s.buyer_country = bc)
  order by s.created_at desc
  limit least(greatest(coalesce(lim,10),1),25);
$$;

-- 2) 연락 요청. 연락처는 받는 쪽이 수락했을 때만 (messe_cr_contact)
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

create or replace function public.messe_cr_is_recipient(r public.messe_contact_requests) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from messe_company_members m where m.company_id = r.to_company and m.person_id = auth.uid() and m.status = 'active')
      or exists (select 1 from messe_sourcing_requests s where s.id = r.to_request and s.owner = auth.uid());
$$;
revoke execute on function public.messe_cr_is_recipient(public.messe_contact_requests) from anon, public;
grant execute on function public.messe_cr_is_recipient(public.messe_contact_requests) to authenticated;

create policy cr_read on public.messe_contact_requests for select using (from_person = auth.uid() or public.messe_cr_is_recipient(messe_contact_requests));
-- 보내기: 본인, 내가 속한 회사로만, 닫힌 요청이나 내 요청, 내 회사로는 못 보냄. 수정 정책은 없음(답은 RPC로만)
create policy cr_ins on public.messe_contact_requests for insert with check (
  from_person = auth.uid() and status = 'sent' and reply is null and answered_at is null and answered_by is null
  and (from_company is null or exists (select 1 from public.messe_company_members m where m.company_id = messe_contact_requests.from_company and m.person_id = auth.uid() and m.status = 'active'))
  and (to_request is null or exists (select 1 from public.messe_sourcing_requests s where s.id = messe_contact_requests.to_request and s.status = 'open' and s.owner <> auth.uid()))
  and (to_company is null or not exists (select 1 from public.messe_company_members m where m.company_id = messe_contact_requests.to_company and m.person_id = auth.uid() and m.status = 'active'))
);
create index if not exists cr_from_idx on public.messe_contact_requests (from_person, created_at);
create index if not exists cr_to_company_idx on public.messe_contact_requests (to_company);
create index if not exists cr_to_request_idx on public.messe_contact_requests (to_request);

-- 스팸 방지: 한 사람 하루 30건
create or replace function public.messe_cr_limit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from messe_contact_requests where from_person = new.from_person and created_at > now() - interval '1 day') >= 30 then
    raise exception 'daily contact request limit reached';
  end if;
  return new;
end $$;
create or replace trigger cr_limit before insert on public.messe_contact_requests for each row execute function public.messe_cr_limit();

-- 답하기: 받은 쪽만, sent 상태에서만, 상태와 답장만 바뀜
create or replace function public.messe_cr_answer(rid uuid, accept boolean, reply_text text default null) returns text
language plpgsql security definer set search_path = public as $$
declare r messe_contact_requests;
begin
  select * into r from messe_contact_requests where id = rid for update;
  if not found or not messe_cr_is_recipient(r) then raise exception 'not found'; end if;
  if r.status <> 'sent' then raise exception 'already answered'; end if;
  update messe_contact_requests set status = case when accept then 'accepted' else 'declined' end,
    reply = left(reply_text, 4000), answered_at = now(), answered_by = auth.uid() where id = rid;
  return case when accept then 'accepted' else 'declined' end;
end $$;
revoke execute on function public.messe_cr_answer(uuid, boolean, text) from anon, public;
grant execute on function public.messe_cr_answer(uuid, boolean, text) to authenticated;

-- 3) 수락된 요청의 상대 연락처. 보낸 사람에게는 수락한 사람, 받은 쪽에게는 보낸 사람
create or replace function public.messe_cr_contact(rid uuid) returns table(name text, email text, company text)
language sql stable security definer set search_path = public as $$
  select coalesce(u.raw_user_meta_data->>'full_name',''), u.email::text, c.name
  from messe_contact_requests r
  join auth.users u on u.id = case when r.from_person = auth.uid() then r.answered_by else r.from_person end
  left join messe_companies c on c.id = case when r.from_person = auth.uid() then r.to_company else r.from_company end
  where r.id = rid and r.status = 'accepted' and (r.from_person = auth.uid() or messe_cr_is_recipient(r));
$$;
revoke execute on function public.messe_cr_contact(uuid) from anon, public;
grant execute on function public.messe_cr_contact(uuid) to authenticated;
