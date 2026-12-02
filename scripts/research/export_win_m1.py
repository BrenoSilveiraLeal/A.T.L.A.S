"""Exporta candles M1 do WIN (um contrato por pregão, o de maior volume) do MT5 para CSV. SOMENTE LEITURA: usa apenas
symbol_select e copy_rates_range. Uso: .venv-mt5/Scripts/python.exe scripts/research/export_win_m1.py saida.csv"""
import MetaTrader5 as mt5, datetime as dt, csv, sys
mt5.initialize()
utc=dt.timezone.utc
out=sys.argv[1]
syms=["WINZ26","WINV26","WING27"]
for s in syms: mt5.symbol_select(s, True)
today=dt.date(2026,12,1)
rows=[]; days=0; per={}
d=today-dt.timedelta(days=200)
while d<=today:
    if d.weekday()<5:
        a=dt.datetime(d.year,d.month,d.day,8,0,tzinfo=utc); b=dt.datetime(d.year,d.month,d.day,20,0,tzinfo=utc)
        best=None
        for s in syms:
            r=mt5.copy_rates_range(s, mt5.TIMEFRAME_M1, a, b)
            if r is not None and len(r)>300 and (best is None or sum(x['real_volume'] for x in r)>best[2]): best=(s,r,sum(x['real_volume'] for x in r))
        if best:
            days+=1; per[best[0]]=per.get(best[0],0)+1
            for x in best[1]: rows.append((int(x['time']), float(x['open']), float(x['high']), float(x['low']), float(x['close']), int(x['tick_volume']), int(x['real_volume']), best[0]))
    d+=dt.timedelta(days=1)
print("dias com dados:", days, per, "primeiro:", dt.datetime.fromtimestamp(rows[0][0],utc) if rows else None)
with open(out,"w",newline="") as f:
    w=csv.writer(f); w.writerow(["time","open","high","low","close","tick_volume","real_volume","symbol"]); w.writerows(rows)
mt5.shutdown()
