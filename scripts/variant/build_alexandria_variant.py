"""
===========================================================================

build_alexandria_variant.py - stage 2 of Alexandria: a v1.150 + Alexandria game root

PORT-ONLY, NOT NATIVE. Off unless SRO_ALEXANDRIA is "1", "on" or "true".

The asset pipeline binds to one game root (paths.mjs, sro_paths.py), so the
safe way to build the city without touching the native extraction is a second
game root. This tool makes it, from three inputs:

	the native v1.150 client         its .pk2 archives, read in place
	                                 (sro_paths.GAME_ARCHIVE_ROOT)
	the stage 1 import               --imported-root, else the generated
	                                 tree's variant imports
	the VSRO client                  --vsro-root (Data.pk2 for the models)

The VSRO archives are hash-pinned (vsro_archive_pins.json, checked
before anything is read; a missing or changed archive fails the build,
#1745). The archives are the operator's own and are never committed.

into <variant root>/extracted/:

only the files the variant adds or changes, in the extracted layout
(<Archive>_extracted); the native files stay in the archives, and the
build reads the variant as that overlay over them (game_tree.py):

	Particles_extracted
		the VSRO effect files the native lacks.
	Music_mp3
		the VSRO tracks the city's areas name (area_music.py).
	Map_extracted
		the city's 36 regions with their ground-tile ids
		remapped where the VSRO catalog disagrees with the native one,
		plus tile2d.ifo / object.ifo merged (the native row wins; a VSRO row
		fills a native placeholder or a new id), the new tile textures, and
		the VSRO environment.ifo (a superset; see ENVIRONMENT_NOTE).
	Data_extracted
		every VSRO Data.pk2 file the native tree lacks
		(the city's buildings and their materials and textures), the city's
		navmesh, and navmesh/mapinfo.mfo with the city's bits set.

No native file is ever overwritten or changed: the archives are only
read, and a VSRO file is added only where no native file of that name
exists, except source-authored overview tiles covering imported regions.
A rerun with the same code, flags and sources over an untouched tree is
skipped (variant_stamp.py); --force rebuilds anyway. Below that, each
importer is a step of its own (variant_steps.py, #3993): it reruns only
when its own code, flags, sources or the tree the steps before it left
changed, and replays its recorded effect byte for byte otherwise.

Build the variant with its own generated tree:

	SRO_GAME_ROOT=<variant root> SRO_GENERATED_ROOT=<variant root>/.generated pnpm assets build full

===========================================================================
"""
import argparse
import json
import os
import shutil
from pathlib import Path

# The steps are functions of their own modules, called by the runner: no
# step runs code of this file, so its imports key none of them (#4251).
from core import action_deadline
from content import alexandria_map_tables
from content import alexandria_npcs
from content import area_music
from vsro import import_vsro_alexandria as stage1
from content import later_presentation
from content import pharaoh_temple as temple
from core import game_tree
from core import published_ids
from variant import variant_base
from variant import variant_files
from variant import variant_gates
from variant import variant_settle
from variant import variant_stamp
from variant import variant_steps
from core import build_progress
from core import extraction_lock
from core.build_parallelism import build_jobs
from core.atomic_write import write_atomically
from core.sro_paths import GAME_ARCHIVE_ROOT, GAME_ROOT
from variant.variant_files import link_file, log
from core import build_env

VARIANT_MANIFEST = ".opensro-alexandria-variant.json"
# The native navmesh table that names the regions the native tree holds.
NATIVE_MAPINFO = "Data/navmesh/mapinfo.mfo"
# Game-root files the build reads besides the archives: the doctor and the
# builders want the client and Particles.pk2 beside it.
LINKED_FILES = ("SRO_Client.exe", "Particles.pk2")
# environment.ifo: 45 native entries against the VSRO's 60. Keys 6 and 11
# differ between the clients, so the variant's regions that use them sky
# slightly differently from native v1.150; a binary merge would avoid that.
ENVIRONMENT_NOTE = "environment keys 6 and 11 differ from native in the variant"

