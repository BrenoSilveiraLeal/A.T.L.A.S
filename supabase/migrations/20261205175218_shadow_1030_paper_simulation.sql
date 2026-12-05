begin;

-- Independent research ledger. The existing opening-range-vwap-v1 paper engine and its risk
-- configuration remain untouched. These fixed assumptions are NOT broker-verified costs.
create table public.dt_shadow_1030_state (
  owner_id uuid not null references auth.users(id),
  instrument text not null check (instrument ~ '^[A-Z0-9$]{3,12}$'),
  session_day date not null,
  last_bar_at timestamptz,
  range_high numeric,
  range_low numeric,
  range_count integer not null default 0,
  valid_sample boolean not null default true,
  pending_side integer not null default 0 check (pending_side in (-1,0,1)),
  position_side integer not null default 0 check (position_side in (-1,0,1)),
  entry_price numeric,
  stop_price numeric,
  trades_today integer not null default 0 check (trades_today between 0 and 1),
  realized_net_2 numeric not null default 0,
  updated_at timestamptz not null default now(),
  primary key (owner_id, instrument)
);

create table public.dt_shadow_1030_fills (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users(id),
  instrument text not null,
  session_day date not null,
  bar_at timestamptz not null,
  action text not null check (action in ('ENTRY','EXIT')),
  side text not null check (side in ('BUY','SELL')),
  price numeric not null,
  reason text not null,
  gross_pnl numeric,
  net_cost_2 numeric,
  net_cost_4 numeric,
  cost_verified boolean not null default false check (cost_verified = false),
  unique (owner_id, instrument, session_day, bar_at, action)
);

alter table public.dt_shadow_1030_state enable row level security;
alter table public.dt_shadow_1030_fills enable row level security;
revoke all on public.dt_shadow_1030_state, public.dt_shadow_1030_fills from public, anon, authenticated, service_role;
grant select on public.dt_shadow_1030_state, public.dt_shadow_1030_fills to authenticated;
grant select on public.dt_shadow_1030_state, public.dt_shadow_1030_fills to service_role;
create policy owner_aal2_select on public.dt_shadow_1030_state for select to authenticated
  using (owner_id=(select auth.uid()) and (select atlas_private.is_atlas_owner()));
create policy owner_aal2_select on public.dt_shadow_1030_fills for select to authenticated
  using (owner_id=(select auth.uid()) and (select atlas_private.is_atlas_owner()));

