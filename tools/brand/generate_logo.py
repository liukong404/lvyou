"""生成 lvyou 品牌图标与应用图标资源（可重复生成）。

设计：暖象牙底 + 松绿旅行定位针，针内是奶油色「路线图」三节点折线，
终点为陶土红圆点——对应「旅行搜索 + 不断生长的攻略图数据库」。

用法： python tools/brand/generate_logo.py
"""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[2]
BRAND_DOCS = ROOT / "docs" / "brand"
BRAND_APP = ROOT / "apps" / "mobile" / "src" / "static" / "brand"
LAUNCHER = ROOT / ".tmp" / "logo" / "launcher"

IVORY_TOP = (253, 248, 239)
IVORY_BOTTOM = (242, 231, 212)
PINE_TOP = (44, 103, 88)
PINE_BOTTOM = (21, 58, 50)
CREAM = (251, 246, 236)
CORAL = (232, 106, 68)
INK = (30, 72, 62)

BASE = 1024
SUPER = 4

PIN_SEGMENTS = [
    ((512, 150), (660, 150), (778, 268), (778, 414)),
    ((778, 414), (778, 522), (712, 606), (640, 696)),
    ((640, 696), (592, 758), (548, 816), (512, 876)),
    ((512, 876), (476, 816), (432, 758), (384, 696)),
    ((384, 696), (312, 606), (246, 522), (246, 414)),
    ((246, 414), (246, 268), (364, 150), (512, 150)),
]

ROUTE = [(404, 498), (520, 388), (636, 310)]
ROUTE_START_RADIUS = 26
ROUTE_END_RADIUS = 52
ROUTE_END_INNER = 36


def vertical_gradient(width: int, height: int, top: tuple[int, int, int], bottom: tuple[int, int, int]) -> Image.Image:
    strip = Image.new("RGB", (1, height))
    pixels = strip.load()
    for y in range(height):
        t = y / max(1, height - 1)
        pixels[0, y] = tuple(round(top[i] + (bottom[i] - top[i]) * t) for i in range(3))
    return strip.resize((width, height))


def cubic(p0, p1, p2, p3, steps: int = 64):
    points = []
    for step in range(1, steps + 1):
        t = step / steps
        mt = 1 - t
        x = mt**3 * p0[0] + 3 * mt**2 * t * p1[0] + 3 * mt * t**2 * p2[0] + t**3 * p3[0]
        y = mt**3 * p0[1] + 3 * mt**2 * t * p1[1] + 3 * mt * t**2 * p2[1] + t**3 * p3[1]
        points.append((x, y))
    return points


def pin_outline() -> list[tuple[float, float]]:
    points: list[tuple[float, float]] = []
    for p0, p1, p2, p3 in PIN_SEGMENTS:
        points.extend(cubic(p0, p1, p2, p3))
    return points


def render_master() -> Image.Image:
    size = BASE * SUPER
    scale = SUPER
    base = vertical_gradient(size, size, IVORY_TOP, IVORY_BOTTOM).convert("RGBA")

    # 定位针柔和投影
    shadow_mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(shadow_mask).polygon([(x * scale, y * scale + 26 * scale) for x, y in pin_outline()], fill=255)
    shadow_mask = shadow_mask.filter(ImageFilter.GaussianBlur(22 * scale))
    shadow = Image.new("RGBA", (size, size), (30, 45, 38, 0))
    shadow.putalpha(shadow_mask.point(lambda v: int(v * 0.20)))
    base = Image.alpha_composite(base, shadow)

    # 针体
    pin_mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(pin_mask).polygon([(x * scale, y * scale) for x, y in pin_outline()], fill=255)
    pine = vertical_gradient(size, size, PINE_TOP, PINE_BOTTOM).convert("RGBA")
    base.paste(pine, (0, 0), pin_mask)

    # 路线折线 + 节点
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    draw.line([(x * scale, y * scale) for x, y in ROUTE], fill=CREAM + (255,), width=40 * scale, joint="curve")
    for x, y in ROUTE[:2]:
        r = ROUTE_START_RADIUS * scale
        draw.ellipse([x * scale - r, y * scale - r, x * scale + r, y * scale + r], fill=CREAM + (255,))
    ex, ey = ROUTE[2]
    r = ROUTE_END_RADIUS * scale
    draw.ellipse([ex * scale - r, ey * scale - r, ex * scale + r, ey * scale + r], fill=CREAM + (255,))
    r = ROUTE_END_INNER * scale
    draw.ellipse([ex * scale - r, ey * scale - r, ex * scale + r, ey * scale + r], fill=CORAL + (255,))
    return Image.alpha_composite(base, layer).convert("RGB")


