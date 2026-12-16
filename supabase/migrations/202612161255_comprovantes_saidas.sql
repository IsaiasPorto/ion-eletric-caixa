-- Comprovante privado para saidas/retiradas.
--
-- O arquivo fica no bucket privado "comprovantes-saidas"; nada e publico.
-- A tabela comprovantes_lancamentos liga no maximo um comprovante a cada
-- lancamento de saida. Upload so acontece depois de uma autorizacao curta
-- gerada por RPC para aquele lancamento/ator, e o vinculo so e confirmado
-- depois que o objeto existe no Storage com tipo/tamanho conferidos.
-- Troca e remocao passam por RPC, respeitam a mesma permissao de editar a
-- saida (administrador sempre; funcionario somente a propria, na semana da
-- loja sabado-sexta e com o dia aberto) e geram auditoria.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'comprovantes-saidas',
  'comprovantes-saidas',
  false,
  10485760,
  array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/heic',
    'image/heif',
    'application/pdf'
  ]::text[]
)
on conflict (id) do update
set name = excluded.name,
    public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.comprovantes_lancamentos (
  lancamento_id uuid primary key
    references public.lancamentos(id) on delete cascade,
  caminho text not null unique
    check (caminho ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|heic|heif|pdf)$'),
  nome_original text not null
    check (char_length(btrim(nome_original)) between 1 and 180),
  tipo_mime text not null
    check (tipo_mime in (
      'image/jpeg', 'image/png', 'image/webp',
      'image/heic', 'image/heif', 'application/pdf'
    )),
  tamanho_bytes bigint not null
    check (tamanho_bytes between 1 and 10485760),
  criado_por uuid not null,
  criado_em timestamptz not null default now(),
  atualizado_por uuid not null,
  atualizado_em timestamptz not null default now()
);
create index if not exists comprovantes_lancamentos_atualizado_idx
  on public.comprovantes_lancamentos (atualizado_em desc);

create table if not exists public.comprovantes_uploads_pendentes (
  caminho text primary key
    check (caminho ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|heic|heif|pdf)$'),
  lancamento_id uuid not null
    references public.lancamentos(id) on delete cascade,
  ator_id uuid not null,
  tipo_mime text not null
    check (tipo_mime in (
      'image/jpeg', 'image/png', 'image/webp',
      'image/heic', 'image/heif', 'application/pdf'
    )),
  tamanho_bytes bigint not null
    check (tamanho_bytes between 1 and 10485760),
  expira_em timestamptz not null,
  criado_em timestamptz not null default now()
);
create index if not exists comprovantes_uploads_pendentes_ator_idx
  on public.comprovantes_uploads_pendentes (ator_id, expira_em);
create index if not exists comprovantes_uploads_pendentes_lancamento_idx
  on public.comprovantes_uploads_pendentes (lancamento_id, expira_em);

alter table public.comprovantes_lancamentos enable row level security;
alter table public.comprovantes_uploads_pendentes enable row level security;

revoke all on public.comprovantes_lancamentos from public, anon, authenticated;
revoke all on public.comprovantes_uploads_pendentes from public, anon, authenticated;
grant select on public.comprovantes_lancamentos to anon, authenticated;
grant all on public.comprovantes_lancamentos to service_role;
grant all on public.comprovantes_uploads_pendentes to service_role;

-- ===== Identidade/permissao unificadas: e-mail ou aparelho aprovado =====

create or replace function public.ator_caixa_id()
returns uuid language sql stable security definer set search_path = public as $$
  select coalesce(auth.uid(), public.dispositivo_atual_id())
$$;

create or replace function public.membro_caixa()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    (auth.uid() is not null and public.is_member(auth.uid()))
    or public.dispositivo_membro(),
    false)
$$;

create or replace function public.admin_caixa()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.eh_admin_geral(), false)
$$;

create or replace function public.funcionario_caixa()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    (auth.uid() is not null and public.has_role(auth.uid(), 'funcionario'))
    or public.dispositivo_atual_papel() = 'funcionario',
    false)
$$;