create function public.dt_apply_shadow_1030_bar(p_event jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_owner uuid := nullif(p_event->>'owner_id','')::uuid;
  v_instrument text := p_event->>'instrument';
  v_at timestamptz := nullif(p_event->>'bar_at','')::timestamptz;
  v_open numeric := nullif(p_event->>'open','')::numeric;
  v_high numeric := nullif(p_event->>'high','')::numeric;
  v_low numeric := nullif(p_event->>'low','')::numeric;
  v_close numeric := nullif(p_event->>'close','')::numeric;
  v_day date;
  v_clock text;
  v_state public.dt_shadow_1030_state%rowtype;
  v_mode text;
  v_halted boolean;
  v_session text;
  v_action text := 'NO_ACTION';
  v_side integer;
  v_exit numeric;
  v_gross numeric;
begin
  if p_event is null or pg_catalog.jsonb_typeof(p_event) is distinct from 'object'
    or v_owner is null or v_instrument !~ '^[A-Z0-9$]{3,12}$' or v_at is null
    or v_open is null or v_high is null or v_low is null or v_close is null
    or v_low <= 0 or v_low > least(v_open,v_close) or v_high < greatest(v_open,v_close)
    or pg_catalog.date_trunc('minute',v_at) <> v_at then
    raise exception 'invalid shadow 1030 bar';
  end if;
  v_day := (v_at at time zone 'America/Sao_Paulo')::date;
  v_clock := pg_catalog.to_char(v_at at time zone 'America/Sao_Paulo','HH24:MI');
  select s.mode,s.halted into v_mode,v_halted from public.dt_settings s where s.owner_id=v_owner for update;
  select s.status into v_session from public.dt_sessions s
    where s.owner_id=v_owner and s.day=v_day and s.plan->>'instrument'=v_instrument;
  if v_mode is distinct from 'SIMULATED' or v_halted is true or v_session is null or v_session not in ('OPEN','PAUSED') then
    return pg_catalog.jsonb_build_object('action','DISABLED');
  end if;

  insert into public.dt_shadow_1030_state(owner_id,instrument,session_day)
    values(v_owner,v_instrument,v_day) on conflict(owner_id,instrument) do nothing;
  select * into v_state from public.dt_shadow_1030_state
    where owner_id=v_owner and instrument=v_instrument for update;
  if v_state.session_day <> v_day then
    v_state.session_day:=v_day; v_state.last_bar_at:=null; v_state.range_high:=null;
    v_state.range_low:=null; v_state.range_count:=0; v_state.valid_sample:=true;
    v_state.pending_side:=0; v_state.position_side:=0; v_state.entry_price:=null;
    v_state.stop_price:=null; v_state.trades_today:=0; v_state.realized_net_2:=0;
  end if;
  if v_state.last_bar_at is not null and v_at <= v_state.last_bar_at then
    return pg_catalog.jsonb_build_object('action','DUPLICATE','tradesToday',v_state.trades_today);
  end if;
  if v_state.last_bar_at is null and v_clock <> '09:00' or
     v_state.last_bar_at is not null and v_at-v_state.last_bar_at <> interval '1 minute' then
    v_state.valid_sample:=false; v_state.pending_side:=0;
    v_state.position_side:=0; v_state.entry_price:=null; v_state.stop_price:=null;
    v_action:='DATA_GAP';
  end if;

  if v_state.valid_sample then
    if v_clock >= '09:00' and v_clock < '10:00' then
      v_state.range_high:=greatest(coalesce(v_state.range_high,v_high),v_high);
      v_state.range_low:=least(coalesce(v_state.range_low,v_low),v_low);
      v_state.range_count:=v_state.range_count+1;
    end if;
    -- A complete 250-point stop plus adverse slippage and even the R$ 4 scenario
    -- reserves R$ 56, within the owner's R$ 60 daily research cap.
    if v_clock='10:29' and v_state.range_count=60 and v_state.trades_today=0
       and v_state.realized_net_2 > -60 and 250*0.2+2*5*0.2+4 <= 60 then
      v_state.pending_side:=case when v_close>v_state.range_high then 1 when v_close<v_state.range_low then -1 else 0 end;
      if v_state.pending_side<>0 then v_action:='ENTRY_QUEUED'; end if;
    end if;
    if v_clock='10:30' and v_state.pending_side<>0 and v_state.trades_today=0 then
      v_side:=v_state.pending_side;
      v_state.pending_side:=0;
      v_state.position_side:=v_side;
      v_state.entry_price:=v_open+v_side*5; -- one adverse WIN tick, same as win_shadow.py
      v_state.stop_price:=v_state.entry_price-v_side*250;
      v_state.trades_today:=1;
      insert into public.dt_shadow_1030_fills(owner_id,instrument,session_day,bar_at,action,side,price,reason)
        values(v_owner,v_instrument,v_day,v_at,'ENTRY',case when v_side=1 then 'BUY' else 'SELL' end,v_state.entry_price,'NEXT_OPEN');
      v_action:='ENTRY_FILLED';
    end if;
    if v_state.position_side<>0 then
      v_side:=v_state.position_side;
      if (v_side=1 and v_low<=v_state.stop_price) or (v_side=-1 and v_high>=v_state.stop_price) then
        v_exit:=v_state.stop_price-v_side*5;
        v_action:='STOP_EXIT';
      elsif v_clock='17:34' then
        v_exit:=v_close-v_side*5;
        v_action:='TIME_EXIT';
      end if;
      if v_exit is not null then
        v_gross:=v_side*(v_exit-v_state.entry_price)*0.2;
        v_state.realized_net_2:=v_state.realized_net_2+v_gross-2;
        insert into public.dt_shadow_1030_fills(owner_id,instrument,session_day,bar_at,action,side,price,reason,gross_pnl,net_cost_2,net_cost_4)
          values(v_owner,v_instrument,v_day,v_at,'EXIT',case when v_side=1 then 'SELL' else 'BUY' end,
            v_exit,v_action,v_gross,v_gross-2,v_gross-4);
        v_state.position_side:=0; v_state.entry_price:=null; v_state.stop_price:=null;
      end if;
    end if;
  end if;
  v_state.last_bar_at:=v_at; v_state.updated_at:=now();
  update public.dt_shadow_1030_state set session_day=v_state.session_day,last_bar_at=v_state.last_bar_at,
    range_high=v_state.range_high,range_low=v_state.range_low,range_count=v_state.range_count,
    valid_sample=v_state.valid_sample,pending_side=v_state.pending_side,position_side=v_state.position_side,
    entry_price=v_state.entry_price,stop_price=v_state.stop_price,trades_today=v_state.trades_today,
    realized_net_2=v_state.realized_net_2,updated_at=v_state.updated_at
    where owner_id=v_owner and instrument=v_instrument;
  return pg_catalog.jsonb_build_object('action',v_action,'positionSide',v_state.position_side,
    'tradesToday',v_state.trades_today,'validSample',v_state.valid_sample,'netCost2',v_state.realized_net_2);
end $$;

revoke all on function public.dt_apply_shadow_1030_bar(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.dt_apply_shadow_1030_bar(jsonb) to service_role;

commit;
