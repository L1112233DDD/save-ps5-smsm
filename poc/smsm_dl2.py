"""Save PS5 SMSM - Dying Light 2 weapon editor (save_main_*.sav).

The save is gzip-compressed (PS4/PS5/PC). Every inventory item is stored as

    "SGDs" 01 00 00 00 [u32 block = len + 22] [8 bytes] 04 00 00 00 00 00 00 00
    [u32 value] [u16 len] [len bytes: item ID, NUL padded] "SGDs" ...

A weapon is swapped by writing another item ID into the same slot, padded with
NULs (the slot size never changes, so nothing else in the file moves). This is
the same method the open-source DL2 save editors use (Marcel-TO/DL2_Save_Editor,
MIT; zCaazual/DL2-save-editor).

    python -m poc.smsm_dl2 inspect <save_main_0.sav>
    python -m poc.smsm_dl2 apply <save_main_0.sav> <output.sav> <swaps.json>

swaps.json: [{"from": "wpn_1hs_mach_b_fpp_r24", "to": "wpn_15hs_b_fpp_r24"}, ...]
(every copy of "from" in the save - bag, stash, quick slots - becomes "to")
or {"swaps": [...], "amounts": {"Craft_Scrap": 999, "Medkit_Small": 20}}
(amounts: every copy of the item - bag and stash - gets the new amount, 1..9999)
and "adds": [{"id": new item, "like": an item of the same kind the player has}] (copied into the stash)
and "trees": ["parkour", "combat"] raises those skill trees to level 25 (all skill points)
"""
import gzip
import json
import re
import struct
import sys
from pathlib import Path

MARK = b"SGDs"
ID_CHARS = re.compile(rb"^[A-Za-z][A-Za-z0-9_]*\x00*$")
WEAPON = re.compile(r"^(?:wpn_|Firearm_|Weapon_Firearm_|firearm_)", re.I)


def load(path):
    """Return (raw bytes, was gzip)."""
    data = Path(path).read_bytes()
    if data[:2] == b"\x1f\x8b":
        return gzip.decompress(data), True
    return data, False


def save(path, raw, compressed):
    data = gzip.compress(raw, compresslevel=6, mtime=0) if compressed else raw
    Path(path).write_bytes(data)


def items(raw):
    """Every inventory item slot: offset of the ID, slot size and the ID."""
    found = []
    position = 0
    while True:
        end = raw.find(MARK, position)
        if end < 0:
            break
        position = end + 4
        # Walk back over the ID (and its NUL padding) to its u16 length field.
        start = end
        while start > 0 and (raw[start - 1] == 0 or 48 <= raw[start - 1] <= 57
                             or 65 <= raw[start - 1] <= 90 or 97 <= raw[start - 1] <= 122
                             or raw[start - 1] == 95):
            start -= 1
        # The walk may have eaten the length bytes' zero high byte; find the real start.
        for begin in range(start, min(end, start + 4)):
            if begin < 34:
                continue
            size = struct.unpack_from("<H", raw, begin - 2)[0]
            if size != end - begin or size < 3:
                continue
            if raw[begin - 34:begin - 30] != MARK:
                continue
            if struct.unpack_from("<I", raw, begin - 26)[0] != size + 22:
                continue
            if struct.unpack_from("<I", raw, begin - 14)[0] != 4:
                continue
            text = raw[begin:end]
            if not ID_CHARS.match(text):
                continue
            found.append({"offset": begin, "slot": size, "id": text.rstrip(b"\x00").decode("ascii")})
            break
    return found


def weapons(raw):
    return [item for item in items(raw) if WEAPON.match(item["id"])]


def owned(raw):
    """The player's weapons, one row per weapon ID: how many copies and the smallest slot."""
    rows = {}
    for item in weapons(raw):
        row = rows.setdefault(item["id"], {"id": item["id"], "count": 0, "slot": item["slot"]})
        row["count"] += 1
        row["slot"] = min(row["slot"], item["slot"])
    return sorted(rows.values(), key=lambda row: row["id"])


STACK = re.compile(r"^(?:Craft_|KeyCraft_|Plant_|Valuable_|Medkit_|Potion_|Throwable_|Bullet_|UV_Flare|"
                   r"Remote_Explosive|LockpickItem)", re.I)
