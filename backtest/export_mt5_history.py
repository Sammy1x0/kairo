#!/usr/bin/env python3
"""Read-only MetaTrader 5 historical bar exporter for Kairo walk-forward validation.

Exports multi-year OHLC candles across D1, H4, H1, M30, M15, M5, and M1 into Kairo's
exact JSON schema without placing orders or exposing account credentials.

Usage (on Windows PC / VPS with MetaTrader 5 open):
  python backtest/export_mt5_history.py --symbols GBPUSD,EURUSD,XAUUSD --years 3 --out mt5_history.json
"""
import argparse
import json
import time
from datetime import datetime, timezone

def main():
    ap = argparse.ArgumentParser(description="Export read-only MT5 historical bars for Kairo.")
    ap.add_argument("--symbols", default="GBPUSD,EURUSD,XAUUSD", help="Comma-separated symbols")
    ap.add_argument("--years", type=float, default=3.0, help="Approximate years of history to request")
    ap.add_argument("--suffix", default="", help="Optional broker symbol suffix, e.g. .m or .pro")
    ap.add_argument("--out", default="mt5_history.json", help="Output JSON file path")
    args = ap.parse_args()

    import MetaTrader5 as mt5
    if not mt5.initialize():
        raise SystemExit(f"MetaTrader5 initialize() failed: {mt5.last_error()}")

    tf_map = {
        "D1": (mt5.TIMEFRAME_D1, int(max(400, args.years * 365))),
        "H4": (mt5.TIMEFRAME_H4, int(max(1200, args.years * 1600))),
        "H1": (mt5.TIMEFRAME_H1, int(max(3000, args.years * 6300))),
        "M30": (mt5.TIMEFRAME_M30, int(max(4000, args.years * 12600))),
        "M15": (mt5.TIMEFRAME_M15, int(max(6000, args.years * 25200))),
        "M5": (mt5.TIMEFRAME_M5, int(max(12000, min(120000, args.years * 75000)))),
        "M1": (mt5.TIMEFRAME_M1, int(max(20000, min(150000, args.years * 120000)))),
    }

    payload = {"t": int(time.time()), "exported_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "symbols": {}}
    try:
        for raw_sym in [s.strip().upper() for s in args.symbols.split(",") if s.strip()]:
            broker_sym = raw_sym + args.suffix
            mt5.symbol_select(broker_sym, True)
            tick = mt5.symbol_info_tick(broker_sym)
            frames = {}
            for tf_name, (tf_code, count) in tf_map.items():
                rates = mt5.copy_rates_from_pos(broker_sym, tf_code, 0, count)
                if rates is None or len(rates) == 0:
                    continue
                frames[tf_name] = [
                    [int(r["time"]), float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"])]
                    for r in rates
                ]
            payload["symbols"][raw_sym] = {
                "bid": float(tick.bid) if tick else None,
                "ask": float(tick.ask) if tick else None,
                "frames": frames,
            }
            counts = ", ".join(f"{k}:{len(v)}" for k, v in frames.items())
            print(f"{raw_sym} ({broker_sym}): {counts}")
    finally:
        mt5.shutdown()

    with open(args.out, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, separators=(",", ":"))
    print(f"Saved MT5 historical dataset to {args.out}")

if __name__ == "__main__":
    main()
