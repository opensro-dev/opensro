#
# ===========================================================================
#
# encode_tiles.py - the catalogue's atlas tiles: minimap art in, WebP out
#
# The client publishes each region's minimap either as a PNG or as an NTX1
# texture: a 20-byte header (magic "NTX1", u32 width, u32 height, fourcc,
# u32 mip count) followed by the top mip's block-compressed data. Pillow
# reads block compression through its DDS decoder, so an NTX1 tile is
# rewrapped as a DDS of the same fourcc. Reads a JSON list of [source,
# target_webp] pairs from argv[1]; tiles are photographic, so they are
# written lossy at TILE_QUALITY. argv[2], when given, is the content cache
# (webp_pool.py).
#
# ===========================================================================
#
import io, json, os, struct, sys

from PIL import Image

from build.catalogue.webp_pool import encode_pairs
from core.native_texture import container_image

NTX_MAGIC = b"NTX1"
TILE_QUALITY = 82
# TILE_SETTINGS names the encode for the cache: a change here re-encodes.
TILE_SETTINGS = "tile rgb quality=%d method=4" % TILE_QUALITY

#
# ================
# main
# ================
#
def main():
	with open( sys.argv[1], encoding="utf-8" ) as listing:
		pairs = json.load( listing )
	cache = sys.argv[2] if len( sys.argv ) > 2 else None
	print( json.dumps( encode_pairs( pairs, encode_tile, TILE_SETTINGS, cache ) ) )

#
# ================
# encode_tile
#
# One tile: an NTX1 texture through its DDS wrapper, any other image as is.
# ================
#
def encode_tile( payload, target ):
	image = container_image( payload ) if payload[:4] == NTX_MAGIC else Image.open( io.BytesIO( payload ) )
	image.convert( "RGB" ).save( target, "WEBP", quality=TILE_QUALITY, method=4 )
