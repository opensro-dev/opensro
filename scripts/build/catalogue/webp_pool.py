#
# ===========================================================================
#
# webp_pool.py - the catalogue's WebP encodes: in parallel, each image once
#
# The catalogue writes thousands of WebP files (item and skill icons, atlas
# tiles, monster portraits), nearly all identical from one release to the
# next, and many identical to each other (open-sea atlas tiles).
# encode_pairs groups [source, target] pairs by content, encodes each
# distinct image once on SRO_BUILD_JOBS processes, and keeps the result in
# a content cache keyed by the source's bytes, the encoder's settings and
# Pillow's version: an unchanged image is a hard link to its entry (a copy
# across volumes). A cache entry is written through a temporary file and a
# rename and never written in place, so a killed build never leaves a
# partial entry behind and a target linked to an older entry keeps its
# bytes.
#
# ===========================================================================
#
import hashlib, os, shutil, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import Pool
from pathlib import Path

import PIL

# scripts/ holds the build's shared Python (build_parallelism.py).
from core import build_env
from core.build_parallelism import build_jobs

# CHUNK_PAIRS hands each worker this many pairs at a time: small enough to
# balance tiles and portraits of very different cost, large enough that the
# hand-off is not the work.
CHUNK_PAIRS = 16

# Readers overlap first-open latency on a release volume. Limit both the
# number of open files and queued futures, including on high-core hosts.
MAX_READERS = 8
READ_BATCH = 256

#
# ================
# cache_key
#
# The cache entry's name: the encoder's settings, Pillow's version and the
# source's bytes, so a change to any of them makes a new entry.
# ================
#
def cache_key( settings, payload ):
	digest = hashlib.sha256()
	digest.update( ( settings + "\n" + PIL.__version__ + "\n" ).encode( "utf-8" ) )
	digest.update( payload )
	return digest.hexdigest()

#
# ================
# place
#
# target as the file entry names: a hard link when both are on one
# volume, else a copy. A link is the file the cache already holds, so the
# release's tar reads it as a file the scanner has seen: a fresh copy cost
# 5.8 ms on its first read on the release PC, a link 0.12 ms, over the
# catalogue's 19,170 files (opensro #4337). An existing target is removed
# first: copying onto a target that is itself a link to an entry would
# write through into the cache.
# ================
#
def place( entry, target ):
	if os.path.lexists( target ):
		os.remove( target )
	try:
		os.link( entry, target )
	except OSError:
		shutil.copyfile( entry, target )

#
# ================
# encode_one
#
# One distinct image, in a worker: the cached result when there is one,
# else the encode, stored in the cache, then placed at every target that
# shares its bytes. encode_pairs hands each cache entry to exactly one
# worker, so no two workers ever write or read the same entry at once
# (Windows refuses a rename onto a file another process holds open).
# Returns whether the cache answered.
# ================
#
def encode_one( job ):
	encode, cache_dir, key, source, targets = job
	entry = os.path.join( cache_dir, key + ".webp" ) if cache_dir else None
	hit = entry is not None and os.path.isfile( entry )
	if not hit:
		with open( source, "rb" ) as stream:
			payload = stream.read()
		entry = entry or targets[0]
		handle, temporary = tempfile.mkstemp( suffix=".webp", dir=os.path.dirname( entry ) )
		os.close( handle )
		try:
			encode( payload, temporary )
			os.replace( temporary, entry )
		except BaseException:
			if os.path.exists( temporary ):
				os.remove( temporary )
			raise
	for target in targets:
		if target != entry:
			place( entry, target )
	return hit

#
# ================
# group_sources
#
# Only the digest crosses the thread boundary. Consume results in input
# order so the first source and ordered targets stay deterministic. Finish
# reading every source before any worker publishes a cache entry.
# ================
#
def group_sources( pairs, settings ):
	def fingerprint( pair ):
		with open( pair[0], "rb" ) as stream:
			return cache_key( settings, stream.read() )

	groups = {}
	if not pairs:
		return groups
	readers = min( MAX_READERS, build_jobs(), len( pairs ) )
	with ThreadPoolExecutor( max_workers=readers ) as pool:
		for start in range( 0, len( pairs ), READ_BATCH ):
			batch = pairs[start:start + READ_BATCH]
			for key, ( source, target ) in zip( pool.map( fingerprint, batch ), batch ):
				groups.setdefault( key, [ source, [] ] )[1].append( target )
	return groups

#
# ================
# encode_pairs
#
# Encodes every [source, target] pair with encode(payload, path), a
# module-level function (workers import it), on SRO_BUILD_JOBS processes. Sources with
# the same bytes are encoded once (many atlas tiles are identical sea).
# Returns the written and cached counts.
# ================
#
def encode_pairs( pairs, encode, settings, cache_dir ):
	if cache_dir:
		os.makedirs( cache_dir, exist_ok=True )
	groups = group_sources( pairs, settings )
	jobs = [ ( encode, cache_dir, key, source, targets ) for key, ( source, targets ) in groups.items() ]
	if not jobs:
		return { "written": 0, "cached": 0 }
	# Create each output directory once before dispatch, including on misses.
	for directory in sorted( { os.path.dirname( target ) for _, targets in groups.values() for target in targets } ):
		os.makedirs( directory, exist_ok=True )
	# Warm images only need filesystem work. Start Pillow worker processes
	# for the misses alone. encode_one rechecks a hit in case it vanished.
	ready, pending = [], []
	for job in jobs:
		hit = cache_dir and os.path.isfile( os.path.join( cache_dir, job[2] + ".webp" ) )
		( ready if hit else pending ).append( job )
	results = []
	if ready:
		with ThreadPoolExecutor( max_workers=min( MAX_READERS, build_jobs(), len( ready ) ) ) as pool:
			results.extend( pool.map( encode_one, ready ) )
	if pending:
		with Pool( min( build_jobs(), len( pending ) ), initializer=build_env.pool_worker ) as pool:
			results.extend( pool.map( encode_one, pending, chunksize=CHUNK_PAIRS ) )
	cached = sum( len( job[4] ) for job, hit in zip( ready + pending, results ) if hit )
	return { "written": len( pairs ), "encoded": len( jobs ) - sum( results ), "cached": cached }