def rounded(image: Image.Image, radius_ratio: float = 232 / 1024) -> Image.Image:
    out = image.convert("RGBA")
    mask = Image.new("L", out.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, out.size[0] - 1, out.size[1] - 1], radius=round(out.size[0] * radius_ratio), fill=255)
    out.putalpha(mask)
    return out


def save_square(master: Image.Image, size: int, path: Path, radius_ratio: float | None = None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    image = master.resize((size, size), Image.Resampling.LANCZOS)
    if radius_ratio is not None:
        image = rounded(image, radius_ratio)
    image.save(path, "PNG", optimize=True)


SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" role="img" aria-label="lvyou">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#FDF8EF"/>
      <stop offset="1" stop-color="#F2E7D4"/>
    </linearGradient>
    <linearGradient id="pin" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2C6758"/>
      <stop offset="1" stop-color="#153A32"/>
    </linearGradient>
  </defs>
  <rect width="1024" height="1024" fill="url(#bg)"/>
  <path d="M 512 150 C 660 150 778 268 778 414 C 778 522 712 606 640 696 C 592 758 548 816 512 876 C 476 816 432 758 384 696 C 312 606 246 522 246 414 C 246 268 364 150 512 150 Z" fill="url(#pin)"/>
  <polyline points="404,498 520,388 636,310" fill="none" stroke="#FBF6EC" stroke-width="40" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="404" cy="498" r="26" fill="#FBF6EC"/>
  <circle cx="520" cy="388" r="26" fill="#FBF6EC"/>
  <circle cx="636" cy="310" r="52" fill="#FBF6EC"/>
  <circle cx="636" cy="310" r="36" fill="#E86A44"/>
</svg>
"""


def load_font(size: int) -> ImageFont.FreeTypeFont:
    for candidate in (
        r"C:\Windows\Fonts\segoeuib.ttf",
        r"C:\Windows\Fonts\seguisb.ttf",
        r"C:\Windows\Fonts\arialbd.ttf",
    ):
        if Path(candidate).exists():
            return ImageFont.truetype(candidate, size=size)
    raise SystemExit("未找到可用粗体字体")


def render_wordmark(master: Image.Image) -> Image.Image:
    ss = 2
    width, height = 1100 * ss, 340 * ss
    canvas = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    icon = rounded(master.resize((272 * ss, 272 * ss), Image.Resampling.LANCZOS)).resize((272 * ss, 272 * ss), Image.Resampling.LANCZOS)
    canvas.alpha_composite(icon, (36 * ss, 34 * ss))
    draw = ImageDraw.Draw(canvas)
    font = load_font(186 * ss)
    text = "lvyou"
    bbox = draw.textbbox((0, 0), text, font=font)
    x = 350 * ss - bbox[0]
    y = height // 2 - (bbox[1] + bbox[3]) // 2
    draw.text((x, y), text, font=font, fill=INK + (255,))
    text_right = x + bbox[2]
    dot_r = 15 * ss
    dot_cx = text_right + 26 * ss
    dot_cy = height // 2 + (bbox[3] - bbox[1]) // 2 - 16 * ss
    draw.ellipse([dot_cx - dot_r, dot_cy - dot_r, dot_cx + dot_r, dot_cy + dot_r], fill=CORAL + (255,))
    return canvas.resize((1100, 340), Image.Resampling.LANCZOS)


def main() -> None:
    master = render_master()
    BRAND_DOCS.mkdir(parents=True, exist_ok=True)
    BRAND_APP.mkdir(parents=True, exist_ok=True)

    save_square(master, 1024, BRAND_DOCS / "logo-1024.png")
    save_square(master, 512, BRAND_DOCS / "logo-rounded-512.png", radius_ratio=232 / 1024)
    save_square(master, 512, BRAND_APP / "logo.png", radius_ratio=232 / 1024)
    save_square(master, 256, BRAND_APP / "logo-256.png", radius_ratio=232 / 1024)

    (BRAND_DOCS / "logo.svg").write_text(SVG, encoding="utf-8")
    (BRAND_APP / "logo.svg").write_text(SVG, encoding="utf-8")

    wordmark = render_wordmark(master)
    wordmark.save(BRAND_DOCS / "logo-wordmark.png", "PNG", optimize=True)
    wordmark.save(BRAND_APP / "logo-wordmark.png", "PNG", optimize=True)

    # apktool 解码出的基底 APK 图标（drawable-*/icon.png 原始尺寸）
    for density, size in {
        "ldpi": 48,
        "mdpi": 48,
        "hdpi": 72,
        "xhdpi": 96,
        "xxhdpi": 144,
        "xxxhdpi": 192,
    }.items():
        save_square(master, size, LAUNCHER / f"drawable-{density}" / "icon.png")

    print("generated brand assets:", BRAND_DOCS)
    print("generated app assets:", BRAND_APP)
    print("generated launcher icons:", LAUNCHER)


if __name__ == "__main__":
    main()
