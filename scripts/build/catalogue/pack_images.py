#
# ===========================================================================
# pack_images.py - transfer release images once per unique encoded texture
# ===========================================================================
#
import hashlib, json, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from build.catalogue.encode_icons import encode_icon, ICON_SETTINGS
from build.catalogue.encode_tiles import encode_tile, TILE_SETTINGS
from build.catalogue.webp_pool import group_sources, encode_one, MAX_READERS, READ_BATCH
from core.build_parallelism import build_jobs

#
# ================
# read_image
#
# Reuse the loose encoder's content key and atomic cache publication.
# ================
#
def read_image( job ):
	encode, cache, key, source, targets = job
	entry = cache / ( key + ".webp" )
	try:
		data = entry.read_bytes()
	except FileNotFoundError:
		encode_one( ( encode, cache, key, source, [] ) )
		data = entry.read_bytes()
	return targets, data

#
# ================
# pack
#
# Read a bounded batch at a time. Offsets are implicit so every byte
# belongs to exactly one record, even when multiple icons share it.
# ================
#
def pack( listing, cache, root, release ):
	cache.mkdir( parents=True, exist_ok=True )
	jobs = []
	for kind, encoder, settings in ( ( "icons", encode_icon, ICON_SETTINGS ), ( "tiles", encode_tile, TILE_SETTINGS ) ):
		groups = group_sources( listing[kind], settings )
		for key, ( source, targets ) in groups.items():
			names = [ Path( target ).relative_to( root / release ).as_posix() for target in targets ]
			jobs.append( ( encoder, cache, key, source, names ) )
	rows = []
	digest = hashlib.sha256()
	with ( root / "images.bin" ).open( "wb" ) as stream, ThreadPoolExecutor( max_workers=min( MAX_READERS, build_jobs() ) ) as pool:
		for start in range( 0, len( jobs ), READ_BATCH ):
			for names, data in pool.map( read_image, jobs[start:start + READ_BATCH] ):
				stream.write( data )
				digest.update( data )
				rows.append( [ names, len( data ) ] )
	count = len( listing["icons"] ) + len( listing["tiles"] )
	doc = { "release": release, "count": count, "sha256": digest.hexdigest(), "rows": rows }
	( root / "images.json" ).write_text( json.dumps( doc ), encoding="utf-8" )

#
# ================
# main
# ================
#
def main():
	listing = json.loads( Path( sys.argv[1] ).read_bytes() )
	pack( listing, Path( sys.argv[2] ), Path( sys.argv[3] ), sys.argv[4] )
