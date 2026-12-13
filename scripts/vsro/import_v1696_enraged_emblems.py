"""
===========================================================================

import_v1696_enraged_emblems.py - the Enraged uniques' STR and INT emblems

Port-only, custom (owner, after the visual board of native candidates):
an Enraged unique wears its build's emblem left of its overhead name and
beside its target window's grade (the server's RefObjRow.NameEmblem).
The two icons are the v1.696 STR and INT scrolls (a red sword, a blue
staff), which v1.150 does not ship. This importer reads the operator's
pinned v1.696 Media.pk2 (SRO_V1696_ROOT, pins in v1696_archive_pins.json)
and publishes the .textures beside the other Media_extracted item
icons. No retail art is committed; without them the client keeps the
full "[STR]"/"[INT]" name.

===========================================================================
"""
import argparse
import mmap
from pathlib import Path

from core import sro_pk2
from core.native_texture import TEXTURE_SUFFIX, write_texture
from vsro.import_vsro_alexandria import archive_index
from core.sro_paths import PUBLIC_ROOT
from vsro.v1696_media import verify_media
from core import build_env

# The STR and INT emblems the Server Mission operator file names
# (servermissions.*.json "emblem").
SOURCES = (
	"icon/item/etc/mall_vip_scroll_str.ddj",
	"icon/item/etc/mall_vip_scroll_int.ddj",
)
PUBLIC_DIRECTORY = "assets/images/Media_extracted/icon/item/etc"


# ================
# publish
# ================
def publish( root ):
	media = verify_media( root )
	with media.open( "rb" ) as handle:
		data = mmap.mmap( handle.fileno(), 0, access=mmap.ACCESS_READ )
		try:
			index = archive_index( data )
			target_dir = PUBLIC_ROOT / PUBLIC_DIRECTORY
			target_dir.mkdir( parents=True, exist_ok=True )
			for source in SOURCES:
				entry = index.get( source.lower() )
				if entry is None:
					raise SystemExit( f"Media.pk2 has no {source}" )
				target = target_dir / (Path( source ).stem + TEXTURE_SUFFIX)
				write_texture( target, sro_pk2.payload( data, entry ), source )
				print( f"enraged emblem: /{PUBLIC_DIRECTORY}/{target.name}" )
		finally:
			data.close()


# ================
# main
# ================
def main( argv=None ):
	parser = argparse.ArgumentParser( description=__doc__ )
	parser.add_argument( "--v1696-root", required=True, help=f"Pinned v1.696 client folder ({build_env.V1696_ROOT_ENV})" )
	args = parser.parse_args( argv )
	publish( args.v1696_root )
