"""Build the two avatar art sets from the four anime illustrations.

  动画风 (anime)  -> public/avatars/anime/<id>.png + <id>-blink.png   (400x500)
  像素风 (pixel)  -> public/avatars/pixel/<id>.png + <id>-blink.png   (64x80, 24 colours)

Source art is GPT Image 2.6 flare output in out/20261212-avatar-art — hand-drawn
anime illustrations, not photographs. Eye positions are hand-measured then
snapped to the darkest blob (the iris), because YuNet does not fire on anime faces.

Run:  py -3 scripts/avatar-art/make-avatar-art.py [--debug]
"""
from pathlib import Path
import json
import sys

import cv2
import numpy as np

SRC = Path("out/20261212-avatar-art")
OUT = Path("public/avatars")
DEBUG = "--debug" in sys.argv

# id, source file, measured iris centres (source pixels, x, y)
SOURCES = [
    ("daily", "gpt-image-2-6-flare_20261212-115720_1.png", (505, 510), (787, 498)),
    ("peace", "gpt-image-2-6-flare_20261212-115938_1.png", (513, 502), (765, 470)),
    ("night", "gpt-image-2-6-flare_20261212-120214_1.png", (530, 465), (790, 490)),
    ("plush", "gpt-image-2-6-flare_20261212-120304_1.png", (505, 515), (762, 478)),
]

ANIME_W, ANIME_H = 400, 500
PIXEL_W, PIXEL_H = 64, 80
PIXEL_COLORS = 24

# Eye geometry relative to the iris centre, in source pixels.
IRIS_RX, IRIS_RY = 70, 52
LID_RX, LID_RY = 60, 36
LID_DY = -14
LID_THICK = 7


def read_bgr(path: Path):
    return cv2.imdecode(np.frombuffer(path.read_bytes(), np.uint8), cv2.IMREAD_COLOR)


def snap_to_iris(gray, x, y, window=42):
    """Move the hand-measured point onto the darkest blob nearby (the iris)."""
    h, w = gray.shape[:2]
    x0, y0 = max(0, x - window), max(0, y - window)
    x1, y1 = min(w, x + window), min(h, y + window)
    patch = gray[y0:y1, x0:x1]
    mask = (patch < 110).astype(np.uint8)
    n, _labels, stats, cents = cv2.connectedComponentsWithStats(mask, 8)
    best, best_area = None, 0
    for i in range(1, n):
        if stats[i][4] > best_area:
            best_area, best = stats[i][4], cents[i]
    if best is None:
        return x, y
    return int(x0 + best[0]), int(y0 + best[1])


def bust_crop(img, cx):
    """4:5 bust crop, full height, horizontally centred on the face."""
    h, w = img.shape[:2]
    cw = int(round(h * ANIME_W / ANIME_H))
    cw = min(cw, w)
    x0 = int(np.clip(cx - cw / 2, 0, w - cw))
    return img[0:h, x0:x0 + cw], x0


def close_eyes(img, eyes, scale, skin_at):
    """Paint closed eyes over the given iris centres (already in image coords)."""
    out = img.copy()
    for (ex, ey) in eyes:
        rx, ry = int(IRIS_RX * scale), int(IRIS_RY * scale)
        patch = out[max(0, ey + ry + 6):ey + ry + 6 + max(2, int(26 * scale)),
                    max(0, ex - rx // 2):ex + rx // 2]
        skin = tuple(int(v) for v in np.median(patch.reshape(-1, 3), axis=0)) if patch.size else (225, 205, 190)
        cv2.ellipse(out, (ex, ey), (rx, ry), 0, 0, 360, skin, -1, cv2.LINE_AA)
        cv2.ellipse(
            out,
            (ex, ey + int(LID_DY * scale)),
            (int(LID_RX * scale), int(LID_RY * scale)),
            0, 15, 165,
            (40, 34, 34),
            max(1, int(round(LID_THICK * scale))),
            cv2.LINE_AA,
        )
    return out


def quantize(img, k):
    """k-means in Lab, then map back to BGR."""
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB).reshape(-1, 3).astype(np.float32)
    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 40, 0.5)
    _compactness, labels, centers = cv2.kmeans(
        lab, k, None, criteria, 4, cv2.KMEANS_PP_CENTERS
    )
    centers = centers.astype(np.uint8)
    flat = centers[labels.flatten()].reshape(img.shape)
    return cv2.cvtColor(flat, cv2.COLOR_LAB2BGR), cv2.cvtColor(centers.reshape(1, k, 3), cv2.COLOR_LAB2BGR)[0]


