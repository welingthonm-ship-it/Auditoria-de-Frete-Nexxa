-- Auditoria de Fretes Nexxa — tabelas no projeto Supabase da Torre de Controle (torre-de-controle-nexxa).
-- Usa os mesmos logins (tabela public.acessos e função public.eh_editor da Torre). Já aplicado em 02/12/2026.
-- Não contém dados nem senhas.

-- Perfis da Torre que podem ver a auditoria de fretes
create table if not exists public.frete_perfis (
  perfil text primary key,
  obs    text
);
alter table public.frete_perfis enable row level security;
insert into public.frete_perfis (perfil, obs) values
  ('admin', 'Administrador'),
  ('fechamento', 'Fechamento de Frete'),
  ('financeiro', 'Financeiro')
on conflict (perfil) do nothing;

-- Um registro por mês com os dados lidos das 4 planilhas (base de frete, Protheus, programação, tabela)
create table if not exists public.frete_meses (
  mes            text primary key check (mes ~ '^[0-9]{4}-[0-9]{2}$'),
  dados          jsonb not null,
  arquivos       jsonb,
  atualizado_em  timestamptz not null default now(),
  atualizado_por uuid default auth.uid()
);
alter table public.frete_meses enable row level security;

create or replace function public.frete_pode_ver() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.acessos a join public.frete_perfis p on p.perfil = a.perfil
    where a.user_id = auth.uid()
  )
$$;
create or replace function public.frete_pode_editar() returns boolean
language sql stable security definer set search_path = public as $$
  select public.frete_pode_ver() and public.eh_editor()
$$;

drop policy if exists "frete ler perfis" on public.frete_perfis;
create policy "frete ler perfis" on public.frete_perfis for select to authenticated using (public.frete_pode_ver());
drop policy if exists "frete ler meses" on public.frete_meses;
create policy "frete ler meses" on public.frete_meses for select to authenticated using (public.frete_pode_ver());
drop policy if exists "frete gravar meses" on public.frete_meses;
create policy "frete gravar meses" on public.frete_meses for insert to authenticated with check (public.frete_pode_editar());
drop policy if exists "frete alterar meses" on public.frete_meses;
create policy "frete alterar meses" on public.frete_meses for update to authenticated using (public.frete_pode_editar()) with check (public.frete_pode_editar());
drop policy if exists "frete apagar meses" on public.frete_meses;
create policy "frete apagar meses" on public.frete_meses for delete to authenticated using (public.frete_pode_editar());

revoke all on public.frete_meses, public.frete_perfis from anon;
grant select on public.frete_perfis to authenticated;
grant select, insert, update, delete on public.frete_meses to authenticated;
revoke execute on function public.frete_pode_ver() from public, anon;
revoke execute on function public.frete_pode_editar() from public, anon;
grant execute on function public.frete_pode_ver() to authenticated;
grant execute on function public.frete_pode_editar() to authenticated;

-- Para liberar outro perfil:
--   insert into public.frete_perfis (perfil, obs) values ('perfil', 'Descrição');

-- Quem pode carregar arquivos na Auditoria de Fretes sem ser editor da Torre de Controle (aplicado em 02/12/2026)
create table if not exists public.frete_carregadores (
  user_id   uuid primary key references auth.users on delete cascade,
  obs       text,
  criado_em timestamptz not null default now()
);
alter table public.frete_carregadores enable row level security;
revoke all on public.frete_carregadores from anon, authenticated;

create or replace function public.frete_pode_editar() returns boolean
language sql stable security definer set search_path = public as $$
  select public.frete_pode_ver() and (
    public.eh_editor() or exists (select 1 from public.frete_carregadores c where c.user_id = auth.uid())
  )
$$;

-- Liberar o carregamento para um usuário:
--   insert into public.frete_carregadores (user_id, obs)
--   select user_id, 'Nome' from public.acessos where usuario = 'usuario';

-- Justificativas das anomalias (uma por anomalia e mês) — aplicado em 02/12/2026
create table if not exists public.frete_justificativas (
  mes            text not null check (mes ~ '^[0-9]{4}-[0-9]{2}$'),
  chave          text not null,
  tipo           text,
  status         text not null default 'pendente' check (status in ('pendente','analise','justificado','cobrar')),
  texto          text,
  valor          numeric,
  por_nome       text,
  atualizado_em  timestamptz not null default now(),
  atualizado_por uuid default auth.uid(),
  primary key (mes, chave)
);
alter table public.frete_justificativas enable row level security;
drop policy if exists "frete ler justificativas" on public.frete_justificativas;
create policy "frete ler justificativas" on public.frete_justificativas for select to authenticated using (public.frete_pode_ver());
drop policy if exists "frete gravar justificativas" on public.frete_justificativas;
create policy "frete gravar justificativas" on public.frete_justificativas for insert to authenticated with check (public.frete_pode_ver());
drop policy if exists "frete alterar justificativas" on public.frete_justificativas;
create policy "frete alterar justificativas" on public.frete_justificativas for update to authenticated using (public.frete_pode_ver()) with check (public.frete_pode_ver());
drop policy if exists "frete apagar justificativas" on public.frete_justificativas;
create policy "frete apagar justificativas" on public.frete_justificativas for delete to authenticated using (public.frete_pode_editar());
revoke all on public.frete_justificativas from anon;
grant select, insert, update, delete on public.frete_justificativas to authenticated;
