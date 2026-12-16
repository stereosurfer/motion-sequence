"""Send OSC 1.0 UDP packets (loopback only) to Motion Sequence 2.0."""
import argparse
import math
import socket
import struct
import sys
import time


def _validate_address(address: str) -> bytes:
    if not isinstance(address, str) or not address.startswith('/'):
        raise ValueError(f'OSC address must start with "/": {address!r}')
    raw = address.encode('utf-8')
    if not raw or len(raw) > 4096:
        raise ValueError('OSC address length out of range')
    if any(b < 0x20 or b == 0x7F for b in raw):
        raise ValueError(f'OSC address contains control characters: {address!r}')
    return raw


def _pad4(raw: bytes) -> bytes:
    pad = (4 - ((len(raw) + 1) % 4)) % 4
    return raw + b'\x00' * (1 + pad)


def osc_message(address: str, *args) -> bytes:
    addr_bytes = _pad4(_validate_address(address))
    tags = [',']
    payload = bytearray()
    for v in args:
        if isinstance(v, bool):
            tags.append('T' if v else 'F')
        elif isinstance(v, int):
            if v < -0x80000000 or v > 0x7FFFFFFF:
                raise ValueError(f'int32 out of range: {v}')
            tags.append('i')
            payload.extend(struct.pack('>i', v))
        elif isinstance(v, float):
            if not math.isfinite(v):
                raise ValueError(f'non-finite float: {v}')
            tags.append('f')
            payload.extend(struct.pack('>f', v))
        elif isinstance(v, str):
            sb = v.encode('utf-8')
            if b'\x00' in sb:
                raise ValueError('string argument cannot contain NUL byte')
            tags.append('s')
            payload.extend(_pad4(sb))
        else:
            raise TypeError(f'Unsupported OSC argument type: {type(v).__name__}')
    tag_bytes = _pad4(''.join(tags).encode('ascii'))
    return addr_bytes + tag_bytes + bytes(payload)


def osc_bundle(messages: list[bytes], timetag: int = 1) -> bytes:
    out = bytearray(b'#bundle\x00')
    out.extend(struct.pack('>Q', timetag))
    for msg in messages:
        out.extend(struct.pack('>i', len(msg)))
        out.extend(msg)
    return bytes(out)


def _parse_cli_arg(token: str):
    if token in ('true', 'True'):
        return True
    if token in ('false', 'False'):
        return False
    try:
        if '.' not in token and 'e' not in token.lower():
            return int(token)
    except ValueError:
        pass
    try:
        return float(token)
    except ValueError:
        return token


def _emit(sock, port: int, packet: bytes, label: str, dry_run: bool) -> None:
    if dry_run:
        print(f'[dry-run] 127.0.0.1:{port} {label} ({len(packet)} bytes) {packet.hex()}')
        return
    sock.sendto(packet, ('127.0.0.1', port))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=19197, help='Loopback UDP port (default: 19197)')
    parser.add_argument('--address', help='Send a single custom OSC address (e.g. /gate/a)')
    parser.add_argument('--args', nargs='*', default=[], help='Arguments for --address')
    parser.add_argument('--once', action='store_true', help='Send /gate/a, /xy1, /world/gravity once and exit')
    parser.add_argument('--bundle', action='store_true', help='Send demo packets wrapped in an OSC #bundle')
    parser.add_argument('--duration', type=float, default=2.0, help='Stream duration in seconds (default: 2.0)')
    parser.add_argument('--rate', type=float, default=30.0, help='Stream rate in Hz (default: 30.0)')
    parser.add_argument('--dry-run', action='store_true', help='Print encoded packets without sending UDP')
    args = parser.parse_args()

    if not (1 <= args.port <= 65535):
        parser.error('--port must be between 1 and 65535')

    sock = None if args.dry_run else socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        if args.address:
            parsed = [_parse_cli_arg(a) for a in args.args]
            pkt = osc_message(args.address, *parsed)
            _emit(sock, args.port, pkt, f'{args.address} {parsed}', args.dry_run)
            return 0

        if args.once or args.bundle:
            m1 = osc_message('/gate/a', 1)
            m2 = osc_message('/xy1', 0.35, 0.65)
            m3 = osc_message('/world/gravity', 0.85)
            if args.bundle:
                pkt = osc_bundle([m1, m2, m3])
                _emit(sock, args.port, pkt, '#bundle[/gate/a, /xy1, /world/gravity]', args.dry_run)
            else:
                _emit(sock, args.port, m1, '/gate/a [1]', args.dry_run)
                _emit(sock, args.port, m2, '/xy1 [0.35, 0.65]', args.dry_run)
                _emit(sock, args.port, m3, '/world/gravity [0.85]', args.dry_run)
            return 0

        steps = max(1, int(args.duration * args.rate))
        dt = 1.0 / max(1.0, args.rate)
        _emit(sock, args.port, osc_message('/gate/a', 1), '/gate/a [1]', args.dry_run)
        for i in range(steps):
            phase = 2.0 * math.pi * i / max(1, steps)
            x = 0.5 + 0.35 * math.cos(phase)
            y = 0.5 + 0.35 * math.sin(phase)
            g = 0.5 + 0.45 * math.sin(phase)
            _emit(sock, args.port, osc_message('/xy1', x, y), f'/xy1 [{x:.3f}, {y:.3f}]', args.dry_run)
            _emit(sock, args.port, osc_message('/world/gravity', g), f'/world/gravity [{g:.3f}]', args.dry_run)
            if not args.dry_run:
                time.sleep(dt)
        _emit(sock, args.port, osc_message('/gate/a', 0), '/gate/a [0]', args.dry_run)
    finally:
        if sock is not None:
            sock.close()
    return 0


if __name__ == '__main__':
    sys.exit(main())
