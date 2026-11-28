begin;

create extension if not exists unaccent;

create or replace function public.search_public_books(
  p_search text default null,
  p_category text default null,
  p_status text default null,
  p_exchange_type text default null,
  p_limit integer default 24,
  p_offset integer default 0
)
returns setof public.public_books
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select b.*
  from public.public_books b
  where (p_category is null or b.category = p_category)
    and (p_status is null or b.status = p_status)
    and (p_exchange_type is null or b.exchange_type = p_exchange_type)
    and (
      p_search is null
      or btrim(p_search) = ''
      or unaccent(lower(coalesce(b.title,''))) like '%' || unaccent(lower(btrim(p_search))) || '%'
      or unaccent(lower(coalesce(b.author,''))) like '%' || unaccent(lower(btrim(p_search))) || '%'
      or unaccent(lower(coalesce(b.category,''))) like '%' || unaccent(lower(btrim(p_search))) || '%'
      or unaccent(lower(coalesce(b.description,''))) like '%' || unaccent(lower(btrim(p_search))) || '%'
    )
  order by b.created_at desc, b.id desc
  limit greatest(1, least(coalesce(p_limit,24),100))
  offset greatest(coalesce(p_offset,0),0);
$$;

revoke all on function public.search_public_books(text,text,text,text,integer,integer) from public, anon;
grant execute on function public.search_public_books(text,text,text,text,integer,integer) to anon, authenticated;

commit;
