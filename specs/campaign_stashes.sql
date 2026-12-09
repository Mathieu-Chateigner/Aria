-- Coffres : inventaires communs d'une campagne (cargaison et finances d'un navire,
-- coffre du groupe…). Le MJ les crée, les nomme, les partage ou non (ses lignes,
-- policy du propriétaire). Le CONTENU (objets, bourse) ne change que par
-- stash_op(), pour le MJ comme pour les joueurs : une opération est un delta appliqué
-- sous verrou de ligne, donc deux joueurs qui cliquent + en même temps s'additionnent,
-- et un joueur modifie un coffre partagé même quand le MJ n'est pas connecté.
-- Les joueurs lisent les coffres partagés par stash_list().
-- Après auth_rls.sql (owns_campaign, owns_character). Idempotent.
--
-- AriaTest : supabase db query --linked --project-ref qpxaaauzzbahsdhsjaqn -f specs/campaign_stashes.sql

create table if not exists public.campaign_stashes (
    id           text primary key,
    campaign_id  text references public.campaigns (id) on delete cascade,
    name         text,
    visible      boolean default true,
    items        jsonb default '[]'::jsonb,   -- [{ id, name, qty }]
    money        jsonb default '{}'::jsonb,   -- { couronne, orbe, sceptre, sou } | { francs }
    position     integer,
    updated_at   timestamptz default now()
);
-- The GM panel's upsert leaves items/money out (ENT `ro`): a new row takes these.
alter table public.campaign_stashes alter column items set default '[]'::jsonb;
alter table public.campaign_stashes alter column money set default '{}'::jsonb;
create index if not exists campaign_stashes_parent_idx on public.campaign_stashes (campaign_id);

alter table public.campaign_stashes enable row level security;
drop policy if exists campaign_stashes_owner on public.campaign_stashes;
create policy campaign_stashes_owner on public.campaign_stashes for all to authenticated
    using (public.owns_campaign (campaign_id))
    with check (public.owns_campaign (campaign_id));

-- Is p_char the caller's character, seated at campaign p_camp?
create or replace function public.stash_seat (p_char text, p_camp text)
returns boolean language sql stable security definer set search_path = public as $$
    select exists (
        select 1 from public.characters ch
          join public.saves s on s.save_key = ch.save_key
          join public.campaigns c on upper(c.join_code) = upper(ch.campaign_key)
         where ch.id = p_char and c.id = p_camp and s.owner = auth.uid()
           and coalesce(ch.campaign_key, '') <> ''
    );
$$;
revoke all on function public.stash_seat (text, text) from public, anon;

-- The shared stashes of the campaign the caller's character p_char sits at.
create or replace function public.stash_list (p_char text)
returns table (id text, name text, items jsonb, money jsonb)
language sql stable security definer set search_path = public as $$
    select st.id, coalesce(st.name, 'Coffre'), coalesce(st.items, '[]'::jsonb), coalesce(st.money, '{}'::jsonb)
      from public.campaign_stashes st
     where st.visible and public.stash_seat(p_char, st.campaign_id)
     order by st.position nulls last, st.id;
$$;
revoke all on function public.stash_list (text) from public, anon;
grant execute on function public.stash_list (text) to authenticated;

-- One change to a stash's contents; the same rule as applyStashOp() in aria-shared.js.
-- The GM of the campaign reaches every stash; a player (p_char seated there) the
-- shared ones only. Returns the stash after the change, or null when refused.
--   item-add  { name, qty? }  adds to the item of that name (any case), else a new row
--   item-qty  { item, d }     refused when it would go below 0 (a « Prendre » on an
--                             item someone just took fails instead of going negative)
--   item-name { item, name }   item-del { item }
--   money     { key, d }      a coin of the campaign's variant, clamped at 0
create or replace function public.stash_op (p_stash text, p_op jsonb, p_char text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
    st     public.campaign_stashes;
    kind   text;
    t      text := p_op ->> 't';
    nm     text := left(btrim(coalesce(p_op ->> 'name', '')), 80);
    d      bigint := 0;
    q      bigint;
    idx    int;
    v_items  jsonb;
    v_money  jsonb;
begin
    select * into st from public.campaign_stashes where id = p_stash for update;
    if not found then return null; end if;
    if not public.owns_campaign(st.campaign_id)
       and not (coalesce(st.visible, false) and p_char is not null and public.stash_seat(p_char, st.campaign_id)) then
        return null;
    end if;
    select coalesce(c.aria_type, 'ancient') into kind from public.campaigns c where c.id = st.campaign_id;
    v_items := coalesce(st.items, '[]'::jsonb);
    v_money := coalesce(st.money, '{}'::jsonb);
    if jsonb_typeof(p_op -> 'd') = 'number' then
        d := greatest(-1000000, least(1000000, trunc((p_op ->> 'd')::numeric)));
    end if;
    if p_op ? 'item' then
        select e.i - 1 into idx from jsonb_array_elements(v_items) with ordinality as e(v, i)
         where e.v ->> 'id' = p_op ->> 'item' limit 1;
    end if;

    if t = 'item-add' then
        if nm = '' then return null; end if;
        q := 1;
        if jsonb_typeof(p_op -> 'qty') = 'number' then
            q := greatest(1, least(99999, trunc((p_op ->> 'qty')::numeric)));
        end if;
        select e.i - 1 into idx from jsonb_array_elements(v_items) with ordinality as e(v, i)
         where lower(e.v ->> 'name') = lower(nm) limit 1;
        if idx is not null then
            v_items := jsonb_set(v_items, array[idx::text, 'qty'],
                to_jsonb(least(99999, coalesce((v_items -> idx ->> 'qty')::numeric::bigint, 0) + q)));
        else
            if jsonb_array_length(v_items) >= 200 then return null; end if;
            v_items := v_items || jsonb_build_array(jsonb_build_object(
                'id', left(replace(gen_random_uuid()::text, '-', ''), 16), 'name', nm, 'qty', q));
        end if;
    elsif t = 'item-qty' then
        if idx is null or d = 0 then return null; end if;
        q := coalesce((v_items -> idx ->> 'qty')::numeric::bigint, 0) + greatest(-1000, least(1000, d));
        if q < 0 then return null; end if;
        v_items := jsonb_set(v_items, array[idx::text, 'qty'], to_jsonb(least(99999, q)));
    elsif t = 'item-name' then
        if idx is null or nm = '' then return null; end if;
        v_items := jsonb_set(v_items, array[idx::text, 'name'], to_jsonb(nm));
    elsif t = 'item-del' then
        if idx is null then return null; end if;
        v_items := v_items - idx;
    elsif t = 'money' then
        if d = 0 or not ((kind = 'contemporary' and p_op ->> 'key' = 'francs')
                      or (kind <> 'contemporary' and p_op ->> 'key' in ('couronne', 'orbe', 'sceptre', 'sou'))) then
            return null;
        end if;
        v_money := jsonb_set(v_money, array[p_op ->> 'key'],
            to_jsonb(greatest(0, least(1000000000, coalesce((v_money ->> (p_op ->> 'key'))::numeric::bigint, 0) + d))));
    else
        return null;
    end if;

    update public.campaign_stashes set items = v_items, money = v_money, updated_at = now() where id = p_stash;
    return jsonb_build_object('id', st.id, 'name', coalesce(st.name, 'Coffre'), 'items', v_items, 'money', v_money);
end;
$$;
revoke all on function public.stash_op (text, jsonb, text) from public, anon;
grant execute on function public.stash_op (text, jsonb, text) to authenticated;
