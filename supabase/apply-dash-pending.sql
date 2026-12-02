-- DASH: SQL aplicado em 01/12/2026, migration por migration, via Supabase; não reexecutar. Ordem e versão original preservadas. Arquivo em LF de proposito:
-- as migrations 025611 e 025545 trocam texto dentro de funcoes e falham se as quebras de linha forem CRLF.
-- Cada migration tem seu proprio begin/commit; se uma falhar, pare e avise antes de rodar as seguintes.

-- == 20261201060419_daytrade_paper_capital_budget_gate.sql ==
begin;

-- Enforce the DASH-only paper capital allocation at the database boundary as well as
-- in application readiness. This is a fixed allocation ceiling, not a balance ledger.
alter function public.dt_apply_paper_bar(jsonb) rename to dt_apply_paper_bar_before_capital_budget;
revoke all on function public.dt_apply_paper_bar_before_capital_budget(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.dt_apply_paper_bar_before_capital_budget(jsonb) to service_role;

create function public.dt_apply_paper_bar(p_event jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_enabled boolean := coalesce((p_event->>'enabled')::boolean,false);
  v_budget numeric;
  v_exposure numeric;
begin
  if p_event is null or jsonb_typeof(p_event) is distinct from 'object' then
    raise exception 'invalid paper event';
  end if;

  if v_enabled then
    if p_event->>'capital_budget' in ('NaN','Infinity','-Infinity') or
       p_event->>'max_exposure' in ('NaN','Infinity','-Infinity') then
      raise exception 'invalid paper capital budget';
    end if;
    v_budget := nullif(p_event->>'capital_budget','')::numeric;
    v_exposure := nullif(p_event->>'max_exposure','')::numeric;
    if v_budget is null or v_budget <= 0 or v_exposure is null or
       v_exposure <= 0 or v_exposure > v_budget then
      raise exception 'invalid paper capital budget';
    end if;
  end if;

  return public.dt_apply_paper_bar_before_capital_budget(p_event);
end $$;

revoke all on function public.dt_apply_paper_bar(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.dt_apply_paper_bar(jsonb) to service_role;

commit;


-- == 20261201060430_daytrade_paper_equity_gate.sql ==
begin;

-- Enforce the configured paper allocation against realized paper P&L and reserve margin
-- for concurrent positions. The settings row lock serializes all instruments per owner.
alter function public.dt_apply_paper_bar(jsonb) rename to dt_apply_paper_bar_before_equity_gate;
revoke all on function public.dt_apply_paper_bar_before_equity_gate(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.dt_apply_paper_bar_before_equity_gate(jsonb) to service_role;

create function public.dt_apply_paper_bar(p_event jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_enabled boolean := coalesce((p_event->>'enabled')::boolean,false);
  v_owner uuid;
  v_instrument text;
  v_budget numeric;
  v_saved_budget numeric;
  v_exposure numeric;
  v_margin numeric;
  v_realized numeric;
  v_other_positions integer;
  v_max_positions integer;
  v_event jsonb := p_event;
begin
  if p_event is null or jsonb_typeof(p_event) is distinct from 'object' then
    raise exception 'invalid paper event';
  end if;

  if v_enabled then
    v_owner := nullif(p_event->>'owner_id','')::uuid;
    v_instrument := p_event->>'instrument';
    if p_event->>'capital_budget' in ('NaN','Infinity','-Infinity') or
       p_event->>'max_exposure' in ('NaN','Infinity','-Infinity') or
       p_event->>'margin_per_contract' in ('NaN','Infinity','-Infinity') then
      raise exception 'invalid paper capital budget';
    end if;
    v_budget := nullif(p_event->>'capital_budget','')::numeric;
    v_exposure := nullif(p_event->>'max_exposure','')::numeric;
    v_margin := nullif(p_event->>'margin_per_contract','')::numeric;
    v_max_positions := nullif(p_event->>'max_open_positions','')::integer;

    -- A service-role caller cannot arm paper with an unsaved or forged owner allocation.
    select nullif(s.execution_config->>'capitalBudget','')::numeric
      into v_saved_budget
      from public.dt_settings s
      where s.owner_id = v_owner
      for update;
    if v_saved_budget is null or v_budget is distinct from v_saved_budget or
       v_budget <= 0 or v_exposure is null or v_exposure <= 0 or v_exposure > v_budget or
       v_margin is null or v_margin <= 0 or v_max_positions is null or v_max_positions not between 1 and 5 then
      raise exception 'invalid paper capital budget';
    end if;

    select coalesce(sum(f.net_pnl),0) into v_realized
      from public.dt_paper_fills f
      where f.owner_id = v_owner and f.action = 'EXIT';
    select count(*)::integer into v_other_positions
      from public.dt_paper_state p
      where p.owner_id = v_owner and p.instrument <> v_instrument
        and (p.position_side <> 0 or p.pending_side <> 0);

    -- Profits and losses are cumulative across sessions. Existing/queued positions on
    -- other instruments reserve margin; the current instrument needs one contract of room.
    if v_other_positions >= v_max_positions or
       v_budget + v_realized - (v_other_positions * v_margin) < v_margin then
      v_event := jsonb_set(p_event, '{enabled}', 'false'::jsonb, true);
    end if;
  end if;

  return public.dt_apply_paper_bar_before_equity_gate(v_event);
end $$;

revoke all on function public.dt_apply_paper_bar(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.dt_apply_paper_bar(jsonb) to service_role;

commit;


-- == 20261201060441_daytrade_quote_bar_database_validation.sql ==
begin;

-- Repeat structural OHLCV validation inside the transactional persistence boundary.
-- Contract tick alignment and session hours remain checked by the authenticated API,
-- which owns the verified public contract metadata.
alter function public.dt_accept_market_quote(uuid, text, text, numeric, numeric, numeric, timestamptz, timestamptz, bigint, jsonb)
  rename to dt_accept_market_quote_before_bar_validation;
revoke all on function public.dt_accept_market_quote_before_bar_validation(uuid, text, text, numeric, numeric, numeric, timestamptz, timestamptz, bigint, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.dt_accept_market_quote_before_bar_validation(uuid, text, text, numeric, numeric, numeric, timestamptz, timestamptz, bigint, jsonb)
  to service_role;

create function public.dt_accept_market_quote(
  p_owner_id uuid,
  p_instrument text,
  p_provider text,
  p_last numeric,
  p_bid numeric,
  p_ask numeric,
  p_exchange_at timestamptz,
  p_received_at timestamptz,
  p_sequence bigint,
  p_bars jsonb
) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  v_rows integer;
  v_unique integer;
  v_exchange_minute timestamptz;
begin
  if p_owner_id is null or p_instrument is null or p_instrument !~ '^[A-Z0-9$]{3,12}$'
    or p_provider is distinct from 'PROFITDLL_DAYTRADE'
    or p_last is null or p_last <= 0 or p_last::text in ('NaN','Infinity','-Infinity')
    or (p_bid is not null and (p_bid <= 0 or p_bid::text in ('NaN','Infinity','-Infinity')))
    or (p_ask is not null and (p_ask <= 0 or p_ask::text in ('NaN','Infinity','-Infinity')))
    or (p_bid is not null and p_ask is not null and p_bid > p_ask)
    or p_exchange_at is null or p_received_at is null or p_received_at < p_exchange_at
    or p_sequence is null or p_sequence < 0
    or p_bars is null or pg_catalog.jsonb_typeof(p_bars) <> 'array'
    or pg_catalog.jsonb_array_length(p_bars) > 11 then
    raise exception 'invalid ProfitDLL quote or bars';
  end if;

  v_exchange_minute := pg_catalog.date_trunc('minute', p_exchange_at);
  select count(*)::integer, count(distinct b.bucket_at)::integer
    into v_rows, v_unique
    from pg_catalog.jsonb_to_recordset(p_bars) as b(
      bucket_at timestamptz, open numeric, high numeric, low numeric,
      close numeric, volume bigint, turnover numeric
    );
  if v_rows <> v_unique then
    raise exception 'duplicate ProfitDLL quote bars';
  end if;

  if exists (
    select 1 from pg_catalog.jsonb_to_recordset(p_bars) as b(
      bucket_at timestamptz, open numeric, high numeric, low numeric,
      close numeric, volume bigint, turnover numeric
    )
    where b.bucket_at is null or b.open is null or b.high is null or b.low is null
      or b.close is null or b.volume is null
      or b.bucket_at <> pg_catalog.date_trunc('minute', b.bucket_at)
      or b.bucket_at > v_exchange_minute
      or b.bucket_at < v_exchange_minute - interval '2 minutes'
      or b.open <= 0 or b.high <= 0 or b.low <= 0 or b.close <= 0 or b.volume <= 0
      or b.open::text in ('NaN','Infinity','-Infinity')
      or b.high::text in ('NaN','Infinity','-Infinity')
      or b.low::text in ('NaN','Infinity','-Infinity')
      or b.close::text in ('NaN','Infinity','-Infinity')
      or b.high < greatest(b.open,b.close,b.low)
      or b.low > least(b.open,b.close,b.high)
      or (b.turnover is not null and (
        b.turnover <= 0 or b.turnover::text in ('NaN','Infinity','-Infinity')
        or b.turnover < b.low*b.volume - greatest(0.01,b.high*b.volume*0.000000001)
        or b.turnover > b.high*b.volume + greatest(0.01,b.high*b.volume*0.000000001)
      ))
  ) then
    raise exception 'invalid ProfitDLL quote bar OHLCV, turnover, or timestamp';
  end if;

  return public.dt_accept_market_quote_before_bar_validation(
    p_owner_id,p_instrument,p_provider,p_last,p_bid,p_ask,p_exchange_at,p_received_at,p_sequence,p_bars
  );
end $$;

revoke all on function public.dt_accept_market_quote(uuid, text, text, numeric, numeric, numeric, timestamptz, timestamptz, bigint, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.dt_accept_market_quote(uuid, text, text, numeric, numeric, numeric, timestamptz, timestamptz, bigint, jsonb)
  to service_role;

commit;


-- == 20261201060452_daytrade_paper_only_database_gate.sql ==
begin;

-- DASH is not an OMS. Enforce the SIMULATED-only product mode below the API so a
-- future service-role bug cannot write real orders, real ledger rows, or broker positions.
alter table public.dt_orders
  add constraint dt_orders_simulated_only
    check (simulated is true and broker_order_id is null);

alter table public.dt_ledger
  add constraint dt_ledger_simulated_only
    check (simulated is true);

alter table public.dt_positions
  add constraint dt_positions_paper_only
    check (confirmed_by_broker is false);

commit;


-- == 20261201060502_daytrade_paper_risk_cost_parity.sql ==
begin;

-- Keep the database paper-entry risk estimate aligned with the walk-forward model:
-- price distance from the unadjusted open to the stop, plus one adverse slippage
-- allowance for entry and one for stop exit, plus fees on both sides. The previous
-- expression included entry slippage in the price distance and then charged it twice
-- again, which conservatively counted three slippage legs instead of two.
do $migration$
declare
  -- Patch the core state machine beneath the later validation, capital, and equity wrappers.
  v_oid regprocedure := 'public.dt_apply_paper_bar_before_session_gate(jsonb)'::regprocedure;
  v_definition text;
  v_old text := 'v_risk := abs((v_open + v_state.pending_side*(v_slip_ticks*v_tick))-v_state.pending_stop)*v_point
        + 2*v_fee + v_slip_ticks*v_tick*v_point;';
  v_new text := 'v_risk := abs(v_open-v_state.pending_stop)*v_point
        + 2*v_fee + 2*v_slip_ticks*v_tick*v_point;';
  v_match_count integer;
begin
  v_definition := pg_catalog.pg_get_functiondef(v_oid);
  v_match_count := (pg_catalog.length(v_definition) - pg_catalog.length(pg_catalog.replace(v_definition, v_old, ''))) / pg_catalog.length(v_old);
  if v_match_count <> 1 then
    raise exception 'Expected exactly one paper entry-risk formula, found %', v_match_count;
  end if;
  execute pg_catalog.replace(v_definition, v_old, v_new);
end
$migration$;

commit;


-- == 20261201060513_daytrade_seal_internal_rpcs.sql ==
begin;

-- Keep the externally callable boundaries as the only service-role entry points.
-- Their owners are the migration role (postgres); every wrapper uses a fixed empty
-- search_path and qualified object names before it reaches the internal state machine.
alter function public.dt_apply_paper_bar(jsonb) security definer;
alter function public.dt_apply_paper_bar(jsonb) set search_path = '';
revoke all on function public.dt_apply_paper_bar(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.dt_apply_paper_bar(jsonb) to service_role;

revoke all on function public.dt_apply_paper_bar_before_equity_gate(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.dt_apply_paper_bar_before_capital_budget(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.dt_apply_paper_bar_before_input_validation(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.dt_apply_paper_bar_before_session_gate(jsonb) from public, anon, authenticated, service_role;

-- Quote validation must not be skippable by calling the atomic persistence helper directly.
alter function public.dt_accept_market_quote(uuid, text, text, numeric, numeric, numeric, timestamptz, timestamptz, bigint, jsonb) security definer;
alter function public.dt_accept_market_quote(uuid, text, text, numeric, numeric, numeric, timestamptz, timestamptz, bigint, jsonb) set search_path = '';
revoke all on function public.dt_accept_market_quote(uuid, text, text, numeric, numeric, numeric, timestamptz, timestamptz, bigint, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.dt_accept_market_quote(uuid, text, text, numeric, numeric, numeric, timestamptz, timestamptz, bigint, jsonb)
  to service_role;
revoke all on function public.dt_accept_market_quote_before_bar_validation(uuid, text, text, numeric, numeric, numeric, timestamptz, timestamptz, bigint, jsonb)
  from public, anon, authenticated, service_role;

commit;


-- == 20261201060523_daytrade_persisted_confirmation_gate.sql ==
begin;

-- The server API already arms paper trading only when owner execution settings are
-- confirmed. Enforce the same invariant at the database boundary so a service call
-- cannot arm entries with forged or stale risk/cost parameters. Exits still flow
-- through the paper engine when the confirmation is missing or no longer matches.
alter function public.dt_apply_paper_bar(jsonb) rename to dt_apply_paper_bar_before_persisted_confirmation;
revoke all on function public.dt_apply_paper_bar_before_persisted_confirmation(jsonb)
  from public, anon, authenticated, service_role;

create function public.dt_apply_paper_bar(p_event jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_event jsonb := p_event;
  v_settings public.dt_settings%rowtype;
  v_config jsonb;
  v_confirmed boolean := false;
begin
  if p_event is null or pg_catalog.jsonb_typeof(p_event) is distinct from 'object' then
    raise exception 'invalid paper event';
  end if;

  if coalesce((p_event->>'enabled')::boolean, false) then
    select s.* into v_settings
      from public.dt_settings s
      where s.owner_id = nullif(p_event->>'owner_id', '')::uuid
      for update;
    v_config := v_settings.execution_config;

    if found
      and v_settings.execution_confirmed_at is not null
      and v_config->'confirmSource' = 'true'::jsonb
      and pg_catalog.char_length(pg_catalog.btrim(v_settings.execution_source_note)) >= 8
      and v_settings.execution_source_note = v_config->>'sourceNote'
      and pg_catalog.jsonb_typeof(v_config->'capitalBudget') = 'number'
      and pg_catalog.jsonb_typeof(v_config->'marginPerContract') = 'number'
      and pg_catalog.jsonb_typeof(v_config->'brokeragePerContract') = 'number'
      and pg_catalog.jsonb_typeof(v_config->'exchangeFeesPerContract') = 'number'
      and pg_catalog.jsonb_typeof(v_config->'slippageTicks') = 'number'
      and pg_catalog.jsonb_typeof(v_config->'maxLossPerTrade') = 'number'
      and pg_catalog.jsonb_typeof(v_config->'maxLossPerDay') = 'number'
      and pg_catalog.jsonb_typeof(v_config->'maxExposure') = 'number'
      and pg_catalog.jsonb_typeof(v_config->'lastEntry') = 'string'
      and pg_catalog.jsonb_typeof(v_config->'flatBy') = 'string'
      and p_event->>'last_entry' = v_config->>'lastEntry'
      and p_event->>'flat_by' = v_config->>'flatBy'
    then
      v_confirmed := true;
      -- JSON numeric types do not guarantee that a hostile event string can be cast.
      -- A malformed event disarms entries while leaving existing position exits alive.
      begin
        v_confirmed :=
          (p_event->>'capital_budget')::numeric = (v_config->>'capitalBudget')::numeric
          and (p_event->>'margin_per_contract')::numeric = (v_config->>'marginPerContract')::numeric
          and (p_event->>'fee_per_side')::numeric =
            (v_config->>'brokeragePerContract')::numeric + (v_config->>'exchangeFeesPerContract')::numeric
          and (p_event->>'slippage_ticks')::numeric = (v_config->>'slippageTicks')::numeric
          and (p_event->>'max_loss_per_trade')::numeric = (v_config->>'maxLossPerTrade')::numeric
          and (p_event->>'max_loss_per_day')::numeric = (v_config->>'maxLossPerDay')::numeric
          and (p_event->>'max_exposure')::numeric = (v_config->>'maxExposure')::numeric;
      exception
        when invalid_text_representation or numeric_value_out_of_range then
          v_confirmed := false;
      end;
    end if;

    if not v_confirmed then
      v_event := pg_catalog.jsonb_set(p_event, '{enabled}', 'false'::jsonb, true);
    end if;
  end if;

  return public.dt_apply_paper_bar_before_persisted_confirmation(v_event);
end $$;

revoke all on function public.dt_apply_paper_bar(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.dt_apply_paper_bar(jsonb) to service_role;

commit;

