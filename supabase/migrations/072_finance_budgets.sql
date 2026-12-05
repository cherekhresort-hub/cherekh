-- Monthly budget targets for the Reports → Financial statements "Budget vs actual" view.
-- line_key: 'revenue' | 'occupancy' (percent 0–100) | a top-level fin_categories id (operating cost).

create table if not exists public.fin_budgets (
  id text primary key,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  line_key text not null,
  amount numeric(14, 2) not null default 0 check (amount >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (month, line_key)
);

drop trigger if exists fin_budgets_audit on public.fin_budgets;
create trigger fin_budgets_audit after insert or update or delete on public.fin_budgets
  for each row execute function private.fin_audit_trigger();

drop trigger if exists fin_budgets_touch on public.fin_budgets;
create trigger fin_budgets_touch before update on public.fin_budgets
  for each row execute function private.fin_touch_updated_at();

alter table public.fin_budgets enable row level security;

drop policy if exists "Finance staff read fin_budgets" on public.fin_budgets;
create policy "Finance staff read fin_budgets"
  on public.fin_budgets for select to authenticated
  using ((select public.current_user_role()) in ('admin', 'manager'));

drop policy if exists "Admins insert fin_budgets" on public.fin_budgets;
create policy "Admins insert fin_budgets"
  on public.fin_budgets for insert to authenticated
  with check ((select public.current_user_role()) = 'admin');

drop policy if exists "Admins update fin_budgets" on public.fin_budgets;
create policy "Admins update fin_budgets"
  on public.fin_budgets for update to authenticated
  using ((select public.current_user_role()) = 'admin')
  with check ((select public.current_user_role()) = 'admin');

drop policy if exists "Admins delete fin_budgets" on public.fin_budgets;
create policy "Admins delete fin_budgets"
  on public.fin_budgets for delete to authenticated
  using ((select public.current_user_role()) = 'admin');

revoke all on public.fin_budgets from anon, authenticated;
grant select, insert, update, delete on public.fin_budgets to authenticated;
