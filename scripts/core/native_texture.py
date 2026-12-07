"""
===========================================================================

native_texture.py - the one Python reader of the client's DDJ and DDS images

The twin of scripts/build/textures/nativeTextureSource.mjs: the same rules,
the same NTX bytes. An importer that ships an image from a client archive
ships it as an NTX container (.texture), never as a PNG:

	DXT1, DXT3, DXT5   the blocks and levels as authored
	DXT2               BC2: DXT3's blocks with premultiplied colour, which
	                   the retail D3D9 sampler returns as stored
	A8R8G8B8           BGRA as stored (its little-endian byte order)
	X8R8G8B8           BGRA with alpha set opaque
	A1R5G5B5 X1R5G5B5
	R5G6B5 A4R4G4B4    BGRA, each channel widened by repeating its high
	                   bits into its low bits, as the retail decoder does

A DDJ is a 20-byte JMXVDDJ header around a DDS file. Anything else is
refused by name: an image no rule here reads is a gap to read in the
binary, not a format to guess. ddj_payload is the one place a DDJ is
unwrapped.

===========================================================================
"""
import struct
from io import BytesIO
from pathlib import Path

from PIL import Image

from core.atomic_write import write_atomically

DDJ_MAGIC = b"JMXVDDJ "
DDJ_HEADER_BYTES = 20
DDS_MAGIC = b"DDS "
DDS_HEADER_BYTES = 128
# DDS_HEADER fields, from the file's start (the magic included).
DDS_FLAGS_OFFSET = 8
DDS_HEIGHT_OFFSET = 12
DDS_WIDTH_OFFSET = 16
DDS_PITCH_OFFSET = 20
DDS_MIP_COUNT_OFFSET = 28
DDS_PIXEL_FLAGS_OFFSET = 80
DDS_FOURCC_OFFSET = 84
DDS_BIT_COUNT_OFFSET = 88
DDS_MASKS_OFFSET = 92
# DDSD_PITCH: the header's pitch is the stored row stride.
DDSD_PITCH = 0x8
DDPF_ALPHAPIXELS = 0x1
DDPF_FOURCC = 0x4
# NTX: magic "NTX1", then width, height, format code, level count.
# The published file type of an archive image (assetPaths.mjs NATIVE_IMAGE_SUFFIX).
TEXTURE_SUFFIX = ".texture"
NTX_MAGIC = 0x3158544E
NTX_HEADER = struct.Struct("<5I")
# The NTX format codes: D3DFMT values, as native-texture.ts reads them.
D3DFMT_A8R8G8B8 = 21
D3DFMT_DXT1 = 0x31545844
D3DFMT_DXT2 = 0x32545844
D3DFMT_DXT3 = 0x33545844
D3DFMT_DXT5 = 0x35545844
BLOCK_SIDE = 4
COLOR_BLOCK_BYTES = 8
ALPHA_BLOCK_BYTES = 16
OPAQUE = 255
# The DDS header fields container_image fills: the pixel-format size, the
# flags of one block-compressed level (caps, height, width, pixel format,
# linear size) and the texture caps bit.
DDS_PIXEL_FORMAT_BYTES = 32
DDSD_BLOCK_LEVEL = 0x1 | 0x2 | 0x4 | 0x1000 | 0x80000
DDSCAPS_TEXTURE = 0x1000
CHANNEL_BITS = 8
# The block formats, by FourCC: the NTX code each ships as, and its block size.
BLOCK_FORMATS = {
	D3DFMT_DXT1: (D3DFMT_DXT1, COLOR_BLOCK_BYTES),
	D3DFMT_DXT2: (D3DFMT_DXT3, ALPHA_BLOCK_BYTES),
	D3DFMT_DXT3: (D3DFMT_DXT3, ALPHA_BLOCK_BYTES),
	D3DFMT_DXT5: (D3DFMT_DXT5, ALPHA_BLOCK_BYTES),
}
# The packed layouts, by (bits, red, green, blue, alpha) masks; alpha 0
# means the layout has none and ships opaque.
PACKED_FORMATS = {
	(32, 0xFF0000, 0xFF00, 0xFF, 0xFF000000): "A8R8G8B8",
	(32, 0xFF0000, 0xFF00, 0xFF, 0): "X8R8G8B8",
	# Red in the low byte: 22 mall avatar images of the avatars input
	# (nativeTextureSource.mjs PACKED_FORMATS, the same rows).
	(32, 0xFF, 0xFF00, 0xFF0000, 0xFF000000): "A8B8G8R8",
	(32, 0xFF, 0xFF00, 0xFF0000, 0): "X8B8G8R8",
	(16, 0x7C00, 0x3E0, 0x1F, 0x8000): "A1R5G5B5",
	(16, 0x7C00, 0x3E0, 0x1F, 0): "X1R5G5B5",
	(16, 0xF800, 0x7E0, 0x1F, 0): "R5G6B5",
	(16, 0xF00, 0xF0, 0xF, 0xF000): "A4R4G4B4",
}


