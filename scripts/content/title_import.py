"""
===========================================================================

title_import.py - the later client's title tables, cut for the server (#3502)

Later-native, not port-only: the title system is the later client's own
(build 1696), so it ships as the default with no switch (the owner's
later-native rule). This reads the owner's copy of that client's
Media.pk2 (scripts/core/sro_pk2.py) and writes titles.txt into a server
textdata root:

	id <TAB> codename <TAB> category <TAB> name-line format

Slice D adds the stat half beside it: titleoptions.txt from
RefMagicOptByTitle (title id, magicoption param id, value), the option
id joined to its MATTR_* codename in the same archive's magicoption.txt
shards:

	title id <TAB> option codename <TAB> value

The server joins the codename against its own v1.150 magicoption table
(the later and v1.150 param-id spaces differ), so this file carries
codenames, never later param ids.

The table is server_dep/silkroad/textdata/RefTitle.txt (id, codename,
category 0-4, SN text code). The format is that code's text in the
TextQuest_Speech&Name chunks: a printf-style string the character's
name prints through, e.g. SN_TITLE_NORMAL_GOLD_USE_01 is
"<Big Spender> %s" in the English column (the tenth field, the layout
the Arabia importer reads). No title is id 0 and prints as plain "%s";
a title whose text no chunk resolves is left out and counted, and
prints plain until its text is authored. In this build only 21 of the
288 titles carry an English format; the rest are untranslated regional
rows (the SN_TITLE_REQ_JAPAN_* family and kin), never localized for
this client, so they stay out rather than print another language's
line.

The variant build runs this cut as a stage (add_titles, called from
build_alexandria_variant.py after the later layers): titles.txt and
titleoptions.txt land in the variant's server textdata
(Media_extracted/server_dep/silkroad/textdata), and the server
bundle's projection copies them with every other .txt of that root,
so a release server always holds the tables.
Later-native means no switch: a build that names the later client
(SRO_V1696_ROOT, or the inputs/sro_1696 folder beside the game root)
and cannot produce the files fails, as vsroImportPlan's named-folder
rule does; a tree that names none prints one skip line and builds
without them, and InitTitles' missing-file case covers that local-dev
build only. The command line below stays for a maintainer's manual
cut and freshness check:

	py -3 scripts/content/title_import.py --media <Media.pk2> --out <textdata>/titles.txt --options-out <textdata>/titleoptions.txt
	py -3 scripts/content/title_import.py --media <Media.pk2> --out <textdata>/titles.txt --options-out <textdata>/titleoptions.txt --check

===========================================================================
"""
import argparse
from pathlib import Path


from content import later_tables
from core import sro_pk2
from vsro.import_vsro_alexandria import records
from vsro.v1696_media import verify_media
from content import variant_tables
from core import game_tree
from core.atomic_write import write_atomically
from core.sro_paths import MAIN_CHECKOUT_ROOT
from core import build_env

REF_TITLE_TABLE = "RefTitle.txt"
SPEECH_TABLE = "textquest_speech&name.txt"
# RefMagicOptByTitle: one row per titled title (title id, magicoption
# param id, value); the option's codename lives in magicoption.txt.
MAGICOPT_BY_TITLE_TABLE = "RefMagicOptByTitle.txt"
MAGICOPT_TABLE = "magicoption.txt"
FORMAT = "opensro-titles-v1"
OPTIONS_FORMAT = "opensro-title-options-v1"
# The variant's server textdata (build_alexandria_variant's TEXTDATA,
# import_vsro_alexandria's stage-1 root under Media_extracted).
# The server table the stage lays in the variant's textdata.
TITLE_TABLE = "titles.txt"
# The slice-D stat table, laid beside titles.txt by the same stage.
TITLE_OPTIONS_TABLE = "titleoptions.txt"
# Speech&Name columns: 1, id, code, Korean, then "0" fillers with the
# English text tenth (the Arabia importer's layout).
SPEECH_CODE_FIELD = 2
SPEECH_ENGLISH_FIELD = 9


# ================
# parse_ref_titles
# ================
def parse_ref_titles(text):
	"""RefTitle rows as (id, codename, category, SN code); strict."""
	rows = []
	for line in records(text):
		if not line.strip():
			continue
		fields = line.split("\t")
		if len(fields) < 4:
			raise ValueError(f"RefTitle row has {len(fields)} fields: {line!r}")
		try:
			title_id = int(fields[0])
			category = int(fields[2])
		except ValueError:
			raise ValueError(f"RefTitle row has a non-numeric id/category: {line!r}") from None
		if title_id <= 0 or not 0 <= category <= 4:
			raise ValueError(f"RefTitle row out of range: {line!r}")
		rows.append((title_id, fields[1], category, fields[3]))
	return rows


