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
from pathlib import Path

from PIL import Image

from core import game_tree, native_texture

CLIENT_ROOT = Path(__file__).resolve().parents[2]
RETAIL_CAPTURE = CLIENT_ROOT / "tests/fixtures/native/native-system-retail.png"

# The window's place in each image: (left, top, right, bottom).
RETAIL_WINDOW = (19, 3, 233, 215)
WINDOW_WIDTH = RETAIL_WINDOW[2] - RETAIL_WINDOW[0]
WINDOW_HEIGHT = RETAIL_WINDOW[3] - RETAIL_WINDOW[1]

# The port inserts Experimental under Option. Buttons move with their row,
# the frame and inner ring grow at their bottom seams, and the background
# tile stays anchored at the top. Keep comparing every opaque retail pixel.
ROW_PITCH = 34
PORT_HEIGHT = WINDOW_HEIGHT + ROW_PITCH
GUIDE_TOP = 92
BUTTON_LEFT = 31
BUTTON_RIGHT = WINDOW_WIDTH - BUTTON_LEFT - 1
BUTTON_HEIGHT = 24
FRAME_SIDE = 17
FRAME_FOOT = 48
RING_FOOT = 32

# The corner textures and their x offset inside the window.
FRAME_FOLDER = "Media/interface/frame"
CORNERS = (("left_up", 0), ("right_up", 174))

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
		texture = native_texture.decoded_image(data, "frame corner").convert("RGBA")
		mask.paste(texture.getchannel("A"), (x, 0))
	return mask


"""
================
port_row

Match each retail pixel to its layer in the taller Escape menu.
The four transparent corners of a button show the stationary tile.
================
"""
def port_row(x: int, y: int) -> int:
	if BUTTON_LEFT <= x <= BUTTON_RIGHT and y >= GUIDE_TOP:
		local_y = (y - GUIDE_TOP) % ROW_PITCH
		corner = x in (BUTTON_LEFT, BUTTON_RIGHT) and local_y in (0, BUTTON_HEIGHT - 1)
		if local_y < BUTTON_HEIGHT and not corner:
			return y + ROW_PITCH
	foot = FRAME_FOOT if min(x, WINDOW_WIDTH - 1 - x) < FRAME_SIDE else RING_FOOT
	return y + ROW_PITCH if y >= WINDOW_HEIGHT - foot else y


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
			q = port.getpixel((x, port_row(x, y)))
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
	screen = Image.open(argv[1]).convert("RGB")
	left = (screen.width - WINDOW_WIDTH) // 2
	top = (screen.height - PORT_HEIGHT) // 2
	port = screen.crop((left, top, left + WINDOW_WIDTH, top + PORT_HEIGHT))
	result = compare(retail, port, corner_mask())
	print(json.dumps(result))
	if result["excludedSourceTransparent"] != EXPECTED_TRANSPARENT or result["differingPixels"]:
		return 1
	return 0


if __name__ == "__main__":
	sys.exit(main(sys.argv))