# The shops' stock choice (#2846): unset, the Alexandria variant stocks
# each store with the goods one official source had active; on, the
# shop passes stock the port's own degree goods instead.
PORT_STOCK_FLAG = "SRO_ALEXANDRIA_PORT_STOCK"


#============================================================================
# Build
#============================================================================


# ================
# clear_content
#
# A build lays the variant's content down from nothing. The steps below
# only add (add_missing_files fills what the native tree lacks), so over
# last release's tree a file the sources dropped would never leave (ops
# #368 review, 2026-11-16). The build state beside the tree
# (.state: the settle ledger, the asset caches) and the generated tree
# stay: settle gives each file whose bytes come back the same its old time
# (variant_settle.py), so the caches downstream still hit.
# ================
def clear_content(variant, native):
	out = variant / "extracted"
	if out.resolve() == Path(native).resolve() or Path(native).resolve() in out.resolve().parents:
		raise SystemExit(f"{out} is inside the native client; refusing to clear it")
	if out.is_dir():
		shutil.rmtree(out)
	for name in (VARIANT_MANIFEST,) + LINKED_FILES:
		(variant / name).unlink(missing_ok=True)
	return out


# ================
# build_variant
# ================
def build_variant(vsro_root, native, variant, imported_root=None, force=False, explain=False, control=None):
	"""
	Make the variant's extracted/ tree; returns its manifest. explain only
	prints which steps a build would rerun and why, and changes nothing.
	control (BuildControl) carries the action budget, the step to stop
	after, whether a checkpoint must be resumed and the step to profile.
	"""
	control = control or BuildControl()
	imported = Path(imported_root) if imported_root else stage1.default_output_root(stage1.OUTPUT_FOLDER)
	# Stage 1 of this build hashed these archives minutes ago (#3590); an
	# unchanged file with today's pinned digest is not hashed again.
	stage1.admit_verified_archives(imported)
	stage1.require_vsro_pin(vsro_root, stage1.ARCHIVE_NAMES)
	stage_manifest = json.loads((imported / stage1.MANIFEST_NAME).read_text(encoding="utf-8"))
	regions = [(r["sectorX"], r["sectorY"]) for r in stage_manifest["regions"]]

	# The v1.696 client's folders, shared by the avatar pass, the world
	# layers and the music: a root without its archives has no layers.
	from avatars.mall_avatar_import import add_avatars, add_source, avatars_zip, source_pins, v1696_root, V1696_SOURCE, AVATARS_SOURCE
	v1696 = v1696_root()
	later = v1696
	if later is not None and not all((later / f"{name}.pk2").is_file() for name in ("Map", "Data", "Media", "Particles")):
		log(f"world layers: {later} lacks the v1.696 archives; no seasonal layers")
		later = None
	avatars = avatars_zip()

	# Every importer is a step (variant_steps.py, #3993): it reruns only
	# when its own code, flags, sources or the tree the steps before it
	# left changed, and replays its recorded effect otherwise. The order
	# is load-bearing exactly as this sequence always was.
	from cap110.cap110_item_import import add_items
	from content.nasrun_import import add_nasrun, add_nasrun_skills
	from content.pet_import import add_all_sources
	from cap110.cap110_skill_import import add_skills, add_skill_effects
	from cap110.cap110_monsters import add_monsters
	from cap110.cap110_rewards import add_rewards
	from variant import variant_later_layers
	from content.title_import import add_titles
	from content.achievement_import import add_achievements
	from content.roc_import import add_roc
	from content import bandit_fortress_import
	from content import hotan_fortress_import
	from content import honor_items
	from cap110.cap110_quest_layers import add_quest_layers
	from content.alexandria_npc_services import add_services
	from content.world_layer_import import add_layers
	from content import later_mall_goods
	from vsro import import_vsro_item_glow

	# The tree every step writes; a fresh build clears it below, once the
	# journal has been read.
	out = variant / "extracted"
	runner = variant_steps.Runner(
		variant, variant_stamp.source_roots(native, imported, vsro_root, variant, os.environ)
	)
	runner.budget, runner.stop_after, runner.profile = control.budget, control.step, control.profile
	got: dict = {}
	runner.register(
		"base", variant_base.build_base, (vsro_root, native, imported, out, regions, stage_manifest),
		roots=(native, imported, vsro_root)
	)
	runner.register("gates", variant_gates.add_gates, (vsro_root, native, out,))
	runner.register("temple", temple.add_temple, (vsro_root, native, out,))
	# The map step adds to textdataname.txt on top of the gates' texts.
	runner.register(
		"map", alexandria_map_tables.add_map, (vsro_root, native, out, regions), later=lambda: (got["gates"][1]["text"],)
	)
	runner.register("npcs", alexandria_npcs.add_npcs, (vsro_root, native, out, regions))
	# Imported equipment is independently optional; its off path also removes
	# a shard from a previous on build so a reused variant cannot retain it.
	runner.register("items", add_items, (vsro_root, native, out,))
	# The mall avatars append their own shard to the manifest the item
	# import just wrote, so they must follow it.
	runner.register("avatars", add_avatars, (vsro_root, native, out,))
	# The v1.696 client's avatars the VSRO client lacks (SRO_V1696_ROOT,
	# pinned by v1696_archive_pins.json). Unset removes a previous import.
	runner.register("avatars-v1696", add_source, (v1696, native, out, V1696_SOURCE,), roots=(v1696,) if v1696 else ())
	# The v2.355 export's avatars from the pinned archive (SRO_AVATARS_ZIP,
	# #3254): without it the build is byte-identical and a previous
	# import is removed.
	runner.register("avatars-archive", add_source, (avatars, native, out, AVATARS_SOURCE,), roots=(avatars,) if avatars else ())
	# The Devil's Spirit (Nasrun) rows, inert (SRO_NASRUN, #3348): after the
	# avatars, whose shards and identities they keep clear of.
	runner.register("nasrun", add_nasrun, (vsro_root, native, out,))
	# The later clients' pets follow the avatars: their COS rows and
	# summon scrolls append their own shards to the same manifests. The
	# v1.696 pass and the pinned-archive pass read their sources from the
	# environment and skip cleanly while those are not on the machine.
	runner.register("pets", add_all_sources, (vsro_root, native, out,))
	runner.register("skills", add_skills, (vsro_root, native, out,))
	runner.register("skill-effects", add_skill_effects, (vsro_root, native, out,))
	# The skills a worn Devil's Spirit lends (SRO_NASRUN, #3456): after
	# the skill tier, which rewrites the skill manifest from the native
	# one, and before the monsters, whose skill ids keep clear of them.
	runner.register("nasrun-skills", add_nasrun_skills, (vsro_root, native, out,))
	runner.register("monsters", add_monsters, (vsro_root, native, out,))
	# The monsters' own database rewards follow the population they describe.
	runner.register("rewards", add_rewards, (vsro_root, native, out,))
	# The later sources' optional layers, in their load-bearing order
	# (variant_later_layers.py owns the order and the manifest keys).
	# Each layer is its own step, so a change to one reruns that layer
	# alone: as one step, any layer's change reran all of them, 380-445 s
	# in r204j/r204l (#4337 item 11).
	for key, add in variant_later_layers.LATER_LAYERS:
		runner.register(variant_later_layers.step_name(key), add,
			variant_later_layers.layer_arguments(key, vsro_root, native, out))
	# The later client's character title table (#3502): later-native,
	# no switch, so it is a stage here rather than a layer - titles.txt
	# joins the variant's server textdata after the layers merged
	# theirs, and the server bundle's projection copies it with the
	# root's other tables. A tree naming no later client prints one
	# skip line; a tree naming one that cannot produce the table
	# fails inside title_import.
	runner.register("titles", add_titles, (native, out,))
	# The later client's achievement tables (#3502 slice C): later-native
	# like the titles above, so a stage here rather than a layer -
	# achievements.txt joins the variant's server textdata after the
	# title cut, and the server bundle's projection copies it with the
	# root's other tables.
	runner.register("achievements", add_achievements, (native, out,))
	# The Roc range's kinds (SRO_ROC, #3399): after every later layer,
	# so their identities allocate above all of the layers' rows.
	runner.register("roc", add_roc, (vsro_root, native, out,))
	# The two siege fortresses the v1.188 client authored and v1.150 never
	# placed (#3886): after Roc, in a fixed order, so their structures
	# allocate above every row before. The Bandit fortress is shipped
	# content, imported unconditionally (#3586); Hotan keeps its switch
	# (SRO_FORT_HOTAN).
	runner.register("fortress-bandit", bandit_fortress_import.add, (vsro_root, native, out,))
	runner.register("fortress-hotan", hotan_fortress_import.add, (vsro_root, native, out,))
	# The honor line the client authored and never shipped (SRO_HONOR_GOODS,
	# #3548): after every other item import, whose identities it keeps
	# clear of, and before the shops that sell it.
	runner.register("honor-goods", honor_items.add_honor_items, (native, out,))
	# The Blue Berserk imports follow their own switches (cap110_quest_layers.py owns the order).
	runner.register("quest-layers", add_quest_layers, (vsro_root, native, out,))
	runner.register(
		"services", add_services, (vsro_root, native, out, port_stock_enabled()),
		later=lambda: (got["honor-goods"]["enabled"],)
	)
	# The v1.696 mall goods whose items the tree now holds (later-native,
	# no switch): after every item, pet and layer import, so it sees all
	# of their rows. Without the v1.696 client a previous listing is removed.
	runner.register("later-mall", later_mall_goods.add_goods, (v1696, native, out,), roots=(v1696,) if v1696 else ())
	# The later client's seasonal town decoration (Halloween and the other
	# event layers), into the object catalog and region files written above.
	# Without the v1.696 archives a previous import is removed.
	runner.register(
		"world-layers", add_layers, (later, native, out, source_pins(V1696_SOURCE) if later else None),
		roots=(later,) if later else ()
	)
	# Music last: its areas are those of every region the steps above left
	# in the tree, stage 1's, the temple's and each later layer's (#3546).
	runner.register("music", area_music.add_music, (vsro_root, native, out, later,), roots=(later,) if later else ())
	runner.register(
		"environment", variant_files.lay_vsro_file, (vsro_root, "Map", "environment.ifo", native, out)
	)
	# The effect programs, stage objects, sounds and sound rules every
	# imported skill and kind names (#4730): after every step that writes
	# skilleffect.txt, from the v1.696 client first and VSRO second.
	runner.register(
		"presentation", later_presentation.add_presentation,
		(native, out, ((later, source_pins(V1696_SOURCE) if later else None), (vsro_root, None))),
		roots=(later,) if later else ()
	)
	# The later client's item glow tables (port-only, #5077): the asset
	# build reads them from this tree's extracted/, so the import runs
	# here instead of by hand against the native tree only. No step
	# reads them, so the step goes last: an existing tree's recorded
	# steps all still match, and only this one runs.
	runner.register("item-glow", import_vsro_item_glow.add_item_glow, (vsro_root, out))

	control.budget.arm("start")
	runner.load({
		"native": str(Path(native).resolve()),
		"imported": str(Path(imported).resolve()),
		"vsro": str(Path(vsro_root).resolve()),
		"variant": str(Path(variant).resolve()),
	})
	if runner.moved_arguments and not force:
		# A journal recorded for other arguments is a moved input, not a
		# fresh tree: name what moved and stop before anything is
		# cleared (#5187). --force is the operator saying the new
		# arguments are the build they want.
		moved = "; ".join(f"{name}: {was} -> {now}" for name, was, now in runner.moved_arguments)
		raise SystemExit(
			f"the journal of {variant} was recorded for other arguments ({moved}); refusing to lay "
			"the variant down from nothing over them - pass --force to rebuild from nothing"
		)
	if control.resume and not runner.resumed:
		raise SystemExit(f"--resume: {variant} holds no checkpoint of a stopped build with these arguments")
	if explain:
		log_verdicts(runner)
		control.budget.disarm()
		return None
	runner.begin(force)
	control.budget.disarm()
	if runner.fresh:
		# A build with no usable journal lays the variant down from
		# nothing, as it always did.
		clear_content(variant, native)
	out.mkdir(parents=True, exist_ok=True)
	link_client_files(native, variant)

	def take(name):
		return runner.result(runner.index(name))

	got["base"] = take("base")
	got["gates"] = take("gates")
	gate_tables = got["gates"][1]
	with game_tree.variant_tree(native, out) as tree:
		native_regions = stage1.mfo_regions(tree.native.read(NATIVE_MAPINFO))
	stranded = stage1.gates_without_terrain(gate_tables["teleportdata.txt"], variant_gates.GATE_CODES,
		set(regions) | native_regions)
	if stranded:
		raise SystemExit(f"gates {', '.join(stranded)} stand on regions stage 1 did not import; rerun stage 1")
	got["temple"] = take("temple")
	got["map"] = take("map")
	got["npcs"] = take("npcs")
	got["items"] = take("items")
	got["avatars"] = take("avatars")
	got["avatars-v1696"] = take("avatars-v1696")
	got["avatars-archive"] = take("avatars-archive")
	got["nasrun"] = take("nasrun")
	got["pets"] = take("pets")
	got["skills"] = take("skills")
	got["skill-effects"] = take("skill-effects")
	got["nasrun-skills"] = take("nasrun-skills")
	got["monsters"] = take("monsters")
	got["rewards"] = take("rewards")
	got["later-layers"] = {key: take(variant_later_layers.step_name(key)) for key, _ in variant_later_layers.LATER_LAYERS}
	got["titles"] = take("titles")
	got["roc"] = take("roc")
	got["fortress-bandit"] = take("fortress-bandit")
	got["fortress-hotan"] = take("fortress-hotan")
	got["honor-goods"] = take("honor-goods")
	got["quest-layers"] = take("quest-layers")
	got["services"] = take("services")
	got["later-mall"] = take("later-mall")
	got["world-layers"] = take("world-layers")
	got["music"] = take("music")
	got["environment"] = take("environment")
	got["presentation"] = take("presentation")
	got["item-glow"] = take("item-glow")

	base = got["base"]
	manifest = {
		"fieldMonsters": got["monsters"],
		"monsterRewards": got["rewards"],
		**got["later-layers"],
		"worldLayers": got["world-layers"],
		**got["quest-layers"],
		"format": "opensro-alexandria-variant-v1",
		"portOnly": True,
		"regions": stage_manifest["regions"],
		"tileRemap": base["tileRemap"],
		"tileTextureClashes": base["tileTextureClashes"],
		"mapFilesAdded": base["mapFilesAdded"],
		"dataFilesAdded": base["dataFilesAdded"],
		"particleFilesAdded": base["particleFilesAdded"],
		"gates": got["gates"][0],
		"map": got["map"],
		"music": got["music"],
		"npcs": got["npcs"],
		"npcServices": got["services"],
		"honorGoods": got["honor-goods"],
		"weapons": got["items"],
		"mallAvatars": got["avatars"],
		"mallAvatarsV1696": got["avatars-v1696"],
		"mallAvatarsArchive": got["avatars-archive"],
		"laterMallGoods": {key: value for key, value in got["later-mall"].items() if key != "packages"},
		"nasrun": got["nasrun"],
		"nasrunSkills": got["nasrun-skills"],
		"roc": got["roc"],
		"titles": got["titles"],
		"pets": got["pets"]["pets"],
		"petsV1696": got["pets"]["petsV1696"],
		"petsArchive": got["pets"]["petsArchive"],
		"petsInferred": got["pets"]["petsInferred"],
		"skills": got["skills"],
		"skillEffects": got["skill-effects"],
		"itemGlow": got["item-glow"],
		"note": ENVIRONMENT_NOTE
	}
	# Absent while nothing was imported, so an off manifest stays byte-for-byte.
	presentation = got["presentation"]
	if presentation.get("rows") or presentation.get("soundRules") or presentation.get("files"):
		manifest["presentation"] = presentation
	pharaoh_temple = got["temple"]
	if pharaoh_temple["enabled"]:
		# Absent while off, so an off manifest is what it was before the temple.
		manifest["pharaohTemple"] = pharaoh_temple
	# Absent while off, as the temple: an off manifest stays byte-for-byte.
	bandit_fortress = got["fortress-bandit"]
	if bandit_fortress["enabled"]:
		manifest["banditFortress"] = bandit_fortress
	hotan_fortress = got["fortress-hotan"]
	if hotan_fortress["enabled"]:
		manifest["hotanFortress"] = hotan_fortress
	# Items, characters and teleport buildings share one id space and the
	# client keeps one object per id: a fox pet whose id a gears stone also
	# held spawned as a ground item and disconnected players (#3994).
	with game_tree.variant_tree(native, out) as tree:
		shared = published_ids.shared_objects(tree)
		moved = published_ids.moved_objects(tree)
	if shared:
		sample = ", ".join(f"{identity} {'/'.join(codes)}" for identity, codes in sorted(shared.items())[:5])
		raise ValueError(f"{len(shared)} object ids are held by two rows: {sample}")
	# A released object keeps its id whichever importer numbered it: a
	# player's records name it by id (#4019).
	if moved:
		sample = ", ".join(f"{code} {pinned}->{built}" for code, (pinned, built) in sorted(moved.items())[:5])
		raise ValueError(f"{len(moved)} released object ids moved: {sample}")
	write_atomically(variant / VARIANT_MANIFEST, (json.dumps(manifest, indent=2) + "\n").encode("utf-8"))
	# The journal lands only with the manifest it describes: a build that
	# died anywhere above leaves the previous journal (and its tree) the
	# record, so the next build replays or reruns from it.
	control.budget.arm("finish")
	runner.finish()
	control.budget.disarm()
	return manifest