RECORD = re.compile(rb"SGDs\x01\x00\x00\x00")
MAX_AMOUNT = 9999


def stack_records(raw):
    """Item records that hold an amount (materials, ammo, medkits...).

    Each item is a type-12 record: "SGDs" 01 00 00 00 [u32 size] [u64 own pointer] [u32 12] [u32 0]
    ... [u64 pointer to the ID string record] ... and it ends with
    [u16 level] [u16 seed] [u32 amount] [f32 durability] [9 zero bytes].
    The ID string record is a type-4 record: ... [u32 hash] [u16 len] [ID].
    """
    names, records = {}, []
    for match in RECORD.finditer(raw):
        at = match.start()
        if at + 34 > len(raw):
            continue
        size, pointer, kind = struct.unpack_from("<IQI", raw, at + 8)
        if kind == 4:
            length = struct.unpack_from("<H", raw, at + 32)[0]
            text = raw[at + 34:at + 34 + length].rstrip(b"\x00")
            if ID_CHARS.match(text):
                names[pointer] = text.decode("ascii")
        elif kind == 12 and size >= 72:
            end = at + 12 + size
            if raw[end:end + 4] != MARK or raw[end - 9:end] != bytes(9):
                continue
            records.append((at, end, struct.unpack_from("<Q", raw, at + 31)[0]))
    found = []
    for at, end, id_pointer in records:
        name = names.get(id_pointer)
        if not name or not STACK.match(name):
            continue
        amount = struct.unpack_from("<I", raw, end - 17)[0]
        if 1 <= amount <= 100000:
            found.append({"id": name, "offset": end - 17, "amount": amount})
    return found


def stacks(raw):
    """One row per item ID: the biggest amount and how many copies (bag + stash)."""
    rows = {}
    for record in stack_records(raw):
        row = rows.setdefault(record["id"], {"id": record["id"], "amount": 0, "count": 0})
        row["amount"] = max(row["amount"], record["amount"])
        row["count"] += 1
    return sorted(rows.values(), key=lambda row: row["id"])


def set_amounts(raw, amounts):
    """amounts: {item ID: new amount}. Every copy of the item (bag and stash) gets the new amount."""
    records = stack_records(raw)
    out = bytearray(raw)
    done = {}
    for item_id, value in amounts.items():
        value = int(value)
        if not 1 <= value <= MAX_AMOUNT:
            raise ValueError(f"amount out of range for {item_id}: {value}")
        targets = [record for record in records if record["id"] == item_id]
        if not targets:
            raise ValueError(f"item not in the save: {item_id}")
        for record in targets:
            struct.pack_into("<I", out, record["offset"], value)
        done[item_id] = len(targets)
    return bytes(out), done


# Skill trees: the parkour ("Traversal") and combat progression buckets. Each is a type-1 record:
# "SGDs" 01 00 00 00 [u32 size = 34 + len] [u64 pointer] [u32 1] [u32 0] [u32 bucket type] [u16 len] [name]
# [u32 level] [u32 XP] [u32 0]. Every level gives one skill point, so the top level gives the whole tree.
TREES = {"parkour": b"Traversal", "combat": b"Combat"}
TOP_LEVEL = 25
TOP_XP = {"parkour": 373625, "combat": 361839}  # XP of a level-25 save


def trees(raw):
    found = {}
    for key, name in TREES.items():
        tag = struct.pack("<H", len(name)) + name
        for match in re.finditer(re.escape(tag), raw):
            at = match.start() - 32
            if at < 0 or raw[at:at + 8] != b"SGDs\x01\x00\x00\x00":
                continue
            size, _pointer, kind, zero = struct.unpack_from("<IQII", raw, at + 8)
            end = match.end()
            if kind != 1 or zero != 0 or size != 34 + len(name) or raw[end + 12:end + 16] != MARK:
                continue
            level, xp = struct.unpack_from("<II", raw, end)
            if 0 <= level <= 100:
                found[key] = {"level": level, "xp": xp, "offset": end}
                break
    return found


