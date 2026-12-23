"""A crew figure's photo texture cleaned up, so it looks right from every side.

    python3 tools/asset-gen/crew_texture.py texture.png clean.png [--size 2048] [--lift 0.18] [--lift-head 0.55]

Needs numpy and Pillow (ComfyUI's Python has both) and the Mac's `swift`. For a front-and-back photo texture (as
Muse makes), it:

1. halves it to --size pixels wide (2048 if not given; 0 keeps it as it is),
2. finds the person with Apple Vision (crew_person_mask.swift), pulls that outline in by 10 pixels to drop the white
   fringe left from the photo's background, and drops the flat background colour,
3. refills everything outside the person from the person's own edge colours, ring by ring: a surface facing up or
   sideways (the top of the cap, the shoulders) picks these up, and without this it showed grey and white patches,
4. lifts the sun's hard shadows: --lift-head on the top 13% of the picture (the cap's brim shadow on the face),
   --lift below. Dark pixels gain the most; colours are kept.

Then: crew_rig.py --texture clean.png. Pictures stay outside the repo.
"""
import argparse
import os
import subprocess
import sys
import tempfile
from collections import Counter

import numpy as np
from PIL import Image, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.realpath(os.path.join(HERE, '..', '..'))


def person_mask(img_path, work):
    out = os.path.join(work, 'mask.png')
    r = subprocess.run(['swift', os.path.join(HERE, 'crew_person_mask.swift'), img_path, out],
                       capture_output=True, text=True)
    if r.returncode or not os.path.exists(out):
        sys.exit(f'crew_texture.py: Apple Vision found no person:\n{r.stdout}{r.stderr}')
    print(' ', r.stdout.strip())
    return out


def refill(img, good, rings=64):
    """Each empty pixel next to filled ones takes their average; the rest gets the person's mean colour."""
    col, ok = img.copy(), good.copy()
    for _ in range(rings):
        acc = np.zeros_like(col)
        n = np.zeros(ok.shape, np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)):
            okn = np.roll(np.roll(ok, dy, 0), dx, 1)
            acc += np.roll(np.roll(col, dy, 0), dx, 1) * okn[..., None]
            n += okn
        new = (~ok) & (n > 0)
        col[new] = acc[new] / n[new][:, None]
        ok |= new
    col[~ok] = col[ok].mean(axis=0)
    return col


def lift_shadows(img, lift, lift_head):
    """img 0..1. Strong on the head (top 13%), fading out by 20% of the height, gentle below."""
    h = img.shape[0]
    lum = np.maximum(img @ np.array([0.2126, 0.7152, 0.0722], np.float32), 1e-4)
    y = np.linspace(0, 1, h)[:, None]
    amount = lift + (lift_head - lift) * np.clip((0.20 - y) / 0.07, 0, 1)
    lifted = lum + amount * lum * (1 - lum) ** 2 * 2.2
    return np.clip(img * (lifted / lum)[..., None], 0, 1)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('texture')
    ap.add_argument('out')
    ap.add_argument('--size', type=int, default=2048, help='width in pixels (0 keeps it)')
    ap.add_argument('--lift', type=float, default=0.18, help='shadow lift below the head (0 to 1)')
    ap.add_argument('--lift-head', type=float, default=0.55, help='shadow lift on the head (0 to 1)')
    a = ap.parse_args()
    src, dst = (os.path.realpath(os.path.expanduser(p)) for p in (a.texture, a.out))
    if os.path.commonpath([dst, REPO]) == REPO:
        sys.exit(f'crew_texture.py: the output must not go inside the repo ({dst})')

    im = Image.open(src).convert('RGB')
    if a.size and im.width != a.size:
        im = im.resize((a.size, round(im.height * a.size / im.width)), Image.LANCZOS)
    with tempfile.TemporaryDirectory() as work:
        resized = os.path.join(work, 'texture.png')
        im.save(resized)
        mask = Image.open(person_mask(resized, work)).convert('L').resize(im.size)
    img = np.array(im).astype(np.float32)
    bg = np.array(Counter(map(tuple, img[::8, ::8].reshape(-1, 3).astype(int))).most_common(1)[0][0], np.float32)
    good = np.array(mask.filter(ImageFilter.MinFilter(21))) > 127                # pulled in 10 px: no white fringe
    good &= ~(np.abs(img - bg).max(axis=-1) < 14)
    print(f'  background {bg.astype(int).tolist()}, person {good.mean():.0%} of the picture')
    out = lift_shadows(refill(img, good) / 255, a.lift, a.lift_head)
    Image.fromarray((out * 255).round().astype(np.uint8)).save(dst)
    print(f'{dst}: {im.width} x {im.height}')


main()
