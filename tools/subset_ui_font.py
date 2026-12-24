"""Build the local variable UI font. Usage: python tools/subset_ui_font.py path/to/NotoSansSC[wght].ttf"""
from pathlib import Path
import re
import sys
from fontTools import subset
from fontTools.ttLib import TTFont

base = Path(__file__).resolve().parents[1]
files = [base / "index.html", *(base / "js").glob("*.js"), *(base / "css").glob("*.css")]
text = "".join(p.read_text(encoding="utf8") for p in files)
chars = "".join(re.findall(r"[\u4e00-\u9fff\u3000-\u303f\uff01-\uff60]", text)) + "¥·—…℃°“”‘’"
options = subset.Options()
options.name_IDs += [13, 14]
font = TTFont(sys.argv[1])
assert "Noto Sans SC" in font["name"].getDebugName(1) and "fvar" in font
sub = subset.Subsetter(options=options)
sub.populate(unicodes=set(range(32, 127)) | set(map(ord, chars)))
sub.subset(font)
font.flavor = "woff2"
font.save(base / "css" / "campus-sc.woff2")