create or replace function public.pode_editar_lancamento(p_lancamento_id uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare
  v_hoje date := (now() at time zone 'America/Bahia')::date;
  v_sabado date := v_hoje - ((extract(dow from v_hoje)::int + 1) % 7);
begin
  if public.admin_caixa() then
    return exists (select 1 from public.lancamentos l where l.id = p_lancamento_id);
  end if;
  if not public.funcionario_caixa() then
    return false;
  end if;
  return exists (
    select 1
    from public.lancamentos l
    where l.id = p_lancamento_id
      and l.criado_por = public.ator_caixa_id()
      and l.data between v_sabado and v_hoje
      and not exists (select 1 from public.fechamentos f where f.data = l.data)
  );
end;
$$;

create or replace function public.pode_ver_comprovante(p_caminho text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    public.membro_caixa()
    and exists (
      select 1
      from public.comprovantes_lancamentos c
      join public.lancamentos l on l.id = c.lancamento_id
      where c.caminho = p_caminho and l.tipo = 'saida'
    ),
    false)
$$;

create or replace function public.pode_enviar_comprovante(p_caminho text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    exists (
      select 1
      from public.comprovantes_uploads_pendentes p
      where p.caminho = p_caminho
        and p.ator_id = public.ator_caixa_id()
        and p.expira_em > now()
        and public.pode_editar_lancamento(p.lancamento_id)
    ),
    false)
$$;

create or replace function public.pode_excluir_objeto_comprovante(p_caminho text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    public.membro_caixa()
    and p_caminho ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|heic|heif|pdf)$'
    and not exists (
      select 1 from public.comprovantes_lancamentos c where c.caminho = p_caminho
    ),
    false)
$$;

revoke execute on function public.ator_caixa_id() from public;
revoke execute on function public.membro_caixa() from public;
revoke execute on function public.admin_caixa() from public;
revoke execute on function public.funcionario_caixa() from public;
revoke execute on function public.pode_editar_lancamento(uuid) from public;
revoke execute on function public.pode_ver_comprovante(text) from public;
revoke execute on function public.pode_enviar_comprovante(text) from public;
revoke execute on function public.pode_excluir_objeto_comprovante(text) from public;
grant execute on function public.ator_caixa_id() to anon, authenticated, service_role;
grant execute on function public.membro_caixa() to anon, authenticated, service_role;
grant execute on function public.admin_caixa() to anon, authenticated, service_role;
grant execute on function public.funcionario_caixa() to anon, authenticated, service_role;
grant execute on function public.pode_editar_lancamento(uuid) to anon, authenticated, service_role;
grant execute on function public.pode_ver_comprovante(text) to anon, authenticated, service_role;
grant execute on function public.pode_enviar_comprovante(text) to anon, authenticated, service_role;
grant execute on function public.pode_excluir_objeto_comprovante(text) to anon, authenticated, service_role;

-- Metadados: membros leem; escrita somente pelas RPCs abaixo.
drop policy if exists "Membros veem comprovantes de saidas"
  on public.comprovantes_lancamentos;
create policy "Membros veem comprovantes de saidas"
  on public.comprovantes_lancamentos
  for select to anon, authenticated
  using ((select public.membro_caixa()));

-- Storage privado: URL assinada exige SELECT; upload exige autorizacao
-- pendente; objeto ainda vinculado nao pode ser apagado direto do Storage.
drop policy if exists "Membros veem comprovantes privados" on storage.objects;
create policy "Membros veem comprovantes privados"
  on storage.objects
  for select to anon, authenticated
  using (
    bucket_id = 'comprovantes-saidas'
    and (select public.pode_ver_comprovante(name))
  );

drop policy if exists "Upload de comprovante autorizado" on storage.objects;
create policy "Upload de comprovante autorizado"
  on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'comprovantes-saidas'
    and (select public.pode_enviar_comprovante(name))
  );

drop policy if exists "Limpeza de objeto de comprovante sem vinculo" on storage.objects;
create policy "Limpeza de objeto de comprovante sem vinculo"
  on storage.objects
  for delete to anon, authenticated
  using (
    bucket_id = 'comprovantes-saidas'
    and (select public.pode_excluir_objeto_comprovante(name))
  );

