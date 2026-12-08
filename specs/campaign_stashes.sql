-- Coffres : inventaires communs d'une campagne (cargaison et finances d'un navire,
-- coffre du groupe…). Préparés par le MJ ; les joueurs les modifient en passant par
-- le panneau MJ (message Ably stash-op), donc seule la policy du propriétaire existe.
-- Après auth_rls.sql (owns_campaign). Idempotent.
--
-- AriaTest : supabase db query --linked --project-ref qpxaaauzzbahsdhsjaqn -f specs/campaign_stashes.sql

create table if not exists public.campaign_stashes (
    id           text primary key,
    campaign_id  text references public.campaigns (id) on delete cascade,
    name         text,
    visible      boolean default true,
    items        jsonb,          -- [{ id, name, qty }]
    money        jsonb,          -- { couronne, orbe, sceptre, sou } | { francs }
    position     integer,
    updated_at   timestamptz default now()
);
create index if not exists campaign_stashes_parent_idx on public.campaign_stashes (campaign_id);

alter table public.campaign_stashes enable row level security;
drop policy if exists campaign_stashes_owner on public.campaign_stashes;
create policy campaign_stashes_owner on public.campaign_stashes for all to authenticated
    using (public.owns_campaign (campaign_id))
    with check (public.owns_campaign (campaign_id));
