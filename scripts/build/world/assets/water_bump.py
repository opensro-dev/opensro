"""
===========================================================================

water_bump.py - native 87E020 blue-channel to signed DuDv conversion

PNG stores signed V8U8 bytes biased by 128. The shader restores signed
normalized values after filtering. Source neighbors wrap on both axes.

===========================================================================
"""
import io
import os
import sys
from PIL import Image


# ================
# convert
# ================
def convert(source, destination):
	# "-" reads the source PNG from stdin (the build passes the archive image).
	source = io.BytesIO(sys.stdin.buffer.read()) if source == "-" else source
	image = Image.open(source).convert("RGBA")
	width, height = image.size
	pixels = image.load()
	output = Image.new("RGBA", image.size)
	result = output.load()
	for y in range(height):
		for x in range(width):
			u = int((pixels[(x - 1) % width, y][2] - pixels[(x + 1) % width, y][2]) / 2)
			v = int((pixels[x, (y - 1) % height][2] - pixels[x, (y + 1) % height][2]) / 2)
			result[x, y] = (u + 128, v + 128, 0, 255)
	# An unchanged map keeps its mtime, so the build's stat fingerprints
	# and sidecar checks stay fresh.
	encoded = io.BytesIO()
	output.save(encoded, format="PNG")
	data = encoded.getvalue()
	if os.path.exists(destination):
		with open(destination, "rb") as existing:
			if existing.read() == data:
				return
	with open(destination, "wb") as target:
		target.write(data)


# ================
# main
# ================
def main():
	convert(sys.argv[1], sys.argv[2])
