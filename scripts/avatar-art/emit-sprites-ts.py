"""Emit src/features/avatar/sprites.ts from public/avatars/manifest.json.

The palette arrays are long and must match the generated PNGs exactly, so they are
read from the manifest rather than transcribed by hand.
"""
import json
from pathlib import Path

MANIFEST = json.loads(Path("public/avatars/manifest.json").read_text(encoding="utf-8"))

LOOKS = [
    ("daily", "日常", "黑长直 · 空气刘海 · 细圆框眼镜"),
    ("peace", "比耶", "白色泡泡袖 · 剪刀手"),
    ("night", "夜游", "棒球帽 · 黑色帽衫"),
    ("plush", "毛绒", "圆框墨镜 · 毛绒外套"),
]


def quote(text: str) -> str:
    return "'" + text.replace("\\", "\\\\").replace("'", "\\'") + "'"


def palette_block(colors, indent):
    rows = []
    for i in range(0, len(colors), 6):
        rows.append(" " * indent + " ".join(f"{quote(c)}," for c in colors[i:i + 6]))
    return "\n".join(rows)


lines = []
lines.append("import { useEffect, useState } from 'react';")
lines.append("")
lines.append("/**")
lines.append(" * 小兰的两套形象表：像素风（64×80，24 色）与动画风（400×500 手绘插画）。")
lines.append(" *")
lines.append(" * 两套共用同一组造型（日常 / 比耶 / 夜游 / 毛绒），只是画法不同。")
lines.append(" * 源头是 `out/20261212-avatar-art/` 里的四张手绘动漫插画，")
lines.append(" * 经 `scripts/avatar-art/make-avatar-art.py` 加工：")
lines.append(" *   - 动画风：以两眼中点为中心裁 4:5 头肩，缩到 400×500；")
lines.append(" *   - 像素风：同一张裁切缩到 64×80，Lab 空间 k-means 量化到 24 色；")
lines.append(" *   - 眨眼帧：按虹膜位置盖一块肤色，再画一条向下弯的深色弧当闭眼线。")
lines.append(" *")
lines.append(" * 画面全部是手绘角色，不含真人照片。")
lines.append(" * `public/avatars/manifest.json` 是唯一事实来源：换图后重跑脚本、")
lines.append(" * 再跑 `scripts/avatar-art/emit-sprites-ts.py` 把结果同步到这里，不要手改 palette。")
lines.append(" */")
lines.append("export interface AvatarSprite {")
lines.append("  /** 两套里各自唯一，用作 React key 和下载文件名。 */")
lines.append("  id: string;")
lines.append("  /** 造型名（日常 / 比耶 / 夜游 / 毛绒）。 */")
lines.append("  label: string;")
lines.append("  name: string;")
lines.append("  subtitle: string;")
lines.append("  src: string;")
lines.append("  blinkSrc: string;")
lines.append("  width: number;")
lines.append("  height: number;")
lines.append("}")
lines.append("")
lines.append("export interface PixelSprite extends AvatarSprite {")
lines.append("  palette: string[];")
lines.append("}")
lines.append("")
lines.append("export const PIXEL_SPRITES: PixelSprite[] = [")
for look, label, subtitle in LOOKS:
    entry = MANIFEST["pixel"][look]
    lines.append("  {")
    lines.append(f"    id: {quote('pixel-' + look)},")
    lines.append(f"    label: {quote(label)},")
    lines.append(f"    name: {quote('像素小兰·' + label)},")
    lines.append(f"    subtitle: {quote(subtitle)},")
    lines.append(f"    src: {quote(entry['src'])},")
    lines.append(f"    blinkSrc: {quote(entry['blinkSrc'])},")
    lines.append(f"    width: {entry['width']},")
    lines.append(f"    height: {entry['height']},")
    lines.append("    palette: [")
    lines.append(palette_block(entry["palette"], 6))
    lines.append("    ],")
    lines.append("  },")
lines.append("];")
lines.append("")
lines.append("export const ANIME_SPRITES: AvatarSprite[] = [")
for look, label, subtitle in LOOKS:
    entry = MANIFEST["anime"][look]
    lines.append("  {")
    lines.append(f"    id: {quote('anime-' + look)},")
    lines.append(f"    label: {quote(label)},")
    lines.append(f"    name: {quote('动画小兰·' + label)},")
    lines.append(f"    subtitle: {quote(subtitle)},")
    lines.append(f"    src: {quote(entry['src'])},")
    lines.append(f"    blinkSrc: {quote(entry['blinkSrc'])},")
    lines.append(f"    width: {entry['width']},")
    lines.append(f"    height: {entry['height']},")
    lines.append("  },")
lines.append("];")
lines.append("")
lines.append("/** 64×80 的网格按整数倍放大，保证每个像素都是整齐的方块，不出现半像素。 */")
lines.append("export const SPRITE_SCALE = 4;")
lines.append("")
lines.append("/**")
lines.append(" * 眨眼：换到闭眼帧 150ms 再换回来，间隔随机，看起来不像定时器。")
lines.append(" * 尊重系统的「减少动态效果」，那里直接返回静态图。")
lines.append(" */")
lines.append("export function useBlink(enabled: boolean, resetKey: unknown): boolean {")
lines.append("  const [blinking, setBlinking] = useState(false);")
lines.append("")
lines.append("  useEffect(() => {")
lines.append("    if (!enabled) return;")
lines.append("    if (typeof window === 'undefined') return;")
lines.append("    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;")
lines.append("    let openTimer = 0;")
lines.append("    let closeTimer = 0;")
lines.append("    const loop = () => {")
lines.append("      openTimer = window.setTimeout(() => {")
lines.append("        setBlinking(true);")
lines.append("        closeTimer = window.setTimeout(() => {")
lines.append("          setBlinking(false);")
lines.append("          loop();")
lines.append("        }, 150);")
lines.append("      }, 2400 + Math.random() * 2400);")
lines.append("    };")
lines.append("    loop();")
lines.append("    return () => {")
lines.append("      window.clearTimeout(openTimer);")
lines.append("      window.clearTimeout(closeTimer);")
lines.append("      setBlinking(false);")
lines.append("    };")
lines.append("  }, [enabled, resetKey]);")
lines.append("")
lines.append("  return blinking;")
lines.append("}")
lines.append("")

out = Path("src/features/avatar/sprites.ts")
out.write_text("\n".join(lines), encoding="utf-8", newline="\n")
print(f"EMITTED {out} lines={len(lines)}")
