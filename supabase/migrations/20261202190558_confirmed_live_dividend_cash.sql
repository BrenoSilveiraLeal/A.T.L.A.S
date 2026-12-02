-- An issuer's scheduled date is not proof that cash reached the Genial account.
-- Only a receipt confirmed against the statement may increase buying power.
create or replace function atlas_private.live_agent_room(p_owner_id uuid,p_agent_id uuid) returns numeric
language sql stable set search_path='' as $$
  select coalesce((select ceiling from public.capital_plans where owner_id=p_owner_id),0)
    + coalesce((select sum(realized_pnl) from public.live_positions where owner_id=p_owner_id),0)
    - coalesce((select sum(cost) from public.live_positions where owner_id=p_owner_id),0)
    - coalesce((select sum(reserved_cash) from public.live_orders where owner_id=p_owner_id
        and side='BUY' and status in ('PENDING','DISPATCHED','OPEN','PARTIALLY_FILLED','UNKNOWN')),0)
    + coalesce((select sum(received_net) from public.live_dividends where owner_id=p_owner_id
        and received_on <= (now() at time zone 'America/Sao_Paulo')::date),0)
$$;

-- The hard exposure ceiling must include the same confirmed cash, or a paid
-- dividend cannot be reinvested after the original deposits are fully deployed.
do $$
declare v_def text; v_new text;
begin
  v_def := pg_get_functiondef('public.live_create_order(uuid,uuid,text,integer,numeric,text,uuid)'::regprocedure);
  v_new := replace(v_def,
    'select coalesce(ceiling,0) into v_ceiling from public.capital_plans where owner_id=p_owner_id;',
    'select coalesce(ceiling,0) + coalesce((select sum(received_net) from public.live_dividends where owner_id=p_owner_id and received_on <= (now() at time zone ''America/Sao_Paulo'')::date),0) into v_ceiling from public.capital_plans where owner_id=p_owner_id;');
  if v_new = v_def then raise exception 'live_create_order ceiling patch did not match'; end if;
  execute v_new;
end $$;
