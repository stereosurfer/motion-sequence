#!/usr/bin/env python3
"""Send TUIO 2.0 (/tuio2/{frm,ptr,tok,alv}) or TUIO 1.1 OSC #bundle packets to 127.0.0.1."""
import argparse
import math
import socket
import struct
import time


def pad4(data: bytes) -> bytes:
    out = data + b"\x00"
    rem = len(out) % 4
    if rem:
        out += b"\x00" * (4 - rem)
    return out


def osc_message(address: str, tags: str, args: list) -> bytes:
    parts = [pad4(address.encode("utf-8")), pad4(("," + tags).encode("utf-8"))]
    for tag, val in zip(tags, args):
        if tag == "i":
            parts.append(struct.pack(">i", int(val)))
        elif tag == "f":
            parts.append(struct.pack(">f", float(val)))
        elif tag == "s":
            parts.append(pad4(str(val).encode("utf-8")))
        elif tag == "t":
            parts.append(struct.pack(">Q", int(val)))
        else:
            raise ValueError(f"Unsupported tag {tag}")
    return b"".join(parts)


def osc_bundle(messages: list[bytes], timetag: int = 1) -> bytes:
    out = bytearray(b"#bundle\x00" + struct.pack(">Q", timetag))
    for m in messages:
        out.extend(struct.pack(">i", len(m)))
        out.extend(m)
    return bytes(out)


def build_tuio2_bundle(frame_id: int, t_sec: float) -> bytes:
    ptr_x = 0.68 + 0.16 * math.sin(t_sec * 1.4)
    ptr_y = 0.72 + 0.02 * math.cos(t_sec * 2.1)
    tok_x = 0.30 + 0.04 * math.cos(t_sec)
    tok_y = 0.48 + 0.04 * math.sin(t_sec)
    press = 0.55 + 0.35 * math.sin(t_sec * 2.0)
    msgs = [
        osc_message("/tuio2/frm", "itis", [frame_id, 1, (1920 << 16) | 1080, "MotionTuioDemo"]),
        osc_message("/tuio2/tok", "iiifff", [1, 100, 7, tok_x, tok_y, t_sec % (2 * math.pi)]),
        osc_message("/tuio2/ptr", "iiiffffff", [11, 1, 1, ptr_x, ptr_y, 0.0, 0.0, 0.025, press]),
        osc_message("/tuio2/alv", "ii", [1, 11]),
    ]
    return osc_bundle(msgs, timetag=1)


def build_tuio11_bundle(frame_id: int, t_sec: float) -> bytes:
    ptr_x = 0.5 + 0.25 * math.sin(t_sec)
    ptr_y = 0.5 + 0.20 * math.cos(t_sec)
    msgs = [
        osc_message("/tuio/2Dcur", "si", ["alive", 11]),
        osc_message("/tuio/2Dcur", "sifffff", ["set", 11, ptr_x, ptr_y, 0.1, 0.0, 0.0]),
        osc_message("/tuio/2Dcur", "si", ["fseq", frame_id]),
    ]
    return osc_bundle(msgs, timetag=1)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--port", type=int, default=19197)
    ap.add_argument("--tuio11", action="store_true", help="Send TUIO 1.1 (/tuio/2Dcur) instead of TUIO 2.0")
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--duration", type=float, default=4.0)
    ap.add_argument("--rate", type=float, default=30.0)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    builder = build_tuio11_bundle if args.tuio11 else build_tuio2_bundle
    if args.dry_run:
        pkt = builder(1, 0.3)
        print(f"TUIO {'1.1' if args.tuio11 else '2.0'} bundle bytes={len(pkt)} hex={pkt[:48].hex()}...")
        return 0

    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    target = ("127.0.0.1", args.port)
    try:
        if args.once:
            sock.sendto(builder(1, 0.2), target)
            return 0
        start = time.monotonic()
        period = 1.0 / max(1.0, args.rate)
        fid = 1
        while time.monotonic() - start < args.duration:
            t_sec = time.monotonic() - start
            sock.sendto(builder(fid, t_sec), target)
            fid += 1
            time.sleep(period)
        # Send empty alive to release virtual cursors cleanly
        if not args.tuio11:
            sock.sendto(osc_bundle([osc_message("/tuio2/alv", "", [])]), target)
        else:
            sock.sendto(osc_bundle([osc_message("/tuio/2Dcur", "s", ["alive"])]), target)
    finally:
        sock.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
