-- =============================================================
-- PLINKO PLONKY / PIXEL ARCADE - SUPABASE DATABASE
-- Run once in the SQL Editor of a NEW Supabase project.
-- This project uses virtual credits only. No cash value.
-- =============================================================

-- PLAYER PROFILES ------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null,
  credits integer not null default 25 check (credits >= 0),
  last_bonus_date date,
  created_at timestamptz not null default now()
);

-- Usernames are case-insensitively unique.
create unique index if not exists profiles_username_lower_unique
  on public.profiles (lower(username));

-- GAME SHOP CATALOG ---------------------------------------------
create table if not exists public.game_catalog (
  slug text primary key,
  name text not null,
  price integer not null check (price >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- OWNED GAMES ----------------------------------------------------
create table if not exists public.game_unlocks (
  user_id uuid not null references public.profiles(id) on delete cascade,
  game_slug text not null references public.game_catalog(slug),
  unlocked_at timestamptz not null default now(),
  primary key (user_id, game_slug)
);

-- CREDIT LEDGER --------------------------------------------------
create table if not exists public.credit_transactions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  amount integer not null,
  reason text not null,
  created_at timestamptz not null default now()
);

-- ROW LEVEL SECURITY --------------------------------------------
alter table public.profiles enable row level security;
alter table public.game_catalog enable row level security;
alter table public.game_unlocks enable row level security;
alter table public.credit_transactions enable row level security;

-- No browser client can directly change wallet, unlocks, or catalog.
revoke all on table public.profiles from anon, authenticated;
revoke all on table public.game_catalog from anon, authenticated;
revoke all on table public.game_unlocks from anon, authenticated;
revoke all on table public.credit_transactions from anon, authenticated;

grant select on table public.profiles to authenticated;
grant select on table public.game_catalog to authenticated;
grant select on table public.game_unlocks to authenticated;
grant select on table public.credit_transactions to authenticated;

 drop policy if exists "Players read own profile" on public.profiles;
create policy "Players read own profile"
  on public.profiles for select to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "Signed-in players read active catalog" on public.game_catalog;
create policy "Signed-in players read active catalog"
  on public.game_catalog for select to authenticated
  using (active = true);

drop policy if exists "Players read own unlocks" on public.game_unlocks;
create policy "Players read own unlocks"
  on public.game_unlocks for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Players read own credit history" on public.credit_transactions;
create policy "Players read own credit history"
  on public.credit_transactions for select to authenticated
  using ((select auth.uid()) = user_id);

-- CHECK USERNAME AVAILABILITY -----------------------------------
-- This reveals only whether one requested username is available;
-- it does not expose the profiles table.
create or replace function public.is_username_available(p_username text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_username is null or p_username !~ '^[A-Za-z0-9_]{3,20}$' then false
    else not exists (
      select 1
      from public.profiles p
      where lower(p.username) = lower(trim(p_username))
    )
  end;
$$;

revoke all on function public.is_username_available(text) from public;
grant execute on function public.is_username_available(text) to anon, authenticated;

-- CREATE A PROFILE WHEN SUPABASE AUTH CREATES A USER -------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text;
begin
  v_username := trim(coalesce(new.raw_user_meta_data ->> 'username', ''));

  if v_username !~ '^[A-Za-z0-9_]{3,20}$' then
    v_username := 'Player_' || left(replace(new.id::text, '-', ''), 8);
  end if;

  begin
    insert into public.profiles (id, username, credits)
    values (new.id, v_username, 25);
  exception when unique_violation then
    -- In the rare event two signups race for the same username,
    -- give the later account a unique generated display name.
    insert into public.profiles (id, username, credits)
    values (
      new.id,
      'Player_' || left(replace(new.id::text, '-', ''), 8),
      25
    );
  end;

  insert into public.credit_transactions (user_id, amount, reason)
  values (new.id, 25, 'starter_credits');

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- GAME CATALOG SEED ----------------------------------------------
-- Keep this slug and price in sync with the GAMES entry in script.js.
insert into public.game_catalog (slug, name, price, active)
values ('welcome-demo', 'Welcome Demo', 0, true)
on conflict (slug) do update
set name = excluded.name,
    price = excluded.price,
    active = excluded.active;

-- BUY GAME -------------------------------------------------------
-- The database catalog is authoritative for price.
create or replace function public.buy_game(p_slug text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_price integer;
  v_balance integer;
begin
  if auth.uid() is null then
    raise exception 'You must sign in.';
  end if;

  select gc.price
    into v_price
  from public.game_catalog gc
  where gc.slug = p_slug and gc.active = true;

  if not found then
    raise exception 'That game is not available in the shop.';
  end if;

  if exists (
    select 1
    from public.game_unlocks gu
    where gu.user_id = auth.uid()
      and gu.game_slug = p_slug
  ) then
    raise exception 'You already own this game.';
  end if;

  update public.profiles
  set credits = credits - v_price
  where id = auth.uid()
    and credits >= v_price
  returning credits into v_balance;

  if not found then
    raise exception 'Not enough credits.';
  end if;

  insert into public.game_unlocks (user_id, game_slug)
  values (auth.uid(), p_slug);

  if v_price > 0 then
    insert into public.credit_transactions (user_id, amount, reason)
    values (auth.uid(), -v_price, 'game_purchase:' || p_slug);
  end if;

  return v_balance;
end;
$$;

-- DAILY BONUS ----------------------------------------------------
-- One claim per Supabase database calendar day, not browser storage.
create or replace function public.claim_daily_bonus()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_balance integer;
begin
  if auth.uid() is null then
    raise exception 'You must sign in.';
  end if;

  update public.profiles
  set credits = credits + 10,
      last_bonus_date = current_date
  where id = auth.uid()
    and (last_bonus_date is null or last_bonus_date < current_date)
  returning credits into v_balance;

  if not found then
    raise exception 'Your daily bonus has already been claimed.';
  end if;

  insert into public.credit_transactions (user_id, amount, reason)
  values (auth.uid(), 10, 'daily_bonus');

  return v_balance;
end;
$$;

-- PLINKO DROP ----------------------------------------------------
-- One ball costs 5 credits; a three-ball roll costs 15 credits.
-- Outcomes are generated on the server. Client animations only display them.
-- Slot indices returned to the client are zero-based (0 through 8).
create or replace function public.play_plinko(p_balls integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rewards integer[] := array[0, 2, 4, 7, 12, 7, 4, 2, 0];
  v_slot integer;
  v_reward integer;
  v_total integer := 0;
  v_charged_balance integer;
  v_final_balance integer;
  v_results jsonb := '[]'::jsonb;
  i integer;
begin
  if auth.uid() is null then
    raise exception 'You must sign in.';
  end if;

  if p_balls is null or p_balls not in (1, 3) then
    raise exception 'Choose one ball or three balls.';
  end if;

  -- Charge first. The update locks the player's row for this transaction.
  update public.profiles
  set credits = credits - (p_balls * 5)
  where id = auth.uid()
    and credits >= (p_balls * 5)
  returning credits into v_charged_balance;

  if not found then
    raise exception 'Not enough credits for that drop.';
  end if;

  insert into public.credit_transactions (user_id, amount, reason)
  values (auth.uid(), -(p_balls * 5), 'plinko_ball_cost');

  -- Choose each outcome on the server, never from client-supplied results.
  for i in 1..p_balls loop
    v_slot := floor(random() * array_length(v_rewards, 1))::integer;
    v_reward := v_rewards[v_slot + 1];
    v_total := v_total + v_reward;

    v_results := v_results || jsonb_build_array(
      jsonb_build_object('slot', v_slot, 'reward', v_reward)
    );
  end loop;

  update public.profiles
  set credits = credits + v_total
  where id = auth.uid()
  returning credits into v_final_balance;

  if v_total > 0 then
    insert into public.credit_transactions (user_id, amount, reason)
    values (auth.uid(), v_total, 'plinko_payout');
  end if;

  return jsonb_build_object(
    'credits_after_charge', v_charged_balance,
    'credits', v_final_balance,
    'payout', v_total,
    'results', v_results
  );
end;
$$;

-- FUNCTION PERMISSIONS -------------------------------------------
revoke all on function public.buy_game(text) from public;
revoke all on function public.claim_daily_bonus() from public;
revoke all on function public.play_plinko(integer) from public;

grant execute on function public.buy_game(text) to authenticated;
grant execute on function public.claim_daily_bonus() to authenticated;
grant execute on function public.play_plinko(integer) to authenticated;

-- No INSERT / UPDATE / DELETE policies are created for client roles.
-- All wallet and ownership changes must go through the functions above.
