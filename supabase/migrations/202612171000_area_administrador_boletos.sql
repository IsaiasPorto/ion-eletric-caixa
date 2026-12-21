-- Área do Administrador + Boletos (2026-12-17).
--
-- A conta de e-mail da loja é o administrador
-- máximo: somente ela vê a Área do Administrador e os boletos, e o acesso
-- dela não pode ser removido nem rebaixado por ninguém no site.
-- A trava vale no banco (RLS + RPC + trigger), não só na tela: outro
-- administrador e funcionário não leem nem escrevem boletos, nem pela API.
-- Aparelho sem PIN, mesmo aprovado como chefe, também não entra: é preciso
-- estar logado com o e-mail da loja.
--
-- ATENÇÃO (repositório público): o e-mail abaixo é um placeholder fictício
-- (administrador-maximo@exemplo.com). Em produção, esta migration foi
-- aplicada com o e-mail real da loja fora do repositório; não reaplique
-- este arquivo em produção sem trocar o placeholder pelo valor real, e
-- nunca grave o e-mail real aqui.

-- ===== Identidade do administrador máximo =====

-- Normaliza e-mail para comparar: minúsculas, sem espaços e, no Gmail,
-- sem os pontos da parte local (o Gmail ignora esses pontos).
create or replace function public.normalizar_email_admin(p_email text)
returns text language sql immutable set search_path = public as $$
  select case
    when p_email is null or position('@' in btrim(p_email)) = 0 then ''
    when lower(split_part(regexp_replace(btrim(p_email), '\s+', '', 'g'), '@', 2))
         in ('gmail.com', 'googlemail.com')
      then replace(lower(split_part(regexp_replace(btrim(p_email), '\s+', '', 'g'), '@', 1)), '.', '')
           || '@gmail.com'
    else lower(regexp_replace(btrim(p_email), '\s+', '', 'g'))
  end
$$;
revoke execute on function public.normalizar_email_admin(text) from public, anon;
grant execute on function public.normalizar_email_admin(text)
  to authenticated, service_role;

-- Este usuário (por id) é a conta de e-mail da loja?
create or replace function public.eh_usuario_admin_maximo(p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    exists (
      select 1 from auth.users u
       where u.id = p_user
         and public.normalizar_email_admin(u.email)
             = public.normalizar_email_admin('administrador-maximo@exemplo.com')
    )
    or exists (
      select 1 from public.profiles p
       where p.id = p_user
         and public.normalizar_email_admin(p.email)
             = public.normalizar_email_admin('administrador-maximo@exemplo.com')
    ),
    false)
$$;
revoke execute on function public.eh_usuario_admin_maximo(uuid) from public, anon;
grant execute on function public.eh_usuario_admin_maximo(uuid)
  to authenticated, service_role;

-- Quem está chamando agora é o administrador máximo? (só conta de e-mail)
create or replace function public.eh_admin_maximo()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    auth.uid() is not null and public.eh_usuario_admin_maximo(auth.uid()),
    false)
$$;
revoke execute on function public.eh_admin_maximo() from public, anon;
grant execute on function public.eh_admin_maximo()
  to authenticated, service_role;

-- Poder máximo: o administrador máximo conta como administrador geral em
-- tudo que é editável no site, mesmo se o papel fosse mexido por fora.
create or replace function public.eh_admin_geral()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    public.eh_admin_maximo()
    or (auth.uid() is not null and public.has_role(auth.uid(), 'admin'))
    or public.dispositivo_admin(),
    false)
$$;
revoke execute on function public.eh_admin_geral() from public, anon, authenticated;
grant execute on function public.eh_admin_geral() to service_role;

-- ===== Proteção: ninguém remove nem rebaixa o administrador máximo =====

create or replace function public.proteger_admin_maximo_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.eh_usuario_admin_maximo(old.user_id)
     and (tg_op = 'DELETE' or new.role <> 'admin') then
    raise exception 'A conta da loja é o administrador máximo e o acesso dela não pode ser removido nem rebaixado.';
  end if;
  return coalesce(new, old);
end;
$$;
revoke execute on function public.proteger_admin_maximo_trigger()
  from public, anon, authenticated;
grant execute on function public.proteger_admin_maximo_trigger() to service_role;

drop trigger if exists proteger_admin_maximo on public.user_roles;
create trigger proteger_admin_maximo
before update or delete on public.user_roles
for each row execute function public.proteger_admin_maximo_trigger();