# ================
# log_verdicts
# ================
def log_verdicts(runner):
	"""Each step's verdict as the next build would reach it (--explain)."""
	for name, verdict in runner.explain():
		log(f"step {name}: {verdict}")


# ================
# link_client_files
#
# The v1.150 client files the variant shares with the native root, linked
# where the variant lacks them; refused when the native root lacks one.
# ================
def link_client_files(native, variant):
	sources = [native / name for name in LINKED_FILES]
	missing = [source for source in sources if not source.is_file()]
	if missing:
		raise SystemExit(f"{missing[0]} is missing; the variant needs the v1.150 client files")
	for source in [source for source in sources if not (variant / source.name).exists()]:
		link_file(source, variant / source.name)


# ================
# BuildControl
#
# How one invocation drives the steps (main's --budget, --step, --resume
# and --profile-phase): a budget each action must keep, the step to stop
# after, whether a stopped build's checkpoint must be there to resume,
# and the step (or "start") to profile.
# ================
class BuildControl:
	def __init__(self, budget=None, step=None, resume=False, profile=None):
		self.budget = budget or build_progress.Budget(None)
		self.step, self.resume, self.profile = step, resume, profile


# ================
# port_stock_enabled
#
# The shops' stock choice (#2846), from SRO_ALEXANDRIA_PORT_STOCK: off -
# the default, and the value every official build has - asks the shop
# passes for each store's official stock; on asks for the port's own
# degree goods.
# ================
def control_of(args) -> BuildControl:
	budget = getattr(args, "_budget", None)
	if budget is None:
		budget = build_progress.Budget(args.budget)
		args._budget = budget
	return BuildControl(budget, args.step, args.resume, args.profile_phase)