# ================
# ddj_payload
#
# The DDS file inside a DDJ, or the bytes themselves when they are one.
# ================
def ddj_payload(data, name="image"):
	dds = data[DDJ_HEADER_BYTES:] if data[:len(DDJ_MAGIC)] == DDJ_MAGIC else data
	if len(dds) < DDS_HEADER_BYTES or dds[:len(DDS_MAGIC)] != DDS_MAGIC:
		raise ValueError(f"{name} is not a DDS or JMXVDDJ image")
	return bytes(dds)


# ================
# level_extent
#
# One level's size: max(1, side >> level) on each side.
# ================
def level_extent(width, height, level):
	return max(1, width >> level), max(1, height >> level)


# ================
# block_levels
#
# The authored block levels, each the slice its extent names. A level
# smaller than a block still holds one whole block.
# ================
def block_levels(dds, header, block_bytes, name):
	levels, offset = [], DDS_HEADER_BYTES
	for level in range(header["levels"]):
		width, height = level_extent(header["width"], header["height"], level)
		size = -(-width // BLOCK_SIDE) * -(-height // BLOCK_SIDE) * block_bytes
		if offset + size > len(dds):
			raise ValueError(f"{name} level {level} runs past its {len(dds)} bytes")
		levels.append(dds[offset:offset + size])
		offset += size
	return levels


# ================
# channel_reader
#
# A function reading one channel of a packed pixel through its mask,
# widened to 8 bits by repeating its high bits into the low ones (the
# retail rule; 4-bit values repeat whole, x * 17). A zero mask reads opaque.
# ================
def channel_reader(mask):
	if not mask:
		return lambda pixel: OPAQUE
	shift = (mask & -mask).bit_length() - 1
	bits = (mask >> shift).bit_length()
	table = bytes(widen(value, bits) for value in range(1 << bits))
	return lambda pixel: table[(pixel & mask) >> shift]


# ================
# widen
#
# A value of bits width widened to 8 by bit replication.
# ================
def widen(value, bits):
	wide, filled = value << (CHANNEL_BITS - bits), bits
	while filled < CHANNEL_BITS:
		wide |= wide >> bits
		filled += bits
	return wide & OPAQUE


# ================
# packed_level
#
# One level of a packed layout as BGRA rows.
# ================
def packed_level(dds, offset, extent, layout, stride):
	width, height = extent
	unpack = struct.Struct(f"<{width}{'I' if layout['bits'] == 32 else 'H'}")
	blue, green, red, alpha = layout["readers"]
	out = bytearray()
	for y in range(height):
		for pixel in unpack.unpack_from(dds, offset + y * stride):
			out += bytes((blue(pixel), green(pixel), red(pixel), alpha(pixel)))
	return bytes(out)


# ================
# packed_levels
#
# Every level of a packed layout, widened to BGRA: the first level by the
# header's pitch when it states one, later levels tightly packed.
# ================
def packed_levels(dds, header, layout, name):
	pixel_bytes = layout["bits"] // 8
	levels, offset = [], DDS_HEADER_BYTES
	for level in range(header["levels"]):
		extent = level_extent(header["width"], header["height"], level)
		row = extent[0] * pixel_bytes
		stride = header["pitch"] if level == 0 and header["pitch"] else row
		if stride < row or offset + stride * (extent[1] - 1) + row > len(dds):
			raise ValueError(f"{name} level {level} runs past its {len(dds)} bytes")
		levels.append(packed_level(dds, offset, extent, layout, stride))
		offset += stride * extent[1]
	return levels


# ================
# read_header
#
# The DDS header fields the readers need.
# ================
def read_header(dds):
	flags = struct.unpack_from("<I", dds, DDS_FLAGS_OFFSET)[0]
	height, width = struct.unpack_from("<II", dds, DDS_HEIGHT_OFFSET)
	return {
		"width": width,
		"height": height,
		"levels": max(1, struct.unpack_from("<I", dds, DDS_MIP_COUNT_OFFSET)[0]),
		"pitch": struct.unpack_from("<I", dds, DDS_PITCH_OFFSET)[0] if flags & DDSD_PITCH else 0,
		"pixel_flags": struct.unpack_from("<I", dds, DDS_PIXEL_FLAGS_OFFSET)[0],
	}


# ================
# packed_layout
#
# The packed layout a header names, or a refusal naming its masks.
# ================
def packed_layout(dds, header, name):
	bits = struct.unpack_from("<I", dds, DDS_BIT_COUNT_OFFSET)[0]
	red, green, blue, alpha = struct.unpack_from("<4I", dds, DDS_MASKS_OFFSET)
	alpha = alpha if header["pixel_flags"] & DDPF_ALPHAPIXELS else 0
	key = (bits, red, green, blue, alpha)
	if key not in PACKED_FORMATS:
		raise ValueError(f"{name} has pixel layout {':'.join(f'{value:x}' for value in key)}, which no rule reads")
	return {"bits": bits, "readers": [channel_reader(mask) for mask in (blue, green, red, alpha)]}


# ================
# surface
#
# A client DDJ or DDS image as NTX parts: (width, height, code, levels).
# name labels a refusal.
# ================
def surface(data, name="image"):
	dds = ddj_payload(data, name)
	header = read_header(dds)
	if not header["width"] or not header["height"]:
		raise ValueError(f"{name} has no extent")
	extent = (header["width"], header["height"])
	if header["pixel_flags"] & DDPF_FOURCC:
		fourcc = struct.unpack_from("<I", dds, DDS_FOURCC_OFFSET)[0]
		if fourcc not in BLOCK_FORMATS:
			label = dds[DDS_FOURCC_OFFSET:DDS_FOURCC_OFFSET + 4].decode("latin1")
			raise ValueError(f"{name} has block format {label}, which no rule reads")
		code, block_bytes = BLOCK_FORMATS[fourcc]
		return (*extent, code, block_levels(dds, header, block_bytes, name))
	layout = packed_layout(dds, header, name)
	return (*extent, D3DFMT_A8R8G8B8, packed_levels(dds, header, layout, name))


# ================
# container
#
# The NTX bytes for parts (textureContainers.ntxContainer's layout).
# ================
def container(width, height, code, levels):
	return NTX_HEADER.pack(NTX_MAGIC, width, height, code, len(levels)) + b"".join(levels)


# ================
# image_container
#
# An RGBA image the build drew itself (port art, not an archive image) as
# the NTX container the client loads: one A8R8G8B8 level, BGRA as stored,
# the layout gameImages.mjs gameImageTexture gives a TGA or BMP.
# ================
def image_container(image):
	rgba = image.convert("RGBA")
	width, height = rgba.size
	return container(width, height, D3DFMT_A8R8G8B8, [rgba.tobytes("raw", "BGRA")])


# ================
# from_image
#
# A client DDJ or DDS image as the NTX container the client loads.
# ================
def from_image(data, name="image"):
	return container(*surface(data, name))


# ================
# decoded_image
#
# A client DDJ or DDS image as a Pillow image, for the pages the build
# draws itself from archive art (stitched dungeon pages). Packed layouts
# take this module's expansion (the retail bit replication); block layouts
# decode through Pillow, with DXT2 read as the BC2 blocks it ships as.
# ================
def decoded_image(data, name="image"):
	width, height, code, levels = surface(data, name)
	if code == D3DFMT_A8R8G8B8:
		return Image.frombytes("RGBA", (width, height), levels[0], "raw", "BGRA")
	dds = bytearray(ddj_payload(data, name))
	if struct.unpack_from("<I", dds, DDS_FOURCC_OFFSET)[0] == D3DFMT_DXT2:
		struct.pack_into("<I", dds, DDS_FOURCC_OFFSET, D3DFMT_DXT3)
	with Image.open(BytesIO(bytes(dds))) as image:
		image.load()
		return image.copy()


# ================
# container_image
#
# A published NTX container's top level as a Pillow image, for the build
# steps that read back what the client loads (the catalogue's icons and
# minimap tiles). BGRA levels are the pixels; block levels decode through
# Pillow's DDS reader behind a DDS header.
# ================
def container_image(payload, name="texture"):
	magic, width, height, code, count = NTX_HEADER.unpack_from(payload, 0)
	if magic != NTX_MAGIC or count < 1:
		raise ValueError(f"{name}: not an NTX container")
	body = payload[NTX_HEADER.size:]
	if code == D3DFMT_A8R8G8B8:
		return Image.frombytes("RGBA", (width, height), bytes(body[:width * height * 4]), "raw", "BGRA")
	block = next((size for shipped, size in BLOCK_FORMATS.values() if shipped == code), None)
	if block is None:
		raise ValueError(f"{name}: unsupported NTX format {code:#x}")
	size = max(1, -(-width // BLOCK_SIDE)) * max(1, -(-height // BLOCK_SIDE)) * block
	with Image.open(BytesIO(dds_wrapper(width, height, code, size) + bytes(body[:size]))) as image:
		image.load()
		return image.copy()


# ================
# dds_wrapper
#
# The 128-byte DDS header (magic included) over one block-compressed level.
# ================
def dds_wrapper(width, height, fourcc, size):
	pixel_format = struct.pack("<III5I", DDS_PIXEL_FORMAT_BYTES, DDPF_FOURCC, fourcc, 0, 0, 0, 0, 0)
	header = struct.pack("<7I44x", DDS_HEADER_BYTES - len(DDS_MAGIC), DDSD_BLOCK_LEVEL, height, width, size, 0, 1)
	return DDS_MAGIC + header + pixel_format + struct.pack("<5I", DDSCAPS_TEXTURE, 0, 0, 0, 0)


# ================
# write_texture
#
# Lay a client image as its NTX container through the one writer, which
# leaves an unchanged file alone.
# ================
def write_texture(target, data, name="image"):
	write_atomically(Path(target), from_image(data, name))