# ================
# parse_speech_formats
# ================
def parse_speech_formats(texts):
	"""SN_TITLE_* code -> English name-line format, from Speech&Name chunks.

	A format counts only when the English column carries one with %s in
	it; an untranslated or format-less row resolves nothing (the title
	prints plain). The first chunk to resolve a code wins.
	"""
	formats = {}
	for text in texts:
		for line in records(text):
			fields = line.split("\t")
			if len(fields) <= SPEECH_ENGLISH_FIELD:
				continue
			code = fields[SPEECH_CODE_FIELD]
			if not code.startswith("SN_TITLE_") or code in formats:
				continue
			english = fields[SPEECH_ENGLISH_FIELD]
			if english and english != "0" and "%s" in english:
				formats[code] = english
	return formats


# ================
# build_rows
# ================
def build_rows(ref_text, speech_texts):
	"""(rows, unresolved): titles.txt rows by id, and the SN codes with
	no resolved format (left out of the file, counted by the caller)."""
	formats = parse_speech_formats(speech_texts)
	rows, unresolved = [], []
	for title_id, codename, category, code in parse_ref_titles(ref_text):
		fmt = formats.get(code)
		if fmt is None:
			unresolved.append(code)
			continue
		rows.append((title_id, codename, category, fmt))
	rows.sort(key=lambda row: row[0])
	return rows, unresolved


# ================
# render
# ================
def render(rows):
	lines = [f"# {FORMAT} - generated by scripts/content/title_import.py from the later client's Media.pk2; do not edit."]
	for title_id, codename, category, fmt in rows:
		lines.append(f"{title_id}\t{codename}\t{category}\t{fmt}")
	return ("\n".join(lines) + "\n").encode("utf-8")


# ================
# parse_magic_opt_by_title
# ================
def parse_magic_opt_by_title(text):
	"""RefMagicOptByTitle rows as (title id, option param id, value); strict.

	The table carries one option per title; a second row for a title, a
	zero in any column, or a short row is a bad cut and refuses.
	"""
	rows = []
	seen = set()
	for line in records(text):
		if not line.strip():
			continue
		fields = line.split("\t")
		if len(fields) < 3:
			raise ValueError(f"RefMagicOptByTitle row has {len(fields)} fields: {line!r}")
		try:
			title_id, option_id, value = int(fields[0]), int(fields[1]), int(fields[2])
		except ValueError:
			raise ValueError(f"RefMagicOptByTitle row is not all numbers: {line!r}") from None
		if title_id <= 0 or option_id <= 0 or value <= 0:
			raise ValueError(f"RefMagicOptByTitle row out of range: {line!r}")
		if title_id in seen:
			raise ValueError(f"RefMagicOptByTitle names title {title_id} twice")
		seen.add(title_id)
		rows.append((title_id, option_id, value))
	return rows


# ================
# parse_magic_option_codenames
# ================
def parse_magic_option_codenames(texts):
	"""magicoption.txt param id -> MATTR_* codename, over its shards.

	Columns: 0 service flag, 1 param id, 2 codename. Only service rows
	carry an option; the first shard to name an id wins.
	"""
	codenames = {}
	for text in texts:
		for line in records(text):
			fields = line.split("\t")
			if len(fields) < 3 or fields[0].strip() != "1":
				continue
			try:
				option_id = int(fields[1])
			except ValueError:
				continue
			if option_id > 0 and fields[2] and option_id not in codenames:
				codenames[option_id] = fields[2]
	return codenames


# ================
# build_option_rows
# ================
def build_option_rows(by_title_text, magicoption_texts):
	"""titleoptions rows (title id, option codename, value), sorted by title.

	An option id the same archive's magicoption table does not name
	means the archive contradicts itself and refuses; every ByTitle row
	is emitted, even for titles titles.txt leaves out (their formats
	are unauthored, so the option simply never applies until then).
	"""
	codenames = parse_magic_option_codenames(magicoption_texts)
	rows = []
	for title_id, option_id, value in parse_magic_opt_by_title(by_title_text):
		codename = codenames.get(option_id)
		if codename is None:
			raise ValueError(f"RefMagicOptByTitle names magicoption {option_id}, which magicoption.txt does not")
		rows.append((title_id, codename, value))
	rows.sort(key=lambda row: row[0])
	return rows


# ================
# render_options
# ================
def render_options(rows):
	lines = [f"# {OPTIONS_FORMAT} - generated by scripts/content/title_import.py from the later client's Media.pk2; do not edit."]
	for title_id, codename, value in rows:
		lines.append(f"{title_id}\t{codename}\t{value}")
	return ("\n".join(lines) + "\n").encode("utf-8")


# ================
# generate
# ================
def generate(media_path):
	data = sro_pk2.map_archive(str(media_path))
	source = later_tables.Archive.media(data, later_tables.archive_index(data), str(media_path))
	if not source.has(REF_TITLE_TABLE):
		raise ValueError(f"{REF_TITLE_TABLE} not in {media_path}")
	# The speech table is a shard index in v1.696: its shards, never the
	# index's own file-name rows.
	speech = [source.file(part).decode("utf-16") for part in source.files(SPEECH_TABLE)]
	rows, unresolved = build_rows(source.file(REF_TITLE_TABLE).decode("utf-16"), speech)
	return render(rows), len(rows), unresolved