-- Uma saida com comprovante nao vira entrada por acidente: primeiro remove
-- o comprovante (com a mesma permissao), depois altera o tipo.
create or replace function public.lancamentos_comprovante_tipo_regras()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.tipo = 'saida' and new.tipo <> 'saida'
     and exists (
       select 1 from public.comprovantes_lancamentos c
       where c.lancamento_id = old.id
     ) then
    raise exception 'Remova o comprovante antes de transformar esta saída em entrada.';
  end if;
  return new;
end;
$$;
revoke execute on function public.lancamentos_comprovante_tipo_regras()
  from public, anon, authenticated;
grant execute on function public.lancamentos_comprovante_tipo_regras() to service_role;
drop trigger if exists lancamentos_comprovante_tipo_trigger on public.lancamentos;
create trigger lancamentos_comprovante_tipo_trigger
before update of tipo on public.lancamentos
for each row execute function public.lancamentos_comprovante_tipo_regras();

-- ===== Auditoria do comprovante =====

create or replace function public.comprovantes_auditoria_trigger()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_lancamento_id uuid := coalesce(new.lancamento_id, old.lancamento_id);
  v_tipo text;
  v_valor numeric;
  v_data date;
  v_descricao text;
  v_nome text := coalesce(new.nome_original, old.nome_original);
  v_acao text;
  v_resumo text;
  v_valor_texto text;
begin
  select l.tipo, l.valor, l.data, l.descricao
    into v_tipo, v_valor, v_data, v_descricao
  from public.lancamentos l
  where l.id = v_lancamento_id;

  v_valor_texto := case
    when v_valor is null then ''
    else ' de R$ ' || replace(to_char(v_valor, 'FM999999999990.00'), '.', ',')
  end;

  if tg_op = 'INSERT' then
    v_acao := 'comprovante_adicionado';
    v_resumo := format('Adicionou comprovante à saída%s%s — %s.',
      v_valor_texto,
      case when v_data is null then '' else ' em ' || to_char(v_data, 'DD/MM/YYYY') end,
      left(v_nome, 100));
  elsif tg_op = 'UPDATE' then
    v_acao := 'comprovante_substituido';
    v_resumo := format('Substituiu o comprovante da saída%s%s — %s.',
      v_valor_texto,
      case when v_data is null then '' else ' em ' || to_char(v_data, 'DD/MM/YYYY') end,
      left(v_nome, 100));
  else
    v_acao := 'comprovante_removido';
    v_resumo := format('Removeu o comprovante da saída%s%s — %s.',
      v_valor_texto,
      case when v_data is null then '' else ' em ' || to_char(v_data, 'DD/MM/YYYY') end,
      left(v_nome, 100));
  end if;

  perform public.auditoria_registrar(
    v_acao,
    'comprovantes_lancamentos',
    v_lancamento_id::text,
    v_resumo,
    jsonb_build_object(
      'lancamento_id', v_lancamento_id,
      'tipo_lancamento', v_tipo,
      'valor', v_valor,
      'data', v_data,
      'descricao', v_descricao,
      'nome_original', v_nome,
      'tipo_mime', coalesce(new.tipo_mime, old.tipo_mime),
      'tamanho_bytes', coalesce(new.tamanho_bytes, old.tamanho_bytes),
      'caminho_anterior', case when tg_op = 'INSERT' then null else old.caminho end,
      'caminho_novo', case when tg_op = 'DELETE' then null else new.caminho end
    )
  );
  return coalesce(new, old);
end;
$$;
revoke execute on function public.comprovantes_auditoria_trigger()
  from public, anon, authenticated;
grant execute on function public.comprovantes_auditoria_trigger() to service_role;
drop trigger if exists auditoria_comprovantes_lancamentos
  on public.comprovantes_lancamentos;
create trigger auditoria_comprovantes_lancamentos
after insert or update or delete on public.comprovantes_lancamentos
for each row execute function public.comprovantes_auditoria_trigger();

-- ===== RPCs de upload, confirmacao e remocao =====

create or replace function public.preparar_upload_comprovante(
  p_lancamento_id uuid,
  p_tipo_mime text,
  p_tamanho_bytes bigint
)
returns table (caminho text, expira_em timestamptz)
language plpgsql security definer set search_path = public as $$
declare
  v_ator uuid := public.ator_caixa_id();
  v_tipo text;
  v_data date;
  v_extensao text;
  v_caminho text;
  v_expira timestamptz := now() + interval '15 minutes';
