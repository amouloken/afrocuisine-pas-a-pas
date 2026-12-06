-- À tester dans le projet de test avant mise en production.
begin;

create table public.afro_stripe_orders (
  session_id text primary key,
  payment_intent text not null unique,
  email text not null check (email = lower(btrim(email))),
  plan text not null check (plan in ('week', 'fortnight', 'month', 'quarter', 'year')),
  expires_at timestamptz not null,
  reversed_at timestamptz,
  login_sent_at timestamptz,
  sending_until timestamptz,
  created_at timestamptz not null default now()
);
create index afro_stripe_order_email on public.afro_stripe_orders (email, expires_at);
alter table public.afro_stripe_orders enable row level security;
revoke all on public.afro_stripe_orders from anon, authenticated;
grant select, insert, update on public.afro_stripe_orders to service_role;

-- Enregistrer un remboursement même si sa notification arrive avant celle du paiement.
create table public.afro_stripe_refunds (
  payment_intent text primary key,
  refunded_at timestamptz not null default now()
);
alter table public.afro_stripe_refunds enable row level security;
revoke all on public.afro_stripe_refunds from anon, authenticated;
grant select, insert on public.afro_stripe_refunds to service_role;

create function public.afro_register_stripe_order(
  p_session text, p_intent text, p_email text, p_plan text, p_paid_at timestamptz
) returns void
language plpgsql set search_path = '' set timezone = 'UTC' as $$
declare access_period interval;
begin
  access_period := case p_plan
    when 'week' then interval '7 days'
    when 'fortnight' then interval '14 days'
    when 'month' then interval '1 month'
    when 'quarter' then interval '3 months'
    when 'year' then interval '1 year'
  end;
  if access_period is null then raise exception 'Formule invalide'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_intent, 0));
  insert into public.afro_stripe_orders (session_id, payment_intent, email, plan, expires_at, reversed_at)
  values (p_session, p_intent, lower(btrim(p_email)), p_plan, p_paid_at + access_period,
    (select refunded_at from public.afro_stripe_refunds where payment_intent = p_intent))
  on conflict (session_id) do nothing;
end;
$$;

create function public.afro_reverse_stripe_order(p_intent text)
returns void
language plpgsql set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_intent, 0));
  insert into public.afro_stripe_refunds (payment_intent) values (p_intent) on conflict do nothing;
  update public.afro_stripe_orders set reversed_at = coalesce(reversed_at, now()) where payment_intent = p_intent;
end;
$$;

create function public.afro_claim_login_mail(p_session text)
returns boolean
language plpgsql set search_path = '' as $$
begin
  update public.afro_stripe_orders set sending_until = now() + interval '2 minutes'
  where session_id = p_session and login_sent_at is null and reversed_at is null
    and expires_at > now() and (sending_until is null or sending_until <= now());
  return found;
end;
$$;

revoke all on function public.afro_register_stripe_order(text,text,text,text,timestamptz) from public, anon, authenticated;
revoke all on function public.afro_reverse_stripe_order(text) from public, anon, authenticated;
revoke all on function public.afro_claim_login_mail(text) from public, anon, authenticated;
grant execute on function public.afro_register_stripe_order(text,text,text,text,timestamptz) to service_role;
grant execute on function public.afro_reverse_stripe_order(text) to service_role;
grant execute on function public.afro_claim_login_mail(text) to service_role;

insert into storage.buckets (id, name, public) values ('afrocuisine-prive', 'afrocuisine-prive', false)
on conflict (id) do nothing;

commit;