# ================
# generate_options
# ================
def generate_options(media_path):
	"""The titleoptions.txt cut from one later client's archive."""
	data = sro_pk2.map_archive(str(media_path))
	source = later_tables.Archive.media(data, later_tables.archive_index(data), str(media_path))
	if not source.has(MAGICOPT_BY_TITLE_TABLE):
		raise ValueError(f"{MAGICOPT_BY_TITLE_TABLE} not in {media_path}")
	shards = [source.file(part).decode("utf-16") for part in source.files(MAGICOPT_TABLE)]
	rows = build_option_rows(source.file(MAGICOPT_BY_TITLE_TABLE).decode("utf-16"), shards)
	return render_options(rows), len(rows)


#============================================================================
# The variant build's stage
#============================================================================

# ================
# named_client_root
#
# The v1.696 client folder a build names: SRO_V1696_ROOT, else the
# inputs/sro_1696 folder beside the game root (skytemple_import's
# source_root rule). None when neither names one; default_root lets
# the tests name a folder of their own.
# ================
def named_client_root(env, default_root=None):
	configured = build_env.setting(build_env.V1696_ROOT_ENV, env)
	if configured:
		return Path(configured)
	default = default_root if default_root is not None else MAIN_CHECKOUT_ROOT.parent / "inputs" / "sro_1696"
	return default if default.is_dir() else None


# ================
# title_plan
#
# (run, root) for one build environment. No named client: do not run
# (the caller prints the one skip line). A named client with no
# Media.pk2 fails the build instead of shipping a table-less release
# whose titles all print plain - vsroImportPlan's named-folder rule.
# ================
def title_plan(env=None, default_root=None):
	root = named_client_root(env, default_root)
	if root is None:
		return False, None
	if not (root / "Media.pk2").is_file():
		raise SystemExit(f"Titles: {root} names the later client but holds no Media.pk2; "
			f"restore that folder or unset {build_env.V1696_ROOT_ENV} (a release without the title table "
			"prints every title plain)")
	return True, root


# ================
# add_titles
#
# The stage build_alexandria_variant.py runs after the later layers:
# titles.txt into the variant's server textdata, where the server
# bundle's projection picks it up with the root's other tables. The
# skip path also reaps a stale titles.txt an earlier named build of a
# reused variant root left behind - the file is this stage's alone.
# Later-native, so there is no off switch and no marker to reap by.
# ================
def add_titles(native, out, env=None, default_root=None):
	with game_tree.variant_tree(native, out) as variant:
		return stage_titles(variant, env, default_root)


# ================
# stage_titles
# ================
def stage_titles(variant, env, default_root):
	run, root = title_plan(env, default_root)
	if not run:
		print("Titles: skipped (no later client named: SRO_V1696_ROOT is not set and inputs/sro_1696 "
			"is absent; titles print plain)", flush=True)
		variant_tables.remove_file(variant, TITLE_TABLE)
		variant_tables.remove_file(variant, TITLE_OPTIONS_TABLE)
		return {"enabled": False, "titles": 0, "options": 0}
	media = verify_media(root)
	body, count, unresolved = generate(media)
	variant.write(variant_tables.text_path(TITLE_TABLE), body)
	option_body, option_count = generate_options(media)
	variant.write(variant_tables.text_path(TITLE_OPTIONS_TABLE), option_body)
	print(f"Titles: wrote {count} titles to {TITLE_TABLE} ({len(unresolved)} unresolved SN codes left out)"
		f" and {option_count} title options to {TITLE_OPTIONS_TABLE}",
		flush=True)
	return {"enabled": True, "titles": count, "unresolved": len(unresolved), "options": option_count}


def main():
	parser = argparse.ArgumentParser(description="Cut titles.txt from the later client's Media.pk2 (#3502).")
	parser.add_argument("--media", required=True, help="the later client's Media.pk2")
	parser.add_argument("--out", required=True, help="titles.txt to write")
	parser.add_argument("--options-out", help="titleoptions.txt to write beside it")
	parser.add_argument("--check", action="store_true", help="fail when the written file differs")
	args = parser.parse_args()
	body, count, unresolved = generate(Path(args.media))
	option_body, option_count = (None, 0)
	if args.options_out:
		option_body, option_count = generate_options(Path(args.media))
	out = Path(args.out)
	if args.check:
		stale = not out.exists() or out.read_bytes() != body
		if args.options_out:
			options_out = Path(args.options_out)
			stale = stale or not options_out.exists() or options_out.read_bytes() != option_body
		if stale:
			print(f"title_import: {out} is stale; regenerate without --check")
			return 1
		print(f"title_import: {out} current ({count} titles, {option_count} title options)")
		return 0
	write_atomically(out, body)
	print(f"title_import: wrote {count} titles to {out}; {len(unresolved)} unresolved SN codes left out")
	if args.options_out:
		write_atomically(Path(args.options_out), option_body)
		print(f"title_import: wrote {option_count} title options to {args.options_out}")
	return 0
