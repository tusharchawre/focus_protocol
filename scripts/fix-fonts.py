"""Rebuilds the bundled fonts in assets/fonts without overlapping contours.

Google Fonts' static TTFs keep overlapping outlines and set the OVERLAP_SIMPLE flag. Some
Android renderers mishandle that at small sizes and fill the insides of d, e, 4 and friends.
Merging the overlaps and clearing the flag renders the same everywhere.

    python3.12 -m venv .venv && .venv/bin/pip install fonttools skia-pathops
    .venv/bin/python scripts/fix-fonts.py path/to/*.ttf
"""

import sys
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.ttLib.removeOverlaps import removeOverlaps

OUT = Path(__file__).resolve().parent.parent / "assets" / "fonts"

for src in map(Path, sys.argv[1:]):
    font = TTFont(src)
    removeOverlaps(font)
    for glyph in font["glyf"].glyphs.values():
        if getattr(glyph, "flags", None) is not None and len(glyph.flags):
            glyph.flags[0] &= ~0x40  # OVERLAP_SIMPLE
        if glyph.isComposite():
            for component in glyph.components:
                component.flags &= ~0x400  # OVERLAP_COMPOUND
    font.save(OUT / src.name)
    print(f"{src.name} -> assets/fonts")
