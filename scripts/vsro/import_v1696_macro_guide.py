"""
===========================================================================

import_v1696_macro_guide.py - CIFMacroSystemGuide's icon (#3907)

The v1.696 under-minimap macro button (CIFMacroSystemGuide at 0xab8fe0)
loads icon\\etc\\mecro_0.ddj. v1.150 has neither the class nor the art.
This importer reads the operator's pinned v1.696 Media.pk2
(SRO_V1696_ROOT, pins in v1696_archive_pins.json) and publishes the .texture
beside the other Media_extracted icons. No retail art is committed.

===========================================================================
"""
import argparse
import mmap

from core import sro_pk2
from core.native_texture import write_texture
from vsro.import_vsro_alexandria import archive_index
from core.sro_paths import PUBLIC_ROOT
from vsro.v1696_media import verify_media
from core import build_env

# OnCreate at 0xab8fe0 pushes this one path; no mecro_1 exists in Media.pk2.
SOURCE = "icon/etc/mecro_0.ddj"
PUBLIC_RELATIVE = "assets/images/Media_extracted/icon/etc/mecro_0.texture"
PUBLIC = PUBLIC_ROOT / PUBLIC_RELATIVE
PUBLIC_PATH = "/" + PUBLIC_RELATIVE.replace( "\\", "/" )


# ================
# publish
# ================
def publish( root ):
	media = verify_media( root )
	with media.open( "rb" ) as handle:
		data = mmap.mmap( handle.fileno(), 0, access=mmap.ACCESS_READ )
		try:
			index = archive_index( data )
			entry = index.get( SOURCE.lower().replace( "\\", "/" ) )
			if entry is None:
				# Some indices keep backslashes.
				entry = index.get( SOURCE.lower() )
			if entry is None:
				raise SystemExit( f"Media.pk2 has no {SOURCE}" )
			write_texture( PUBLIC, sro_pk2.payload( data, entry ), SOURCE )
		finally:
			data.close()
	print( f"macro guide icon: {PUBLIC_PATH}" )


# ================
# main
# ================
def main( argv=None ):
	parser = argparse.ArgumentParser( description=__doc__ )
	parser.add_argument( "--v1696-root", required=True, help=f"Pinned v1.696 client folder ({build_env.V1696_ROOT_ENV})" )
	args = parser.parse_args( argv )
	publish( args.v1696_root )
