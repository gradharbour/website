"""The fonts of the CV page (dist/staff-cv-font-*.txt), made from free fonts. Run it again only when a font or its letters change.

    python scripts/cv-fonts.py <folder with fonts> [<another one>]     the fonts of a TeX installation (.../MiKTeX/fonts) and those of LibreOffice

Word has these fonts. The browser that prints our PDF files does not (it writes Georgia in the letters of Times, for example), and no licence lets us give
them away. Each has a free twin whose letters are as wide (Carlito, Caladea, Liberation, Gelasio) or nearly so (EB Garamond, TeX Gyre Pagella, DejaVu Sans,
Fira Sans). The page in the window "Layout" and the PDF both use the twin, so what a person sees is what is printed, on every computer. In a Word file the
font keeps its own name.

Carlito, EB Garamond, Liberation, Gelasio and Fira Sans: SIL Open Font License 1.1. Caladea: Apache License 2.0. TeX Gyre Pagella: GUST Font License.
DejaVu Sans: Bitstream Vera licence. All of them allow a smaller copy in a document and on a website. A changed copy must have another name (OFL, "Reserved
Font Name"; GUST; Bitstream Vera), so ours are called "CV Sans" and so on. The copyright and the licence stay in the name table of each file. Needs
fonttools and brotli."""
import base64
import io
import sys
from pathlib import Path

from fontTools import subset
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont, newTable

OUT = Path(__file__).resolve().parent.parent / "dist"
# The last two numbers: how far the letters of Word's font reach above and below the line, as in CV_FONTS (dist/staff-cv-draw.js). The twin gets the same,
# bold as regular, so that a line is as high as in Word and a bold word does not push the next line down.
FONTS = {
    "sans": ("CV Sans", "Carlito, SIL Open Font License 1.1", "Carlito-Regular.ttf", "Carlito-Bold.ttf", .952, .269),
    "serif": ("CV Serif", "Caladea, Apache License 2.0", "Caladea-Regular.ttf", "Caladea-Bold.ttf", .95, .222),
    "garamond": ("CV Old Style", "EB Garamond, SIL Open Font License 1.1", "EBGaramond-Regular.otf", "EBGaramond-Bold.otf", .862, .263),
    "classic": ("CV Book", "TeX Gyre Pagella, GUST Font License", "texgyrepagella-regular.otf", "texgyrepagella-bold.otf", 1.05, .299),
    "plain": ("CV Plain", "Liberation Sans, SIL Open Font License 1.1", "LiberationSans-Regular.ttf", "LiberationSans-Bold.ttf", .937, .212),
    "roman": ("CV Roman", "Liberation Serif, SIL Open Font License 1.1", "LiberationSerif-Regular.ttf", "LiberationSerif-Bold.ttf", .933, .216),
    "text": ("CV Text", "Gelasio, SIL Open Font License 1.1", "Gelasio-Regular.otf", "Gelasio-Bold.otf", .917, .219),
    "wide": ("CV Wide", "DejaVu Sans, Bitstream Vera licence", "DejaVuSans.ttf", "DejaVuSans-Bold.ttf", 1.005, .21),
    "human": ("CV Human", "Fira Sans, SIL Open Font License 1.1", "FiraSans-Regular.otf", "FiraSans-Bold.otf", .939, .222),
}
# Every European language, Turkish and Vietnamese, Greek and Cyrillic, and the signs that a CV has.
LETTERS = [*range(0x20, 0x7F), *range(0xA0, 0x250), 0x259, *range(0x2C6, 0x2DE), *range(0x300, 0x32A), *range(0x370, 0x400), *range(0x400, 0x530),
           *range(0x1E00, 0x1F00), *range(0x2000, 0x2070), *range(0x20A0, 0x20C1), 0x2116, 0x2122, *range(0x2190, 0x2194), 0x2212, 0x2248, 0x2260, 0x2264, 0x2265,
           0x25AA, 0x25CB, 0x25CF, 0x25E6]
KEPT_NAMES = {0, 13, 14}  # copyright, licence, address of the licence


def outlines(font):
    """The letters of an OpenType font (CFF) as those of a TrueType font. Chrome puts CFF letters of a web font into a PDF as pictures without a name (Type 3),
    and some programs that read CVs cannot make words of them."""
    order, shapes, letters = font.getGlyphOrder(), font.getGlyphSet(), {}
    for name in order:
        pen = TTGlyphPen(shapes)
        shapes[name].draw(Cu2QuPen(pen, font["head"].unitsPerEm / 2000, reverse_direction=True))
        letters[name] = pen.glyph()
    font["loca"], font["glyf"] = newTable("loca"), newTable("glyf")
    font["glyf"].glyphOrder, font["glyf"].glyphs = order, letters
    for table in ("CFF ", "VORG"):
        if table in font:
            del font[table]
    font["glyf"].compile(font)
    top = font["maxp"]
    top.tableVersion = 0x00010000
    top.maxZones, top.maxTwilightPoints, top.maxStorage, top.maxFunctionDefs, top.maxInstructionDefs, top.maxStackElements, top.maxSizeOfInstructions = 1, 0, 0, 0, 0, 0, 0
    top.maxComponentElements = max((len(letter.components) if hasattr(letter, "components") else 0) for letter in letters.values())
    top.compile(font)
    post = font["post"]
    post.formatType, post.extraNames, post.mapping, post.glyphOrder = 2.0, [], {}, order
    font.sfntVersion = "\000\001\000\000"


def small(path, family, bold, up, down):
    font = TTFont(path)
    options = subset.Options(layout_features=["kern", "mark", "mkmk", "ccmp", "locl"], name_IDs=["*"], name_languages=["*"], hinting=False, notdef_outline=True)
    cut = subset.Subsetter(options)
    cut.populate(unicodes=LETTERS)
    cut.subset(font)
    style, plain = "Bold" if bold else "Regular", family.replace(" ", "")
    names = font["name"]
    names.names = [record for record in names.names if record.nameID in KEPT_NAMES]
    for number, text in ((1, family), (2, style), (3, plain + "-" + style), (4, family + (" Bold" if bold else "")), (6, plain + "-" + style)):
        names.setName(text, number, 3, 1, 0x409)
    if "CFF " in font:
        outlines(font)
    size, line, os2 = font["head"].unitsPerEm, font["hhea"], font["OS/2"]
    line.ascent, line.descent, line.lineGap = round(up * size), -round(down * size), 0
    os2.sTypoAscender, os2.sTypoDescender, os2.sTypoLineGap, os2.usWinAscent, os2.usWinDescent = line.ascent, line.descent, 0, line.ascent, -line.descent
    font.flavor = "woff2"
    out = io.BytesIO()
    font.save(out)
    return out.getvalue(), font


def main(*folders):
    for name, (family, source, regular, bold, up, down) in FONTS.items():
        parts = []
        for file, heavy in ((regular, False), (bold, True)):
            path = next(found for folder in folders for found in Path(folder).rglob(file))
            data, font = small(path, family, heavy, up, down)
            print(name, file, len(data), "bytes", len(font.getGlyphOrder()), "signs")
            parts.append(base64.b64encode(data).decode())
        (OUT / f"staff-cv-font-{name}.txt").write_text(f"{family}: a smaller copy of {source}. Made by scripts/cv-fonts.py. The next two lines are its regular and its bold letters.\n" + "\n".join(parts) + "\n", encoding="ascii", newline="\n")


if __name__ == "__main__":
    main(*sys.argv[1:])
