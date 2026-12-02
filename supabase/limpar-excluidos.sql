-- Limpar excluídos (botão do app, só para admin). Rodar uma vez no SQL do Supabase.
-- Lista os polígonos excluídos há mais de p_dias dias, com tamanho na base e nos arquivos.
create or replace function public.carreg_excluidos(p_dias int)
returns table(id text, pol text, banco text, data text, excluido_em timestamptz, excluido_por text,
              furos bigint, bytes_base bigint, arquivos bigint, bytes_arquivos bigint)
language sql stable security definer set search_path = public, storage as $$
  select p.id, p.doc->>'pol', p.doc->>'banco', p.doc->>'data', p.atualizado_em, p.atualizado_por,
    (select count(*) from carreg_furos f where f.poly_id = p.id),
    pg_column_size(p.doc)::bigint + coalesce((select sum(pg_column_size(f.doc)) from carreg_furos f where f.poly_id = p.id), 0)::bigint,
    (select count(*) from storage.objects o where o.bucket_id = 'carreg-fotos' and o.name like p.id || '/%'),
    coalesce((select sum((o.metadata->>'size')::bigint) from storage.objects o where o.bucket_id = 'carreg-fotos' and o.name like p.id || '/%'), 0)::bigint
  from carreg_polys p
  where p.excluido and p.atualizado_em < now() - make_interval(days => greatest(p_dias, 7))
  order by p.atualizado_em;
$$;

-- Apaga de vez UM polígono, só se ainda estiver excluído há mais de p_dias dias. Devolve true se apagou.
create or replace function public.carreg_apagar_excluido(p_id text, p_dias int)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  perform 1 from carreg_polys where id = p_id and excluido
    and atualizado_em < now() - make_interval(days => greatest(p_dias, 7)) for update;
  if not found then return false; end if;
  delete from carreg_furos where poly_id = p_id;
  delete from carreg_polys where id = p_id and excluido;
  return true;
end $$;

revoke all on function public.carreg_excluidos(int) from public, anon, authenticated;
revoke all on function public.carreg_apagar_excluido(text, int) from public, anon, authenticated;
grant execute on function public.carreg_excluidos(int) to service_role;
grant execute on function public.carreg_apagar_excluido(text, int) to service_role;