begin
  if v_ator is null or not public.membro_caixa() then
    raise exception 'Acesso não liberado.';
  end if;
  if p_tipo_mime not in (
    'image/jpeg', 'image/png', 'image/webp',
    'image/heic', 'image/heif', 'application/pdf'
  ) then
    raise exception 'Tipo de comprovante não aceito. Envie imagem ou PDF.';
  end if;
  if p_tamanho_bytes is null or p_tamanho_bytes not between 1 and 10485760 then
    raise exception 'O comprovante precisa ter no máximo 10 MB.';
  end if;

  select l.tipo, l.data into v_tipo, v_data
  from public.lancamentos l
  where l.id = p_lancamento_id;
  if not found then
    raise exception 'Lançamento não encontrado.';
  end if;
  if v_tipo <> 'saida' then
    raise exception 'Comprovante é somente para saídas.';
  end if;

  perform pg_advisory_xact_lock(884500, (v_data - date '2000-01-01'));
  if not public.pode_editar_lancamento(p_lancamento_id) then
    raise exception 'Você não tem permissão para alterar o comprovante desta saída.';
  end if;

  delete from public.comprovantes_uploads_pendentes p
  where p.expira_em <= now()
     or (p.ator_id = v_ator and p.lancamento_id = p_lancamento_id);

  if (select count(*) from public.comprovantes_uploads_pendentes p
      where p.ator_id = v_ator and p.expira_em > now()) >= 10 then
    raise exception 'Muitos envios de comprovante pendentes. Aguarde alguns minutos.';
  end if;

  v_extensao := case p_tipo_mime
    when 'image/jpeg' then 'jpg'
    when 'image/png' then 'png'
    when 'image/webp' then 'webp'
    when 'image/heic' then 'heic'
    when 'image/heif' then 'heif'
    else 'pdf'
  end;
  v_caminho := p_lancamento_id::text || '/' || gen_random_uuid()::text || '.' || v_extensao;

  insert into public.comprovantes_uploads_pendentes
    (caminho, lancamento_id, ator_id, tipo_mime, tamanho_bytes, expira_em)
  values
    (v_caminho, p_lancamento_id, v_ator, p_tipo_mime, p_tamanho_bytes, v_expira);

  return query select v_caminho, v_expira;
end;
$$;
revoke execute on function public.preparar_upload_comprovante(uuid, text, bigint) from public;
grant execute on function public.preparar_upload_comprovante(uuid, text, bigint)
  to anon, authenticated, service_role;

create or replace function public.confirmar_comprovante(
  p_lancamento_id uuid,
  p_caminho text,
  p_nome_original text,
  p_tipo_mime text,
  p_tamanho_bytes bigint
)
returns table (caminho_anterior text, caminho text)
language plpgsql security definer set search_path = public as $$
declare
  v_ator uuid := public.ator_caixa_id();
  v_tipo text;
  v_data date;
  v_nome text;
  v_pendente public.comprovantes_uploads_pendentes%rowtype;
  v_metadata jsonb;
  v_tamanho_objeto bigint;
  v_mime_objeto text;
  v_anterior text;