def port_stock_enabled(environ=None):
	return build_env.switch(PORT_STOCK_FLAG, environ)


# ================
# stamped_build
#
# The build behind the stamp: skipped when the stamp says nothing moved,
# else built, settled and stamped. Each part is a named, timed phase.
# Returns the manifest, or None when skipped.
# ================
def stamped_build(args, vsro_root, imported, variant):
	phases = build_progress.Phases("variant")
	control = control_of(args)
	# Same code, flags and sources as the last successful build of this
	# tree, and the tree untouched since: nothing to do (variant_stamp.py).
	phases.enter("inputs")
	control.budget.arm("inputs")
	inputs = variant_stamp.read_inputs(GAME_ARCHIVE_ROOT, imported, vsro_root, variant)
	stale = ["--force"] if args.force else variant_stamp.stale_parts(variant, inputs, (VARIANT_MANIFEST,) + LINKED_FILES)
	control.budget.disarm()
	phases.done()
	if not stale:
		log(f"unchanged since the last build of {variant}; skipped (pass --force to rebuild)")
		return None
	# A build over nothing stops here, before the stamp is cleared: with
	# SRO_GAME_ROOT lost the game root resolves beside the checkout,
	# whose archives are not there, and the rebuild would clear a
	# finished tree to build over the empty place (#5187).
	missing = [name for name in game_tree.GAME_ARCHIVES if not (GAME_ROOT / f"{name}{game_tree.ARCHIVE_SUFFIX}").is_file()]
	if missing:
		raise SystemExit(
			f"the game root {GAME_ROOT} lacks {missing[0]}{game_tree.ARCHIVE_SUFFIX}; "
			"set SRO_GAME_ROOT to the folder holding the v1.150 client"
		)
	log(f"rebuilding: {', '.join(stale[:8])}{' ...' if len(stale) > 8 else ''}")
	variant_stamp.clear_stamp(variant)
	phases.enter("steps")
	try:
		manifest = build_variant(vsro_root, GAME_ARCHIVE_ROOT, variant, args.imported_root, force=args.force, control=control)
	except variant_steps.StepReached as reached:
		phases.done()
		log(f"stopped after step {reached} as --step asked; the next build resumes after it")
		return None
	# Files the rebuild left byte-identical get their old mtime back, so the
	# asset build's (size, mtime) caches still hit (variant_settle.py).
	phases.enter("settle")
	# The runner's finish settled every path its steps, replays, repairs
	# and rollbacks moved. A second pass runs only when the directory check
	# finds a folder that moved since (a write outside the runner).
	moved = variant_settle.quick_difference(variant)
	if moved is None:
		log("settle: the runner's ledger covers the tree")
	else:
		settled = variant_settle.settle(variant, build_jobs(), changed=())
		log(f"settle ({moved}): {settled['files']} files in {settled['folders']} folders settled, "
			f"{settled['restored']} unchanged kept their time, {settled['changed']} changed, {settled['unread']} matched unread")
	# Stamped with what the build read before it started; a source that
	# moved under it leaves no stamp, so the next run rebuilds.
	phases.enter("stamp")
	moved = variant_stamp.differences(inputs, variant_stamp.read_inputs(GAME_ARCHIVE_ROOT, imported, vsro_root, variant))
	if moved:
		log(f"not stamped: {', '.join(moved)} changed during the build")
	else:
		variant_stamp.write_stamp(variant, inputs)
	phases.done()
	return manifest


