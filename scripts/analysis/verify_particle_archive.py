"""
===========================================================================

verify_particle_archive.py - certify Particles.pk2 against the extraction

Read-only v1.150 PK2 directory and extracted-EFP verification. No basename
guessing: a complete chained directory walk with range, cycle and duplicate
guards (scripts/core/sro_pk2.py), archive and entry hashes, and a byte
comparison with every extracted EFP. It never executes the original client
or modifies its PK2. Paths come from scripts/core/sro_paths.py.

The certificate, scripts/build/reference/particle-archive.json, holds two
kinds of fact:
	the archive's own identity (hash, size, directory, file counts), which
	must equal what this run reads, byte for byte;
	`absent`, the referenced effects the archive does not hold. The effect
	build (buildEffectPrograms.mjs) serves exactly these as the native empty
	resource and fails on any other missing effect, so the list is a
	tolerance list across every build variant: the cap-110 expansion
	references the second Hwan body's system_hwan2_*.efp, a native build
	does not (#4466, #5185).
So a run fails when the archive moves, when a listed name turns up in the
archive, or when this build references a missing effect the list lacks. A
listed name this build does not reference is another variant's and stays.
--write re-freezes the identity and adds this build's absent names to the
listed ones still missing from the archive.

===========================================================================
"""
import argparse
import json
from pathlib import Path

from core import sro_pk2
from core.sro_paths import EXTRACTED_ROOT, GAME_ROOT, PUBLIC_ROOT, REPO_ROOT as ROOT

ARCHIVE_NAME = 'Particles.pk2'
EXTRACTED_DIR = 'Particles_extracted'
EFFECT_SUFFIX = '.efp'
CERTIFICATE_FORMAT = 'sro-particle-archive-v1'
CERTIFICATE_PATH = 'scripts/build/reference/particle-archive.json'
# The closure record the effect build publishes (EFFECT_PROGRAM_INDEX in
# apps/client-next/src/engine/foundation/assets/effect-programs.ts).
PROGRAM_INDEX = 'assets/effects/programs/index.json'

# ================
# inventory
#
# Files keyed by ASCII-folded archive path, and the directory blocks.
# ================
def inventory(data):
	blocks = []
	entries = sro_pk2.read_directory(data, blocks)
	files = {sro_pk2.fold_ascii(e.path): {'offset': e.offset, 'size': e.size,
		'sha256': sro_pk2.digest(sro_pk2.payload(data, e))} for e in entries}
	return files, blocks

# ================
# check_extraction
#
# Every archived EFP must equal its extracted copy.
# ================
def check_extraction(files):
	extracted = EXTRACTED_ROOT/EXTRACTED_DIR
	mismatches = []
	for name, row in files.items():
		if not name.endswith(EFFECT_SUFFIX):
			continue
		target = extracted/name
		if not target.exists() or sro_pk2.digest(target.read_bytes()) != row['sha256']:
			mismatches.append(name)
	if mismatches:
		raise ValueError('Extraction differs from archive: '+repr(mismatches))

# ================
# referenced_absent
#
# The effects this build references that the archive does not hold.
# ================
def referenced_absent(files):
	programs = json.loads((PUBLIC_ROOT/PROGRAM_INDEX).read_text())
	referenced = {r['effectPath'] for r in programs['reachability']['entityParticleReferences']}
	return {name for name in referenced if name not in files}

# ================
# identity
#
# The archive's own facts: everything in the certificate but `absent`.
# ================
def identity(archive, data, files, blocks):
	return {'format': CERTIFICATE_FORMAT, 'archive': archive.name,
		'sha256': sro_pk2.digest(data), 'bytes': len(data), 'directoryBlocks': len(blocks),
		'directoryHash': sro_pk2.digest(json.dumps(blocks, sort_keys=True).encode()),
		'files': len(files), 'verifiedExtractedEfp': sum(name.endswith(EFFECT_SUFFIX) for name in files)}

# ================
# drift
#
# Why the committed certificate does not hold for this run, or None.
# ================
def drift(pinned, current, absent, files):
	listed = set(pinned.get('absent', []))
	pinned_identity = {key: value for key, value in pinned.items() if key != 'absent'}
	if pinned_identity != current:
		return 'the archive identity moved'
	archived = sorted(name for name in listed if name in files)
	if archived:
		return 'listed as absent but archived: '+repr(archived)
	unlisted = sorted(absent - listed)
	if unlisted:
		return 'referenced, missing from the archive and not listed: '+repr(unlisted)
	return None

# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser()
	parser.add_argument('--write', action='store_true')
	args = parser.parse_args()
	archive = GAME_ROOT/ARCHIVE_NAME
	data = archive.read_bytes()
	files, blocks = inventory(data)
	check_extraction(files)
	absent = referenced_absent(files)
	current = identity(archive, data, files, blocks)
	target = ROOT/CERTIFICATE_PATH
	pinned = json.loads(target.read_text())
	if args.write:
		kept = {name for name in pinned.get('absent', []) if name not in files}
		certificate = {**current, 'absent': sorted(kept | absent)}
		target.write_text(json.dumps(certificate, indent=2)+'\n')
		print(json.dumps(certificate, indent=2))
		return
	reason = drift(pinned, current, absent, files)
	if reason:
		raise ValueError('Archive certificate drift ('+reason+'); investigate before regenerating')
	print(json.dumps({**current, 'absent': sorted(absent)}, indent=2))