def to_hex(bgr):
    b, g, r = (int(v) for v in bgr)
    return f"#{r:02x}{g:02x}{b:02x}"


def main():
    (OUT / "anime").mkdir(parents=True, exist_ok=True)
    (OUT / "pixel").mkdir(parents=True, exist_ok=True)
    manifest = {"anime": {}, "pixel": {}}

    for sid, fname, eye_a, eye_b in SOURCES:
        img = read_bgr(SRC / fname)
        if img is None:
            raise SystemExit(f"unreadable: {fname}")
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        eyes = [snap_to_iris(gray, *eye_a), snap_to_iris(gray, *eye_b)]
        mid_x = (eyes[0][0] + eyes[1][0]) // 2

        crop, x0 = bust_crop(img, mid_x)
        crop_eyes = [(ex - x0, ey) for ex, ey in eyes]

        # --- 动画风 ---------------------------------------------------------
        anime = cv2.resize(crop, (ANIME_W, ANIME_H), interpolation=cv2.INTER_LANCZOS4)
        s = ANIME_W / crop.shape[1]
        anime_eyes = [(int(ex * s), int(ey * s)) for ex, ey in crop_eyes]
        anime_blink = close_eyes(anime, anime_eyes, s, None)
        cv2.imwrite(str(OUT / "anime" / f"{sid}.png"), anime)
        cv2.imwrite(str(OUT / "anime" / f"{sid}-blink.png"), anime_blink)

        # --- 像素风 ---------------------------------------------------------
        small = cv2.resize(crop, (PIXEL_W, PIXEL_H), interpolation=cv2.INTER_AREA)
        pixel, palette = quantize(small, PIXEL_COLORS)
        ps = PIXEL_W / crop.shape[1]
        pixel_eyes = [(int(round(ex * ps)), int(round(ey * ps))) for ex, ey in crop_eyes]
        pixel_blink = close_eyes(pixel, pixel_eyes, ps, None)
        cv2.imwrite(str(OUT / "pixel" / f"{sid}.png"), pixel)
        cv2.imwrite(str(OUT / "pixel" / f"{sid}-blink.png"), pixel_blink)

        manifest["anime"][sid] = {"src": f"/avatars/anime/{sid}.png",
                                  "blinkSrc": f"/avatars/anime/{sid}-blink.png",
                                  "width": ANIME_W, "height": ANIME_H}
        manifest["pixel"][sid] = {"src": f"/avatars/pixel/{sid}.png",
                                  "blinkSrc": f"/avatars/pixel/{sid}-blink.png",
                                  "width": PIXEL_W, "height": PIXEL_H,
                                  "palette": [to_hex(c) for c in palette]}

        if DEBUG:
            dbg = crop.copy()
            for (ex, ey) in crop_eyes:
                cv2.circle(dbg, (ex, ey), 12, (0, 0, 255), 3)
                cv2.ellipse(dbg, (ex, ey), (IRIS_RX, IRIS_RY), 0, 0, 360, (0, 255, 0), 2)
            Path(".cache/avatar-debug").mkdir(exist_ok=True)
            cv2.imwrite(f".cache/avatar-debug/{sid}.png", dbg)

        print(f"{sid:6s} eyes={eyes} crop_x0={x0} crop={crop.shape[1]}x{crop.shape[0]}")

    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print("MANIFEST_WRITTEN")


if __name__ == "__main__":
    main()
