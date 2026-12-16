StonePulse Local Weighbridge Serial Bridge
==========================================
1. On the weighbridge PC (Windows/Linux), install Python 3 and run:
   pip install pyserial websockets
2. Connect your RS-232 weighbridge cable (e.g., COM3 @ 9600 baud) and run:
   python bridge.py --port COM3 --baud 9600
3. In StonePulse -> Settings -> Hardware & Gate, click "Connect Serial Bridge".
   Stable scale weights will stream directly into Pass 1 & Pass 2!
