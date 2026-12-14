import zlib, struct, os, sys

BG   = (79, 70, 229, 255)      # indigo
FG   = (255, 255, 255, 255)

BOLT = [(0.575,0.055),(0.265,0.545),(0.455,0.545),(0.375,0.945),(0.735,0.435),(0.525,0.435)]

def inpoly(x, y, poly):
    inside = False
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        if (y1 > y) != (y2 > y):
            xint = x1 + (y - y1) * (x2 - x1) / (y2 - y1)
            if x < xint:
                inside = not inside
    return inside

def rounded(x, y, w, h, r):
    """Point-in-rounded-rect for a rect at origin with side w,h and radius r."""
    cx = min(max(x, r), w - r)
    cy = min(max(y, r), h - r)
    dx, dy = x - cx, y - cy
    return dx * dx + dy * dy <= r * r or (r <= x <= w - r) or (r <= y <= h - r)

def render(size, pad, corner=0.22):
    """Returns RGBA bytes rows. pad = fraction of inset for the glyph (maskable safe zone).
    corner = 0 gives a full square, which is what iOS wants: it rounds the icon itself."""
    rad = size * corner
    rows = []
    span = size * (1 - 2 * pad)
    for py in range(size):
        row = bytearray()
        for px in range(size):
            x, y = px + 0.5, py + 0.5
            if not rounded(x, y, size, size, rad):
                row += bytes((0, 0, 0, 0))
                continue
            gx = (x - size * pad) / span
            gy = (y - size * pad) / span
            px_col = FG if (0 <= gx <= 1 and 0 <= gy <= 1 and inpoly(gx, gy, BOLT)) else BG
            row += bytes(px_col)
        rows.append(bytes(row))
    return rows

def write_png(path, size, pad=0.22, opaque=False):
    rows = render(size, pad)
    raw = b''.join(b'\x00' + r for r in rows)
    def chunk(tag, data):
        c = struct.pack('>I', len(data)) + tag + data
        return c + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    ihdr = struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0)
    png = (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr)
           + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))
    open(path, 'wb').write(png)
    print(f'{path}  {size}x{size}  {len(png)} bytes')

def write_rgb(path, size, rows):
    """An opaque PNG. App Store Connect rejects an app icon with an alpha channel."""
    raw = b''.join(b'\x00' + r for r in rows)
    def chunk(tag, data):
        c = struct.pack('>I', len(data)) + tag + data
        return c + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    ihdr = struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0)
    png = (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr)
           + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))
    open(path, 'wb').write(png)
    print(f'{path}  {size}x{size}  {len(png)} bytes')

def strip_alpha(rows):
    return [bytes(b for i, b in enumerate(r) if i % 4 != 3) for r in rows]

def write_ios(assets):
    """The iPhone app's icon and launch screen, into the Xcode asset catalog."""
    icon = f'{assets}/AppIcon.appiconset/AppIcon-512@2x.png'
    write_rgb(icon, 1024, strip_alpha(render(1024, 0.22, corner=0)))

    # Launch screen: the app's background with the icon in the middle. The
    # storyboard fills the screen with it, so the icon is sized to the side.
    side, tile = 2732, 440
    bg = bytes((0xF5, 0xF6, 0xF8))
    glyph = render(tile, 0.22)
    top = left = (side - tile) // 2
    rows = []
    for y in range(side):
        if top <= y < top + tile:
            src = glyph[y - top]
            mid = bytearray()
            for x in range(tile):
                r, g, b, a = src[4 * x: 4 * x + 4]
                mid += bytes((r, g, b)) if a else bg
            rows.append(bg * left + bytes(mid) + bg * (side - left - tile))
        else:
            rows.append(bg * side)
    for name in ('splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png'):
        write_rgb(f'{assets}/Splash.imageset/{name}', side, rows)

if sys.argv[1] == '--ios':
    write_ios(sys.argv[2] if len(sys.argv) > 2 else 'ios/App/App/Assets.xcassets')
    sys.exit(0)

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
write_png(f'{out}/icon-192.png', 192, 0.24)
write_png(f'{out}/icon-512.png', 512, 0.24)
write_png(f'{out}/icon-maskable-512.png', 512, 0.30)
write_png(f'{out}/apple-touch-icon.png', 180, 0.22)
