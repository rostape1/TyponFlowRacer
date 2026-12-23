"""A crew photo on white made ready for ComfyUI: the white background turned transparent.

    python3 tools/asset-gen/crew_cutout.py photo.webp ~/ComfyUI/input/<name>.png

Needs numpy and Pillow (ComfyUI's own Python has both: ~/ComfyUI/venv/bin/python). Near-white pixels become
transparent, with a soft 20-step edge; a 3-pixel close fills pinholes. For a photo that isn't on plain white,
use the Mac's Preview instead (Tools > Remove Background). The photo and the result stay outside the repo.
"""
import os
import sys

import numpy as np
from PIL import Image, ImageFilter

REPO = os.path.realpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    src, dst = (os.path.realpath(os.path.expanduser(p)) for p in sys.argv[1:3])
    if os.path.commonpath([dst, REPO]) == REPO:
        sys.exit(f'crew_cutout.py: the output must not go inside the repo ({dst})')
    rgb = np.array(Image.open(src).convert('RGB')).astype(np.int32)       # int32: 250 * 255 overflows int16
    whiteness = rgb.min(axis=-1)                                           # 255 = pure white
    alpha = np.clip((250 - whiteness) * 255 // 20, 0, 255).astype(np.uint8)   # 230 or darker solid, 250+ clear
    a = Image.fromarray(alpha).filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.MinFilter(3))
    out = Image.fromarray(rgb.astype(np.uint8)).convert('RGBA')
    out.putalpha(a)
    out.save(dst)
    al = np.array(a)
    ys, xs = np.nonzero(al > 128)
    if not len(xs):
        sys.exit('crew_cutout.py: nothing but background found; is the photo on white?')
    h, w = al.shape
    print(f'{dst}: {w} x {h}, {np.mean(al == 0):.0%} transparent, person x {xs.min()}-{xs.max()} y {ys.min()}-{ys.max()}')
    if xs.min() == 0 or xs.max() == w - 1 or ys.min() == 0 or ys.max() == h - 1:
        print('  note: the person touches the edge of the photo; hands or feet will come out cut off')


main()