def max_trees(raw, keys):
    """Raise the chosen trees to the top level (never lowers anything)."""
    found = trees(raw)
    out = bytearray(raw)
    done = {}
    for key in keys:
        if key not in found:
            raise ValueError(f"skill tree not in the save: {key}")
        tree = found[key]
        struct.pack_into("<II", out, tree["offset"], max(tree["level"], TOP_LEVEL), max(tree["xp"], TOP_XP[key]))
        done[f"tree:{key}"] = 1
    return bytes(out), done


OUTFIT = re.compile(r"^(?:Outfitset_|outfit_|EasterEgg_Outfitset_|Event_(?:WinterEvent|BloodyAnniversary)_(?:Mask|Hat)_)", re.I)


def outfits(raw):
    """Outfit pieces the player has (one row per ID)."""
    return sorted({item["id"] for item in items(raw) if OUTFIT.match(item["id"])})


def apply(raw, swaps):
    """Swap weapons: every copy of "from" (bag, stash, quick slots) becomes "to".

    swaps: [{"from": old ID, "to": new ID}]. The new ID must fit every slot it goes into.
    """
    found = weapons(raw)
    out = bytearray(raw)
    done = {}
    for swap in swaps:
        old_id, new_id = str(swap["from"]), str(swap["to"])
        if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*", new_id) or not WEAPON.match(new_id):
            raise ValueError(f"invalid weapon ID: {new_id}")
        targets = [item for item in found if item["id"] == old_id]
        if not targets:
            raise ValueError(f"weapon not in the save: {old_id}")
        encoded = new_id.encode("ascii")
        for item in targets:
            if len(encoded) > item["slot"]:
                raise ValueError(f"{new_id} does not fit in the slot of {old_id}")
            out[item["offset"]:item["offset"] + item["slot"]] = encoded + b"\x00" * (item["slot"] - len(encoded))
        done[old_id] = len(targets)
    return bytes(out), done


def _skills(raw):
    """Learned skill names, or None when the save's skills can't be read (the skills section is then off)."""
    try:
        from poc.smsm_dl2_inv import learned_skills
        return learned_skills(raw)
    except Exception:
        return None


def _extras(raw):
    try:
        from poc.smsm_dl2_inv import extras
        return extras(raw)
    except Exception:
        return None


def main(argv):
    if len(argv) >= 2 and argv[0] == "inspect":
        raw, compressed = load(argv[1])
        print(json.dumps({"compressed": compressed, "size": len(raw), "weapons": owned(raw), "items": stacks(raw),
                          "trees": {key: {"level": tree["level"]} for key, tree in trees(raw).items()},
                          "outfits": outfits(raw), "skills": _skills(raw), "extras": _extras(raw)}))
        return 0
    if len(argv) == 4 and argv[0] == "apply":
        raw, compressed = load(argv[1])
        request = json.loads(Path(argv[3]).read_text(encoding="utf-8"))
        if isinstance(request, list):
            request = {"swaps": request}
        changed, done = raw, {}
        if request.get("swaps"):
            changed, done = apply(changed, request["swaps"])
        if request.get("amounts"):
            changed, amounts = set_amounts(changed, request["amounts"])
            done.update(amounts)
        if request.get("adds"):
            from poc.smsm_dl2_inv import add_items
            changed, added = add_items(changed, request["adds"])
            done.update(added)
        if request.get("skills"):
            from poc.smsm_dl2_inv import learn_skills
            changed, learned = learn_skills(changed, [str(name) for name in request["skills"]])
            done.update(learned)
        if request.get("cash") is not None or request.get("vitals") or request.get("tough"):
            from poc.smsm_dl2_inv import set_extras
            changed, more = set_extras(changed, cash=request.get("cash"), vitals=request.get("vitals"), tough=bool(request.get("tough")))
            done.update(more)
        if request.get("trees"):
            changed, raised = max_trees(changed, [str(key) for key in request["trees"]])
            done.update(raised)
        save(argv[2], changed, compressed)
        check, _ = load(argv[2])
        if check != changed:
            raise SystemExit("write check failed")
        print(json.dumps({"ok": True, "changed": done}))
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except Exception as error:  # one line for the app to show
        print(json.dumps({"error": str(error)}))
        sys.exit(1)