# ================
# locked_build
#
# The stamped build under the extraction lock: the outdoor builder reads
# <variant>/extracted under the same lock, so it never sees a
# half-rebuilt tree (#4337, PM point 1). Every second of the build sits
# inside a named span, and a long one says it is alive (#4337, blind
# spots B3/B4).
# ================
def locked_build(args, vsro_root, imported, variant):
	with extraction_lock.hold_extraction(variant / "extracted", "variant build"), build_progress.Heartbeat():
		return stamped_build(args, vsro_root, imported, variant)


# ================
# interruption
#
# What an interrupted build leaves with: the interrupt itself, or the
# budget's exit when the budget fired it. The budget named the action
# and its phase as it fired; the step's transaction was discarded on the
# way out.
# ================
def interruption(args, interrupt: KeyboardInterrupt) -> BaseException:
	if not control_of(args).budget.expired:
		return interrupt
	return SystemExit(build_progress.BUDGET_EXIT)


# ================
# main
# ================
def main():
	parser = argparse.ArgumentParser(description="Build the v1.150 + Alexandria game root (port-only, not native).")
	parser.add_argument("--vsro-root", default=build_env.setting(build_env.VSRO_ROOT_ENV) or None, help="VSRO client folder")
	parser.add_argument("--variant-root", required=True, help="the new game root to create")
	parser.add_argument("--imported-root", type=Path, help="isolated stage-1 import instead of the default stage-1 import folder")
	parser.add_argument("--force", action="store_true", help="rebuild even when the stamp says nothing changed")
	parser.add_argument(
		"--explain", action="store_true",
		help="print which steps a build would rerun and which key part moved; builds nothing (seconds)"
	)
	parser.add_argument(
		"--action-deadline", type=float, default=None, metavar="SECONDS",
		help="stop the build when one step runs longer (performance smokes: 5); default none, or "
		"SRO_ACTION_DEADLINE_S; a cold rehearsal passes its own longer value (action_deadline.py)"
	)
	parser.add_argument("--budget", type=float, help="seconds each action (start, a step, finish) may take; one that overruns stops the build")
	parser.add_argument("--step", help="stop once this step is committed; the next build resumes after it")
	parser.add_argument("--resume", action="store_true", help="refuse unless a stopped build's checkpoint is there to resume")
	parser.add_argument("--profile-phase", help="profile one step by name and print where its time went")
	args = parser.parse_args()
	action_deadline.configure(args.action_deadline)
	if not stage1.flag_enabled():
		raise SystemExit(f"{stage1.FLAG_ENV} is not on. Alexandria is port-only, not native.")
	if not args.vsro_root:
		raise SystemExit(f"Pass --vsro-root or set {build_env.VSRO_ROOT_ENV}.")
	variant = Path(args.variant_root).resolve()
	if variant == GAME_ARCHIVE_ROOT.resolve():
		raise SystemExit("The variant root must be a different folder from the native client.")
	vsro_root = Path(args.vsro_root)
	imported = Path(args.imported_root) if args.imported_root else stage1.default_output_root(stage1.OUTPUT_FOLDER)
	if args.explain:
		build_variant(vsro_root, GAME_ARCHIVE_ROOT, variant, args.imported_root, explain=True, control=control_of(args))
		return
	try:
		manifest = locked_build(args, vsro_root, imported, variant)
	except KeyboardInterrupt as interrupt:
		raise interruption(args, interrupt)
	if manifest is None:
		return
	log(f"tile remap {manifest['tileRemap']}, {manifest['mapFilesAdded']} map files, {manifest['dataFilesAdded']} data files")
	log(f"Next: SRO_GAME_ROOT={variant} SRO_GENERATED_ROOT={variant / '.generated'} pnpm assets build full")


if __name__ == "__main__":
	main()
