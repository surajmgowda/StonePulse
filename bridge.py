#!/usr/bin/env python3
"""
StonePulse Local Weighbridge Bridge (RS-232 Serial -> Local WebSocket ws://127.0.0.1:8765)
Install once on the weighbridge PC:
  pip install pyserial websockets
Run:
  python bridge.py --port COM3 --baud 9600
"""
import argparse, asyncio, json, re
import serial
import websockets

CLIENTS = set()
LAST_KG = 0

async def handler(ws):
    CLIENTS.add(ws)
    try:
        await ws.wait_closed()
    finally:
        CLIENTS.discard(ws)

async def read_scale(port, baud):
    global LAST_KG
    ser = serial.Serial(port, baud, timeout=0.5)
    stable_count = 0
    while True:
        line = ser.readline().decode("ascii", errors="ignore").strip()
        m = re.search(r"(\d{3,6})", line)
        if m:
            kg = int(m.group(1))
            stable_count = stable_count + 1 if abs(kg - LAST_KG) <= 10 else 0
            LAST_KG = kg
            payload = json.dumps({"weightKg": kg, "stable": stable_count >= 3})
            if CLIENTS:
                await asyncio.gather(*(c.send(payload) for c in list(CLIENTS)), return_exceptions=True)
        await asyncio.sleep(0.15)

async def main():
    p = argparse.ArgumentParser()
    p.add_argument("--port", default="COM3")
    p.add_argument("--baud", type=int, default=9600)
    p.add_argument("--ws-port", type=int, default=8765)
    args = p.parse_args()
    print(f"StonePulse Weighbridge Bridge listening on ws://127.0.0.1:{args.ws_port} (reading {args.port} @ {args.baud})")
    async with websockets.serve(handler, "127.0.0.1", args.ws_port):
        await read_scale(args.port, args.baud)

if __name__ == "__main__":
    asyncio.run(main())
