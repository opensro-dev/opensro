"""
===========================================================================

compare-system-window.py - the port's System window against the retail capture

ui.test.mjs screenshots the port's System window and launches this through
pythonRun.mjs (which puts scripts/ on PYTHONPATH). Every pixel of the window
chrome must match the retail capture exactly, except the corner pixels the
source frame textures leave transparent: there the retail capture shows the
game world behind the window, which the port's test scene does not draw.

Exit 0 on an exact match, 1 otherwise; the measurement prints as JSON.

===========================================================================
"""
from __future__ import annotations

import hashlib
import json
import sys
from io import BytesIO
from pathlib import Path

from PIL import Image

from core import game_tree

CLIENT_ROOT = Path(__file__).resolve().parents[2]
RETAIL_CAPTURE = CLIENT_ROOT / "tests/fixtures/native/native-system-retail.png"

# The window's place in each image: (left, top, right, bottom).
RETAIL_WINDOW = (19, 3, 233, 215)
PORT_WINDOW = (693, 344, 907, 556)
WINDOW_WIDTH = 214
WINDOW_HEIGHT = 212

# The corner textures and their x offset inside the window.
FRAME_FOLDER = "Media/interface/frame"
CORNERS = (("left_up", 0), ("right_up", 174))
DDJ_HEADER_BYTES = 20

# Transparent corner pixels in the retail frame textures: a different count
# means the textures changed, and the comparison no longer means the same.
EXPECTED_TRANSPARENT = 69


"""
================
corner_mask

255 where the window chrome is opaque, 0 where the source corner texture
is transparent.
================
"""
def corner_mask() -> Image.Image:
	mask = Image.new("L", (WINDOW_WIDTH, WINDOW_HEIGHT), 255)
	with game_tree.build_game_tree() as tree:
		corners = [(tree.read(f"{FRAME_FOLDER}/mframe_wnd_{name}.ddj"), x) for name, x in CORNERS]
	for data, x in corners:
		texture = Image.open(BytesIO(data[DDJ_HEADER_BYTES:])).convert("RGBA")
		mask.paste(texture.getchannel("A"), (x, 0))
	return mask


"""
================
compare

Counts the opaque pixels that differ and the largest channel error.
================
"""
def compare(retail: Image.Image, port: Image.Image, mask: Image.Image) -> dict:
	compared = different = maximum = excluded = 0
	for y in range(WINDOW_HEIGHT):
		for x in range(WINDOW_WIDTH):
			if mask.getpixel((x, y)) == 0:
				excluded += 1
				continue
			compared += 1
			p = retail.getpixel((x, y))
			q = port.getpixel((x, y))
			error = max(abs(p[i] - q[i]) for i in range(3))
			different += error != 0
			maximum = max(maximum, error)
	return {
		"compared": compared,
		"excludedSourceTransparent": excluded,
		"differingPixels": different,
		"maxChannelError": maximum,
		"referenceSha256": hashlib.sha256(RETAIL_CAPTURE.read_bytes()).hexdigest(),
	}


"""
================
main
================
"""
def main(argv: list[str]) -> int:
	if len(argv) != 2:
		print("usage: compare-system-window.py <port-screenshot.png>", file=sys.stderr)
		return 2
	retail = Image.open(RETAIL_CAPTURE).convert("RGB").crop(RETAIL_WINDOW)
	port = Image.open(argv[1]).convert("RGB").crop(PORT_WINDOW)
	result = compare(retail, port, corner_mask())
	print(json.dumps(result))
	if result["excludedSourceTransparent"] != EXPECTED_TRANSPARENT or result["differingPixels"]:
		return 1
	return 0


if __name__ == "__main__":
	sys.exit(main(sys.argv))
