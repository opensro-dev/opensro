#
# ===========================================================================
# port_icon_textures.py - port-drawn icon art as the client's NTX containers
#
# The client names every icon after a .ddj and loads "<name>.texture"
# (native-image-path.ts). Art the port draws has no archive DDJ, so its
# publisher hands the painted PNGs here and writes the containers this
# prints (core/native_texture.py image_container). Printing a PNG under the
# icon's name left the client asking for a file nothing wrote (#5535).
#
# Usage: port_icon_textures.py <png>...  ->  [{"path", "texture"}] as JSON,
# texture base64.
# ===========================================================================
#
import base64
import json
import sys

from PIL import Image

from core.native_texture import image_container


# ================
# icon_texture
# ================
def icon_texture(path):
	with Image.open(path) as image:
		return {"path": path, "texture": base64.b64encode(image_container(image)).decode("ascii")}


# ================
# main
# ================
def main():
	print(json.dumps([icon_texture(path) for path in sys.argv[1:]]))


if __name__ == "__main__":
	main()
