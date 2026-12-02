import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("only confirmed dividend receipts increase the live buying room and exposure ceiling", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create schema atlas_private;
      create table public.capital_plans(owner_id uuid, ceiling numeric);
      create table public.live_positions(owner_id uuid, realized_pnl numeric, cost numeric);
      create table public.live_orders(owner_id uuid, side text, status text, reserved_cash numeric);
      create table public.live_dividends(owner_id uuid, payment_date date, received_on date, net numeric, received_net numeric);
      insert into public.capital_plans values ('00000000-0000-4000-8000-000000000001',100);
      insert into public.live_dividends values
        ('00000000-0000-4000-8000-000000000001',current_date-1,null,20,null),
        ('00000000-0000-4000-8000-000000000001',current_date-1,current_date,12.50,12.50);
      create function public.live_create_order(p_owner_id uuid,p_agent_id uuid,p_side text,p_quantity integer,p_limit numeric,p_reason text,p_paper_order_id uuid) returns numeric
      language plpgsql as $$
      declare v_ceiling numeric;
      begin
        select coalesce(ceiling,0) into v_ceiling from public.capital_plans where owner_id=p_owner_id;
        return v_ceiling;
      end $$;
    `);
    await db.exec(readFileSync("supabase/migrations/20261202190558_confirmed_live_dividend_cash.sql", "utf8"));
    const owner = "00000000-0000-4000-8000-000000000001";
    const room = await db.query<{ room: string }>("select atlas_private.live_agent_room($1,null) as room", [owner]);
    expect(Number(room.rows[0].room)).toBe(112.5);
    const ceiling = await db.query<{ ceiling: string }>("select public.live_create_order($1,null,null,null,null,null,null) as ceiling", [owner]);
    expect(Number(ceiling.rows[0].ceiling)).toBe(112.5);
  } finally { await db.close(); }
});