begin
  if v_ator is null or not public.membro_caixa() then
    raise exception 'Acesso não liberado.';
  end if;

  v_nome := btrim(regexp_replace(coalesce(p_nome_original, ''), '[\\/[:cntrl:]]+', ' ', 'g'));
  v_nome := left(v_nome, 180);
  if char_length(v_nome) < 1 then
    v_nome := 'comprovante';
  end if;

  select l.tipo, l.data into v_tipo, v_data
  from public.lancamentos l
  where l.id = p_lancamento_id;
  if not found then
    raise exception 'Lançamento não encontrado.';
  end if;
  if v_tipo <> 'saida' then
    raise exception 'Comprovante é somente para saídas.';
  end if;

  perform pg_advisory_xact_lock(884500, (v_data - date '2000-01-01'));
  if not public.pode_editar_lancamento(p_lancamento_id) then
    raise exception 'Você não tem permissão para alterar o comprovante desta saída.';
  end if;

  select p.* into v_pendente
  from public.comprovantes_uploads_pendentes p
  where p.caminho = p_caminho
    and p.lancamento_id = p_lancamento_id
    and p.ator_id = v_ator
    and p.tipo_mime = p_tipo_mime
    and p.tamanho_bytes = p_tamanho_bytes
    and p.expira_em > now()
  for update;
  if not found then
    raise exception 'Envio do comprovante expirado ou inválido. Tente enviar de novo.';
  end if;

  select o.metadata into v_metadata
  from storage.objects o
  where o.bucket_id = 'comprovantes-saidas' and o.name = p_caminho;
  if not found then
    raise exception 'O arquivo do comprovante ainda não chegou ao servidor.';
  end if;

  v_mime_objeto := v_metadata ->> 'mimetype';
  if coalesce(v_metadata ->> 'size', '') ~ '^[0-9]+$' then
    v_tamanho_objeto := (v_metadata ->> 'size')::bigint;
  elsif coalesce(v_metadata ->> 'contentLength', '') ~ '^[0-9]+$' then
    v_tamanho_objeto := (v_metadata ->> 'contentLength')::bigint;
  end if;

  if v_mime_objeto is distinct from p_tipo_mime
     or v_tamanho_objeto is distinct from p_tamanho_bytes then
    raise exception 'O arquivo recebido não confere com o comprovante enviado.';
  end if;

  select c.caminho into v_anterior
  from public.comprovantes_lancamentos c
  where c.lancamento_id = p_lancamento_id
  for update;

  insert into public.comprovantes_lancamentos (
    lancamento_id, caminho, nome_original, tipo_mime, tamanho_bytes,
    criado_por, criado_em, atualizado_por, atualizado_em
  ) values (
    p_lancamento_id, p_caminho, v_nome, p_tipo_mime, p_tamanho_bytes,
    v_ator, now(), v_ator, now()
  )
  on conflict (lancamento_id) do update
  set caminho = excluded.caminho,
      nome_original = excluded.nome_original,
      tipo_mime = excluded.tipo_mime,
      tamanho_bytes = excluded.tamanho_bytes,
      atualizado_por = excluded.atualizado_por,
      atualizado_em = excluded.atualizado_em;

  delete from public.comprovantes_uploads_pendentes p
  where p.caminho = p_caminho;

  return query select v_anterior, p_caminho;
end;
$$;
revoke execute on function public.confirmar_comprovante(uuid, text, text, text, bigint) from public;
grant execute on function public.confirmar_comprovante(uuid, text, text, text, bigint)
  to anon, authenticated, service_role;

create or replace function public.remover_comprovante(p_lancamento_id uuid)
returns table (caminho text)
language plpgsql security definer set search_path = public as $$
declare
  v_tipo text;
  v_data date;
  v_caminho text;
begin
  if public.ator_caixa_id() is null or not public.membro_caixa() then
    raise exception 'Acesso não liberado.';
  end if;

  select l.tipo, l.data into v_tipo, v_data
  from public.lancamentos l
  where l.id = p_lancamento_id;
  if not found then
    raise exception 'Lançamento não encontrado.';
  end if;
  if v_tipo <> 'saida' then
    raise exception 'Comprovante é somente para saídas.';
  end if;

  perform pg_advisory_xact_lock(884500, (v_data - date '2000-01-01'));
  if not public.pode_editar_lancamento(p_lancamento_id) then
    raise exception 'Você não tem permissão para remover o comprovante desta saída.';
  end if;

  delete from public.comprovantes_lancamentos c
  where c.lancamento_id = p_lancamento_id
  returning c.caminho into v_caminho;
  if v_caminho is null then
    raise exception 'Esta saída não tem comprovante.';
  end if;

  delete from public.comprovantes_uploads_pendentes p
  where p.lancamento_id = p_lancamento_id;

  return query select v_caminho;
end;
$$;
revoke execute on function public.remover_comprovante(uuid) from public;
grant execute on function public.remover_comprovante(uuid)
  to anon, authenticated, service_role;

-- Atualizacao em tempo real do vinculo (o arquivo continua privado).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'comprovantes_lancamentos'
     ) then
    execute 'alter publication supabase_realtime add table public.comprovantes_lancamentos';
  end if;
end;
$$;