-- definir_papel com a mesma trava e mensagem clara (corpo atual + guarda).
create or replace function public.definir_papel(p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
declare v_atual public.app_role;
begin
  if not public.eh_admin_geral() then raise exception 'Apenas o administrador pode alterar perfis.'; end if;
  if p_role is not null and p_role not in ('admin', 'funcionario') then raise exception 'Perfil inválido.'; end if;
  if public.eh_usuario_admin_maximo(p_user) and coalesce(p_role, '') <> 'admin' then
    raise exception 'A conta da loja é o administrador máximo e o acesso dela não pode ser removido nem rebaixado.';
  end if;
  perform pg_advisory_xact_lock(884422);
  select role into v_atual from public.user_roles where user_id = p_user;
  if v_atual = 'admin' and coalesce(p_role, '') <> 'admin' and public.admins_validos() <= 1 then
    raise exception 'Não é possível remover o último administrador.';
  end if;
  if p_role is null then
    delete from public.user_roles where user_id = p_user;
  else
    if not exists (select 1 from public.profiles where id = p_user) then raise exception 'Usuário não encontrado.'; end if;
    insert into public.user_roles (user_id, role) values (p_user, p_role::public.app_role)
    on conflict (user_id) do update set role = excluded.role;
    if p_role = 'admin' then perform public.marcar_ja_teve_admin(); end if;
  end if;
end;
$$;
revoke execute on function public.definir_papel(uuid, text) from public;
grant execute on function public.definir_papel(uuid, text)
  to anon, authenticated, service_role;

-- Garante o papel de administrador da conta da loja, se ela já existir.
-- (Não cria conta nenhuma; se o e-mail ainda não tiver cadastro, nada muda.)
do $$
declare v_id uuid;
begin
  select p.id into v_id
    from public.profiles p
   where public.normalizar_email_admin(p.email)
         = public.normalizar_email_admin('administrador-maximo@exemplo.com')
   limit 1;
  if v_id is not null then
    insert into public.user_roles (user_id, role) values (v_id, 'admin')
    on conflict (user_id) do update set role = 'admin';
    perform public.marcar_ja_teve_admin();
  end if;
end;
$$;

-- ===== Boletos da loja (só administrador máximo) =====

create table if not exists public.boletos (
  id uuid primary key default gen_random_uuid(),
  nome text not null check (char_length(btrim(nome)) between 1 and 120),
  material text not null default '' check (char_length(material) <= 120),
  grupo_id uuid,
  parcela_numero integer check (parcela_numero is null or parcela_numero >= 1),
  parcela_total integer check (parcela_total is null or parcela_total >= 1),
  fornecedor text not null default '' check (char_length(fornecedor) <= 120),
  categoria text not null default '' check (char_length(categoria) <= 80),
  valor numeric(14,2) not null check (valor > 0 and valor <= 99999999),
  vencimento date not null,
  pago_em date,
  observacao text not null default '' check (char_length(observacao) <= 300),
  criado_por uuid,
  criado_em timestamptz not null default now(),
  atualizado_por uuid,
  atualizado_em timestamptz not null default now()
);

comment on table public.boletos is
  'Boletos a pagar da loja, cadastrados manualmente na Área do Administrador. Somente a conta de e-mail da loja (administrador máximo) lê e altera.';

create index if not exists boletos_vencimento_idx
  on public.boletos (vencimento) where pago_em is null;
create index if not exists boletos_grupo_idx
  on public.boletos (grupo_id, parcela_numero) where grupo_id is not null;
create index if not exists boletos_pago_em_idx
  on public.boletos (pago_em desc) where pago_em is not null;

alter table public.boletos enable row level security;
revoke all on public.boletos from public, anon, authenticated;
grant select, insert, update, delete on public.boletos to authenticated;
grant all on public.boletos to service_role;

-- RLS: somente o administrador máximo, em todas as operações.
-- Outro administrador, funcionário, aparelho aprovado e visitante: nada.
drop policy if exists "Admin máximo vê boletos" on public.boletos;
create policy "Admin máximo vê boletos" on public.boletos
  for select to authenticated
  using (public.eh_admin_maximo());
drop policy if exists "Admin máximo cadastra boletos" on public.boletos;
create policy "Admin máximo cadastra boletos" on public.boletos
  for insert to authenticated
  with check (public.eh_admin_maximo());
drop policy if exists "Admin máximo altera boletos" on public.boletos;
create policy "Admin máximo altera boletos" on public.boletos
  for update to authenticated
  using (public.eh_admin_maximo())
  with check (public.eh_admin_maximo());
drop policy if exists "Admin máximo exclui boletos" on public.boletos;
create policy "Admin máximo exclui boletos" on public.boletos
  for delete to authenticated
  using (public.eh_admin_maximo());

-- Carimbos de criação/alteração pelo banco, não pela tela.
create or replace function public.boletos_carimbo_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.material := btrim(coalesce(new.material, ''));
  if new.material = '' then new.material := btrim(new.nome); end if;
  new.nome := new.material;
  new.fornecedor := btrim(coalesce(new.fornecedor, ''));
  new.categoria := btrim(coalesce(new.categoria, ''));
  new.observacao := btrim(coalesce(new.observacao, ''));
  new.valor := round(new.valor, 2);
  if tg_op = 'INSERT' then
    new.criado_por := auth.uid();
    new.criado_em := now();
  else
    new.criado_por := old.criado_por;
    new.criado_em := old.criado_em;
  end if;
  new.atualizado_por := auth.uid();
  new.atualizado_em := now();
  return new;
end;
$$;
revoke execute on function public.boletos_carimbo_trigger()
  from public, anon, authenticated;
grant execute on function public.boletos_carimbo_trigger() to service_role;

drop trigger if exists boletos_carimbo on public.boletos;
create trigger boletos_carimbo
before insert or update on public.boletos
for each row execute function public.boletos_carimbo_trigger();

-- Auditoria: cadastrar, editar, pagar/reabrir e excluir boleto.
create or replace function public.boletos_auditoria_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_rotulo text := coalesce(new.nome, old.nome);
  v_valor text := 'R$ ' || replace(to_char(coalesce(new.valor, old.valor), 'FM999999999990.00'), '.', ',');
begin
  if tg_op = 'INSERT' then
    perform public.auditoria_registrar(
      'boleto_criado', 'boletos', new.id::text,
      format('Cadastrou o boleto %s de %s com vencimento em %s.',
             v_rotulo, v_valor, to_char(new.vencimento, 'DD/MM/YYYY')),
      jsonb_build_object('nome', new.nome, 'fornecedor', new.fornecedor,
                         'categoria', new.categoria, 'valor', new.valor,
                         'vencimento', new.vencimento));
  elsif tg_op = 'UPDATE' then
    if old.pago_em is null and new.pago_em is not null then
      perform public.auditoria_registrar(
        'boleto_pago', 'boletos', new.id::text,
        format('Marcou o boleto %s de %s como pago em %s.',
               v_rotulo, v_valor, to_char(new.pago_em, 'DD/MM/YYYY')),
        jsonb_build_object('nome', new.nome, 'valor', new.valor,
                           'vencimento', new.vencimento, 'pago_em', new.pago_em));
    elsif old.pago_em is not null and new.pago_em is null then
      perform public.auditoria_registrar(
        'boleto_reaberto', 'boletos', new.id::text,
        format('Reabriu o boleto %s de %s (voltou para a pagar).', v_rotulo, v_valor),
        jsonb_build_object('nome', new.nome, 'valor', new.valor,
                           'vencimento', new.vencimento));
    else
      perform public.auditoria_registrar(
        'boleto_editado', 'boletos', new.id::text,
        format('Editou o boleto %s (%s, vencimento %s).',
               v_rotulo, v_valor, to_char(new.vencimento, 'DD/MM/YYYY')),
        jsonb_build_object('nome', new.nome, 'fornecedor', new.fornecedor,
                           'categoria', new.categoria, 'valor', new.valor,
                           'vencimento', new.vencimento, 'pago_em', new.pago_em));
    end if;
  else
    perform public.auditoria_registrar(
      'boleto_excluido', 'boletos', old.id::text,
      format('Excluiu o boleto %s de %s com vencimento em %s.',
             v_rotulo, v_valor, to_char(old.vencimento, 'DD/MM/YYYY')),
      jsonb_build_object('nome', old.nome, 'valor', old.valor,
                         'vencimento', old.vencimento));
  end if;
  return coalesce(new, old);
end;
$$;
revoke execute on function public.boletos_auditoria_trigger()
  from public, anon, authenticated;
grant execute on function public.boletos_auditoria_trigger() to service_role;

drop trigger if exists auditoria_boletos on public.boletos;
create trigger auditoria_boletos
after insert or update or delete on public.boletos
for each row execute function public.boletos_auditoria_trigger();

-- Realtime: a área atualiza sozinha se abrir em dois aparelhos da loja.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'boletos'
     ) then
    alter publication supabase_realtime add table public.boletos;
  end if;
end;
$$;

-- Pendência da correção de 2026-12-17 (aparelho aprovado sem permissão):
-- is_member/has_role precisam de execute para anon, pois policies são
-- avaliadas como quem consulta e aparelho aprovado consulta como anon.
grant execute on function public.is_member(uuid)
  to anon, authenticated, service_role;
grant execute on function public.has_role(uuid, public.app_role)
  to anon, authenticated, service_role;
