"""
===========================================================================

test_native_texture.py - the Python twin writes the bytes the JS owner writes

native_texture.py and scripts/build/textures/nativeTextureSource.mjs read
the same client images: every case here is built once, written by both,
and must come out byte-identical (Node runs the JS owner on the same
input). The widening rule and the refusals are checked on their own too.

===========================================================================
"""
import json
import shutil
import struct
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from core import native_texture  # noqa: E402

SCRIPTS = Path(__file__).resolve().parents[2]
OWNER = SCRIPTS / "build" / "textures" / "nativeTextureSource.mjs"
DDS_HEADER_BYTES = 128
DDPF_ALPHAPIXELS = 0x1
DDPF_FOURCC = 0x4
DDPF_RGB = 0x40
# One BC2 block: alpha nibbles, then red and blue endpoints.
BC2_BLOCK = bytes((0x10, 0x32, 0x54, 0x76, 0x98, 0xBA, 0xDC, 0xFE, 0x00, 0xF8, 0x1F, 0x00, 0, 0, 0, 0))
# The JS owner, run on hex inputs from stdin; prints hex containers.
NODE_SCRIPT = """
import { pathToFileURL } from "node:url";
const { nativeTextureFromImage } = await import( pathToFileURL( process.argv[1] ).href );
let input = "";
for await ( const chunk of process.stdin ) input += chunk;
const out = JSON.parse( input ).map( hex => nativeTextureFromImage( Buffer.from( hex, "hex" ), "case" ).toString( "hex" ) );
process.stdout.write( JSON.stringify( out ) );
"""


# ================
# dds
#
# A DDS file: extent, levels, a FourCC or packed masks, then its payload.
# ================
def dds(width, height, payload, levels=1, fourcc=b"", masks=None):
	header = bytearray(DDS_HEADER_BYTES)
	header[0:4] = b"DDS "
	struct.pack_into("<I", header, 4, 124)
	struct.pack_into("<II", header, 12, height, width)
	struct.pack_into("<I", header, 28, levels)
	struct.pack_into("<I", header, 76, 32)
	if fourcc:
		struct.pack_into("<I", header, 80, DDPF_FOURCC)
		header[84:88] = fourcc
		return bytes(header) + payload
	bits, red, green, blue, alpha = masks
	struct.pack_into("<I", header, 80, DDPF_RGB | (DDPF_ALPHAPIXELS if alpha else 0))
	struct.pack_into("<5I", header, 88, bits, red, green, blue, alpha)
	return bytes(header) + payload


# ================
# cases
#
# One input per rule.
# ================
def cases():
	pixels16 = lambda values: struct.pack(f"<{len(values)}H", *values)  # noqa: E731
	pixels32 = lambda values: struct.pack(f"<{len(values)}I", *values)  # noqa: E731
	return [
		dds(4, 4, BC2_BLOCK, fourcc=b"DXT2"),
		b"JMXVDDJ 1000".ljust(20, b"\0") + dds(4, 4, BC2_BLOCK, fourcc=b"DXT3"),
		dds(8, 8, bytes(range(16)) * 4 + bytes(range(8)) * 2, levels=4, fourcc=b"DXT1"),
		dds(2, 1, pixels16([0x8000 | 7 << 10 | 24 << 5 | 28, 31]), masks=(16, 0x7C00, 0x3E0, 0x1F, 0x8000)),
		dds(3, 1, pixels16([1, 2, 3]), masks=(16, 0x7C00, 0x3E0, 0x1F, 0)),
		dds(1, 1, pixels16([31 << 11 | 33 << 5]), masks=(16, 0xF800, 0x7E0, 0x1F, 0)),
		dds(1, 1, pixels16([0x8C41]), masks=(16, 0xF00, 0xF0, 0xF, 0xF000)),
		dds(3, 1, pixels32([0x80102030, 0x00405060, 0xFF708090]), masks=(32, 0xFF0000, 0xFF00, 0xFF, 0xFF000000)),
		dds(2, 2, pixels32([0x00102030] * 4 + [0x00405060]), levels=2, masks=(32, 0xFF0000, 0xFF00, 0xFF, 0)),
		dds(2, 1, pixels32([0x80302010, 0x00605040]), masks=(32, 0xFF, 0xFF00, 0xFF0000, 0xFF000000)),
		dds(1, 1, pixels32([0x00302010]), masks=(32, 0xFF, 0xFF00, 0xFF0000, 0)),
	]


class NativeTextureTest(unittest.TestCase):
	def test_python_and_js_write_the_same_containers(self):
		node = shutil.which("node")
		if not node:
			self.skipTest("node is not on PATH")
		inputs = cases()
		run = subprocess.run(
			[node, "--input-type=module", "-e", NODE_SCRIPT, str(OWNER)],
			input=json.dumps([data.hex() for data in inputs]), capture_output=True, text=True, check=True,
		)
		expected = [bytes.fromhex(hex_text) for hex_text in json.loads(run.stdout)]
		self.assertEqual([native_texture.from_image(data, "case") for data in inputs], expected)

	def test_dxt2_ships_its_blocks_as_bc2(self):
		width, height, code, levels = native_texture.surface(dds(4, 4, BC2_BLOCK, fourcc=b"DXT2"))
		self.assertEqual((width, height, code), (4, 4, native_texture.D3DFMT_DXT3))
		self.assertEqual(levels, [BC2_BLOCK])

	def test_sixteen_bits_widen_by_replication(self):
		image = dds(1, 1, struct.pack("<H", 0x8000 | 7 << 10 | 24 << 5 | 28), masks=(16, 0x7C00, 0x3E0, 0x1F, 0x8000))
		self.assertEqual(native_texture.surface(image)[3], [bytes((231, 198, 57, 255))])

	def test_refusals_name_the_image(self):
		with self.assertRaisesRegex(ValueError, "a.ddj has block format DXT4"):
			native_texture.surface(dds(4, 4, BC2_BLOCK, fourcc=b"DXT4"), "a.ddj")
		with self.assertRaisesRegex(ValueError, "b.ddj has pixel layout 18:"):
			native_texture.surface(dds(1, 1, bytes(3), masks=(24, 0xFF0000, 0xFF00, 0xFF, 0)), "b.ddj")
		with self.assertRaisesRegex(ValueError, "c.ddj is not a DDS"):
			native_texture.ddj_payload(b"not an image", "c.ddj")
		with self.assertRaisesRegex(ValueError, "d.ddj level 0 runs past"):
			native_texture.surface(dds(8, 8, b"", fourcc=b"DXT1"), "d.ddj")


if __name__ == "__main__":
	unittest.main()
