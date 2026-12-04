"""
===========================================================================

image_pixel_reference.py - reference pixels for the archive DDJ corpus

The node pixel proof (scripts/test/assets/nativeImagePixels.test.mjs,
#5301) spawns this once over every DDJ the game tree holds. For each
game path on the paths file it writes one line to the output file,

<game path><TAB><ddj sha256><TAB><pixel sha256><TAB><width>x<height>

or, for an image no rule reads, <game path><TAB>ERROR<TAB><why>. The
pixels are core/native_texture.py's decoded_image: the decode the
retired PNG lane wrote its PNGs with, so the caller's client-decoded
NTX pixels must hash to the same value, image for image. The DDJ byte
hash rides along so the caller proves both trees read the same bytes
before it compares pixels.

===========================================================================
"""
import hashlib
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from core import game_tree, native_texture  # noqa: E402


# ================
# reference_line
#
# One corpus row for game_path: its byte hash, its reference pixel hash
# and its extent, or the refusal when no decode rule reads it.
# ================
def reference_line(tree, game_path):
	try:
		data = tree.read(game_path)
		image = native_texture.decoded_image(data, game_path)
	except Exception as error:  # one unreadable image must not sink the corpus
		return f"{game_path}\tERROR\t{error}"
	pixels = image.convert("RGBA").tobytes()
	byte_hash = hashlib.sha256(data).hexdigest()
	pixel_hash = hashlib.sha256(pixels).hexdigest()
	return f"{game_path}\t{byte_hash}\t{pixel_hash}\t{image.width}x{image.height}"


# ================
# main
#
# argv: the paths file (one game path per line) and the output file.
# Reads the corpus through the Python game tree, the JS tree's twin.
# ================
def main(argv):
	paths = Path(argv[1]).read_text(encoding="utf-8").splitlines()
	tree = game_tree.build_game_tree()
	lines = [reference_line(tree, game_path) for game_path in paths if game_path]
	Path(argv[2]).write_text("\n".join(lines) + "\n", encoding="utf-8")
	print(f"image_pixel_reference: {len(lines)} images", file=sys.stderr)
	return 0


if __name__ == "__main__":
	raise SystemExit(main(sys.argv))
