"""Save PS5 SMSM - Dying Light (1) save editor (save_coop_*.sav, gzip).

    python -m poc.smsm_dl1 inspect <save.sav>
    python -m poc.smsm_dl1 apply <save.sav> <out.sav> <request.json>

The request is {"amounts": {item ID: amount}, "trees": [...], "cash": n,
                 "swaps": [{"from": ID, "to": ID}], "adds": [ID], "skills": [name]}.
Amounts, trees and cash overwrite numbers in place. Swaps, adds and skills change the length of
section 102, so its two size fields ([u32 id][u32 size][u32 size - 4]) are raised to match.

Section 102 (this game version) starts with object 0, then three inventory groups (main, stash,
locked). A group is 3 x {[u32 71][u32 count][item records]}, ammo {[u32 2][u32 n][n x 8]},
collectables {[u32 9][u32 n][n x 4]}, [u32][u32 cash][u32], slots {[u32 40][u32 n][n x i16]}
where n equals the first list's count (-1 = no fixed place). Skills are {[u32 4][u32 n]
n x ([str][i16 level][u32 0][u8 0])} and right after them buffs {[u32 5][u32 n] n x ([str][i16])}.
New item records are copied from a finished game (smsm_dl1_items.json, item type numbers are the
same in every game version) and go at the end of a list, so nothing that points into a list moves.

Item record:   [ff ff ff ff] [u32 type] [u16 len][name] [u16 len][craft plan or "None"] [8 x 00]
               [u32 seed] [i32 amount] [f32 durability] ...     (weapons have amount -1)
Progression:   [u32 7] then 7 x {[u16 len][tree name] [u16 1] [u16 level] [f64 time] [u32 XP] [u32 0]}
Save summary:  [u32 7] then 7 x {[u16 len][tree name] [u32 level]}   (shown in the load menu; two copies)
"""
import json
import re
import struct
import sys
import zlib
from pathlib import Path

MAX_AMOUNT = 9999
MAX_CASH = 9999999
SECTION = 102
LIST_ID, AMMO_ID, COLLECT_ID, SLOTS_ID, SKILLS_ID, BUFFS_ID = 71, 2, 9, 40, 4, 5
ITEMS = {name: bytes.fromhex(record) for name, record in json.loads(
    (Path(__file__).with_name("smsm_dl1_items.json")).read_text(encoding="utf-8")).items()}
WEAPON = re.compile(r"^(Melee_|ZZ2Patch_Melee_|Firearm_|Shield_)")
# Every skill of the three trees and the legend levels; the ones with a "<name>_skill" buff.
SKILLS = {
    "power": ["StunAttacks", "Stunning", "Multithrow", "WeaponThrow", "Health1", "ThrowableDamage", "Finisher",
              "combatprof1", "WeaponProficiency", "ChargeAttack", "GroundPound", "DeathFromAbove", "GroundPound2",
              "Health2", "Overpowered2b", "SpinAttack", "Stomp", "SpinAttack2", "KillFrenzy", "combatprof2", "Health3",
              "SilentKill", "UltimateFighter"],
    "agility": ["Dodge", "NageWaza", "NageWaza2", "Slide", "DropKick", "JumpOverZombie", "HealthRegen1", "LegBreaker",
                "DropKick2", "JumpOverZombie2", "runningprof1", "FastBreak", "SafeLanding", "Lookback", "FastBreak2",
                "SafeLanding2", "Tackle", "Tackle2", "FastBreak3", "runningprof2", "WallRun", "HealthRegen2", "UltimateRunner"],
    "survivor": ["Survival101", "BackpackUpgrade2", "BlueprintsKnives", "Potions", "ShopDiscount1", "BoostsExtender",
                 "BackpackUpgrade3", "BlueprintsGrenades", "ShopDiscount2", "BlueprintsFirecrackers", "ShopDiscount3",
                 "craftingexpertise", "StatusTraps1", "StatusTraps2", "RepairLuck", "NimbleHands", "StatusCamouflage",
                 "StatusCamouflage2", "StatusShield", "StatusShieldCrafting", "StatusHook", "ElementalCrit",
                 "CraftingMaster", "UltimateSurvivor"],
    "legend": [f"AutoSkill_LegendLevel{n}" for n in range(25, 251, 25)] + [f"LegendSkill_{n}" for n in (
        "UnarmedDamage", "OneHandedDamage", "TwoHandedDamage", "FirearmsDamage", "BowDamage", "ThrowingDamage",
        "MaxStamina", "MaxHealth", "HealthRegeneration", "HealingEfficiency")],
}
NO_BUFF = {"Overpowered2b", "KillFrenzy", "Survival101", "BlueprintsKnives", "Potions", "BoostsExtender",
           "BlueprintsGrenades", "BlueprintsFirecrackers", "StatusTraps1", "StatusTraps2", "StatusShieldCrafting"}
# Weapon mods seen in real saves (elemental blueprints) and the best upgrade part.
PLANS = ["Craftplan_Poison_Prime", "Craftplan_GodHammer", "Craftplan_AllInOne", "Craftplan_LightingRod", "Craftplan_AngelSword"]
BEST_PART = "Craft_Upgrade_DamL2DurL2BalL2"
TOUGH = 9999.0  # durability for "unbreakable" weapons
MAX_AMMO = 9999
ALL_SKILLS = [name for names in SKILLS.values() for name in names]
# Top level and the XP that goes with it (from a finished game).
TREES = {
    "agility": (b"Runner", 24, 259800),
    "power": (b"Fighter", 24, 856050),
    "survivor": (b"Status", 25, 2000000),
    "legend": (b"Legend", 250, 789230000),
}
ITEM = re.compile(rb"\xff\xff\xff\xff.{4}(.{2})([A-Za-z][A-Za-z0-9_]{2,80})(.{2})", re.S)
WORD = re.compile(rb"[A-Za-z][A-Za-z0-9_]*")
# Items with an amount you can change (weapons, outfits and quest items are left alone).
STACKS = re.compile(r"^(Craft_|Medkit_|Potion_|Throwable_|misc_|Booster_|LockpickItem$|MixtureWQ_Inv$|ZZZZ3_Component_)", re.I)


class SaveError(ValueError):
    pass


def load(path):
    raw = Path(path).read_bytes()
    if raw[:2] != b"\x1f\x8b":
        raise SaveError("not a Dying Light save")
    return zlib.decompress(raw, 31)


def save(path, data):
    # The same gzip header the game writes (no name, no time, OS byte 3).
    body = zlib.compressobj(9, zlib.DEFLATED, -15)
    packed = body.compress(data) + body.flush()
    Path(path).write_bytes(b"\x1f\x8b\x08\x00\x00\x00\x00\x00\x00\x03" + packed
                           + struct.pack("<II", zlib.crc32(data), len(data) & 0xFFFFFFFF))


class Reader:
    def __init__(self, data, at):
        self.data, self.at = data, at

    def i32(self):
        value = struct.unpack_from("<i", self.data, self.at)[0]
        self.at += 4
        return value

    def text(self):
        length = struct.unpack_from("<H", self.data, self.at)[0]
        value = self.data[self.at + 2:self.at + 2 + length]
        if len(value) != length:
            raise SaveError("save ends early")
        self.at += 2 + length
        return value.decode("latin-1")

    def expect(self, object_id):
        if self.i32() != object_id:
            raise SaveError(f"unexpected layout (object {object_id} at {self.at - 4})")


def _record(reader):
    """One item record -> {start, end, name, qty (offset of the amount)}."""
    start = reader.at
    reader.i32()
    name = reader.text()
    reader.text()
    reader.at += 8 + 4
    qty = reader.at
    reader.at += 4 + 4 + 4 + 4 + 4
    for _ in range(reader.i32()):
        reader.text()
    reader.at += 6
    return {"start": start, "end": reader.at, "name": name, "qty": qty}


def layout(data):
    """Where everything this editor touches sits in section 102."""
    at = 20
    while at + 8 <= len(data):
        section, size = struct.unpack_from("<II", data, at)
        if section == SECTION:
            break
        at += 8 + size
    else:
        raise SaveError("game data section not found")
    if struct.unpack_from("<I", data, at + 8)[0] != size - 4 or at + 8 + size > len(data):
        raise SaveError("unexpected section size")
    found = {"section": at, "end": at + 8 + size, "groups": []}
    reader = Reader(data, at + 12)
    reader.expect(0)
    for _ in range(3):
        group = {"lists": []}
        for _ in range(3):
            reader.expect(LIST_ID)
            count_at = reader.at
            records = [_record(reader) for _ in range(reader.i32())]
            group["lists"].append({"count": count_at, "records": records, "end": reader.at})
        reader.expect(AMMO_ID)
        count = reader.i32()
        group["ammo"] = [(reader.at + 8 * n + 4, struct.unpack_from("<i", data, reader.at + 8 * n)[0]) for n in range(count)]
        reader.at += 8 * count
        reader.expect(COLLECT_ID)
        count = reader.i32()
        reader.at += 4 * count
        group["cash"] = reader.at + 4
        reader.at += 12
        reader.expect(SLOTS_ID)
        group["slots"] = reader.at
        slots = reader.i32()
        if slots != len(group["lists"][0]["records"]):
            raise SaveError("slot list does not match the inventory")
        reader.at += 2 * slots
        group["slots_end"] = reader.at
        found["groups"].append(group)
    found["skills"] = _skills_block(data, reader.at, found["end"])
    return found


def _skills_block(data, start, end):
    """The skills list and the buffs list right after it."""
    for match in re.finditer(rb"\x04\x00\x00\x00(.{4})(?=.\x00[A-Za-z])", data[start:end], re.S):
        reader = Reader(data, start + match.start() + 4)
        try:
            count_at = reader.at
            skills = {}
            for _ in range(reader.i32()):
                name = reader.text()
                skills[name] = reader.at
                reader.at += 7
            skills_end = reader.at
            reader.expect(BUFFS_ID)
            buffs_at = reader.at
            buffs = {}
            for _ in range(reader.i32()):
                name = reader.text()
                buffs[name] = reader.at
                reader.at += 2
            reader.expect(6)
        except (SaveError, struct.error, UnicodeDecodeError):
            continue
        if skills and all(re.fullmatch(r"[A-Za-z][A-Za-z0-9_]*", name) for name in skills):
            return {"count": count_at, "names": skills, "end": skills_end, "buffs": buffs_at,
                    "buff_names": buffs, "buffs_end": reader.at}
    return None


def item_records(data):
    """Every stackable item record: {id, offset (of the amount), amount}."""
    try:
        groups = layout(data)["groups"]
    except (SaveError, struct.error, UnicodeDecodeError):
        groups = None
    if groups is not None:
        found = []
        for group in groups:
            for listing in group["lists"]:
                for record in listing["records"]:
                    amount = struct.unpack_from("<i", data, record["qty"])[0]
                    if STACKS.match(record["name"]) and amount >= 1:
                        found.append({"id": record["name"], "offset": record["qty"], "amount": amount})
        return found
    # Unknown game version: find the records by their shape.
    found = []
    for match in ITEM.finditer(data):
        name = match.group(2)
        if struct.unpack("<H", match.group(1))[0] != len(name):
            continue
        at = match.end(2)
        length = struct.unpack("<H", data[at:at + 2])[0]
        plan = data[at + 2:at + 2 + length]
        if not WORD.fullmatch(plan):
            continue
        tail = at + 2 + length
        if data[tail:tail + 8] != b"\x00" * 8:
            continue
        item_id = name.decode("ascii")
        amount = struct.unpack("<i", data[tail + 12:tail + 16])[0]
        if STACKS.match(item_id) and amount >= 1:
            found.append({"id": item_id, "offset": tail + 12, "amount": amount})
    return found


def stacks(data):
    rows = {}
    for record in item_records(data):
        row = rows.setdefault(record["id"], {"id": record["id"], "amount": 0, "copies": 0})
        row["amount"] = max(row["amount"], record["amount"])
        row["copies"] += 1
    return sorted(rows.values(), key=lambda row: row["id"].lower())


def set_amounts(data, amounts):
    records = item_records(data)
    out = bytearray(data)
    done = {}
    for item_id, value in amounts.items():
        value = int(value)
        if not 1 <= value <= MAX_AMOUNT:
            raise SaveError(f"amount out of range for {item_id}: {value}")
        targets = [record for record in records if record["id"] == item_id]
        if not targets:
            raise SaveError(f"item not in the save: {item_id}")
        for record in targets:
            struct.pack_into("<i", out, record["offset"], value)
        done[item_id] = len(targets)
    return bytes(out), done


def _progression(data):
    """tree name -> offset of its [u16 1][u16 level][f64][u32 XP] block."""
    found = {}
    for name, _level, _xp in TREES.values():
        for match in re.finditer(re.escape(struct.pack("<H", len(name)) + name + b"\x01\x00"), data):
            at = match.end() - 2
            level = struct.unpack("<H", data[at + 2:at + 4])[0]
            if 1 <= level <= 1000 and data[at + 16:at + 20] == b"\x00\x00\x00\x00":
                found.setdefault(name, []).append(at)
    return found


def _summaries(data):
    """tree name -> offsets of its level in the save summaries ([u16 len][name][u32 level])."""
    found = {}
    for name, _level, _xp in TREES.values():
        for match in re.finditer(re.escape(struct.pack("<H", len(name)) + name), data):
            level = struct.unpack("<I", data[match.end():match.end() + 4])[0]
            if 1 <= level <= 1000 and match.start() < 4096:
                found.setdefault(name, []).append(match.end())
    return found


def trees(data):
    blocks = _progression(data)
    result = {}
    for key, (name, top, _xp) in TREES.items():
        if len(blocks.get(name, [])) == 1:
            at = blocks[name][0]
            result[key] = {"level": struct.unpack("<H", data[at + 2:at + 4])[0], "top": top}
    return result


def max_trees(data, keys):
    blocks, summaries = _progression(data), _summaries(data)
    out = bytearray(data)
    done = {}
    for key in keys:
        if key not in TREES:
            raise SaveError(f"unknown tree: {key}")
        name, top, xp = TREES[key]
        if len(blocks.get(name, [])) != 1:
            raise SaveError(f"tree not found: {key}")
        at = blocks[name][0]
        if struct.unpack("<H", out[at + 2:at + 4])[0] >= top:
            continue
        struct.pack_into("<H", out, at + 2, top)
        struct.pack_into("<I", out, at + 12, max(xp, struct.unpack("<I", out[at + 12:at + 16])[0]))
        for level_at in summaries.get(name, []):
            struct.pack_into("<I", out, level_at, top)
        done[f"tree:{key}"] = 1
    return bytes(out), done


def _text(value):
    raw = value.encode("ascii")
    return struct.pack("<H", len(raw)) + raw


def _with_amount(record, amount):
    out = bytearray(record)
    at = 4 + 2 + struct.unpack_from("<H", out, 4)[0]
    at += 2 + struct.unpack_from("<H", out, at)[0] + 12
    struct.pack_into("<i", out, at, amount)
    return bytes(out)


def _rework(record, plan=None, parts=False, tough=False):
    """Rebuild one item record with a new mod, best upgrade parts and/or top durability."""
    reader = Reader(record, 0)
    reader.i32()
    name = reader.text()
    old_plan = reader.text()
    fixed = bytearray(record[reader.at:reader.at + 32])  # u64, attr, amount, durability, repairs, u32, ammo
    reader.at += 32
    sockets = [reader.text() for _ in range(reader.i32())]
    tail = record[reader.at:reader.at + 6]
    if reader.at + 6 != len(record):
        raise SaveError(f"odd weapon record: {name}")
    if plan is not None and "Melee_" in name:
        if plan != "None" and plan not in PLANS:
            raise SaveError(f"unknown mod: {plan}")
        old_plan = plan
    if parts:
        sockets = [BEST_PART for _ in sockets]
    if tough and struct.unpack_from("<f", fixed, 16)[0] > 0:
        struct.pack_into("<f", fixed, 16, TOUGH)
        struct.pack_into("<i", fixed, 20, 0)
    return (record[:4] + _text(name) + _text(old_plan) + bytes(fixed) + struct.pack("<i", len(sockets))
            + b"".join(_text(socket) for socket in sockets) + tail)


def weapons(data):
    """The weapons in the save: [{id, copies}] (bag, stash and locked)."""
    rows = {}
    for group in layout(data)["groups"]:
        for record in group["lists"][0]["records"]:
            if WEAPON.match(record["name"]):
                row = rows.setdefault(record["name"], {"id": record["name"], "copies": 0})
                row["copies"] += 1
                body = Reader(data, record["start"] + 4)
                body.text()
                row["plan"] = body.text()
    return sorted(rows.values(), key=lambda row: row["id"].lower())


def offer():
    return {"weapons": sorted(name for name in ITEMS if WEAPON.match(name)),
            "items": sorted(name for name in ITEMS if STACKS.match(name))}


def edit(data, request):
    """Cash, swaps, adds and skills in one pass. Returns (new data, done)."""
    found = layout(data)
    out = bytearray(data)
    patches = []  # (offset, length to drop, bytes to put in)
    done = {}
    if request.get("cash") is not None:
        cash = int(request["cash"])
        if not 0 <= cash <= MAX_CASH:
            raise SaveError("cash out of range")
        struct.pack_into("<i", out, found["groups"][0]["cash"], cash)
        done["cash"] = cash
    swaps = {}
    for swap in request.get("swaps") or []:
        old, new = str(swap["from"]), str(swap["to"])
        if new not in ITEMS or not WEAPON.match(new) or not WEAPON.match(old):
            raise SaveError(f"unknown weapon: {new}")
        swaps[old] = new
    upgrades = {str(name): spec for name, spec in (request.get("upgrades") or {}).items() if isinstance(spec, dict)}
    every = request.get("upgradeAll") if isinstance(request.get("upgradeAll"), dict) else {}
    def upgrade(name, body):
        spec = {**every, **upgrades.get(name, {})}
        if not any(spec.get(key) for key in ("plan", "parts", "tough")):
            return body
        return _rework(body, plan=spec.get("plan"), parts=bool(spec.get("parts")), tough=bool(spec.get("tough")))
    seen = set()
    for group in found["groups"]:
        for record in group["lists"][0]["records"]:
            name = record["name"]
            if not WEAPON.match(name) and "Melee_" not in name:
                continue
            body = bytes(data[record["start"]:record["end"]])
            new_body = upgrade(name, ITEMS[swaps[name]] if name in swaps else body)
            if new_body != body:
                patches.append((record["start"], record["end"] - record["start"], new_body))
                done[f"swap:{name}" if name in swaps else f"upgrade:{name}"] = done.get(f"swap:{name}" if name in swaps else f"upgrade:{name}", 0) + 1
            seen.add(name)
    missing = [name for name in list(swaps) + list(upgrades) if name not in seen]
    if missing:
        raise SaveError(f"weapon not in the save: {missing[0]}")
    ammo = {int(key): int(value) for key, value in (request.get("ammo") or {}).items()}
    if any(not 0 <= value <= MAX_AMMO for value in ammo.values()):
        raise SaveError("ammo out of range")
    for group in found["groups"]:
        for at, key in group["ammo"]:
            if key in ammo:
                struct.pack_into("<i", out, at, ammo[key])
                done[f"ammo:{key}"] = ammo[key]
    stash = found["groups"][1]
    adds = [str(add["id"]) if isinstance(add, dict) else str(add) for add in request.get("adds") or []]
    for name in adds:
        if name not in ITEMS:
            raise SaveError(f"unknown item: {name}")
    weapons_new = [upgrade("", ITEMS[name]) for name in adds if WEAPON.match(name)]
    stacks_new = [_with_amount(ITEMS[name], 999) for name in adds if not WEAPON.match(name)]
    if weapons_new:
        first = stash["lists"][0]
        struct.pack_into("<i", out, first["count"], len(first["records"]) + len(weapons_new))
        patches.append((first["end"], 0, b"".join(weapons_new)))
        struct.pack_into("<i", out, stash["slots"], len(first["records"]) + len(weapons_new))
        patches.append((stash["slots_end"], 0, b"\xff\xff" * len(weapons_new)))
    if stacks_new:
        third = stash["lists"][2]
        struct.pack_into("<i", out, third["count"], len(third["records"]) + len(stacks_new))
        patches.append((third["end"], 0, b"".join(stacks_new)))
    for name in adds:
        done[f"add:{name}"] = done.get(f"add:{name}", 0) + 1
    learn = [str(name) for name in request.get("skills") or []]
    if learn:
        block = found["skills"]
        if not block:
            raise SaveError("skills list not found")
        unknown = [name for name in learn if name not in ALL_SKILLS]
        if unknown:
            raise SaveError(f"unknown skill: {unknown[0]}")
        learn = [name for name in dict.fromkeys(learn) if name not in block["names"]]
        level = lambda name: 25 if name.startswith("LegendSkill_") else 1
        if learn:
            struct.pack_into("<i", out, block["count"], len(block["names"]) + len(learn))
            patches.append((block["end"], 0, b"".join(_text(name) + struct.pack("<hIB", level(name), 0, 0) for name in learn)))
            buffs = [name for name in learn if name not in NO_BUFF and f"{name}_skill" not in block["buff_names"]]
            if buffs:
                struct.pack_into("<i", out, block["buffs"], len(block["buff_names"]) + len(buffs))
                patches.append((block["buffs_end"] - 4, 0, b"".join(_text(f"{name}_skill") + struct.pack("<h", level(name)) for name in buffs)))
        done["skills"] = len(learn)
    grow = 0
    for at, drop, put in sorted(patches, key=lambda patch: patch[0], reverse=True):
        out[at:at + drop] = put
        grow += len(put) - drop
    if grow:
        section = found["section"]
        size = struct.unpack_from("<I", out, section + 4)[0] + grow
        struct.pack_into("<II", out, section + 4, size, size - 4)
    changed = bytes(out)
    check = layout(changed)  # the whole edited section must read back cleanly
    if check["end"] - found["end"] != grow:
        raise SaveError("size check failed")
    return changed, done


def main(argv):
    try:
        if len(argv) == 2 and argv[0] == "inspect":
            data = load(argv[1])
            try:
                found = layout(data)
                mine, skills = weapons(data), sorted(found["skills"]["names"]) if found["skills"] else None
                cash = struct.unpack_from("<i", data, found["groups"][0]["cash"])[0]
                ammo = {}
                for group in found["groups"]:
                    for at, key in group["ammo"]:
                        ammo[key] = max(ammo.get(key, 0), struct.unpack_from("<i", data, at)[0])
            except (SaveError, struct.error):
                mine, skills, cash, ammo = [], None, None, {}
            print(json.dumps({"game": "dl1", "size": len(data), "weapons": mine, "items": stacks(data), "trees": trees(data),
                              "skills": skills, "cash": cash, "offer": offer() if cash is not None else None,
                              "ammo": [{"id": key, "amount": value} for key, value in sorted(ammo.items())], "plans": PLANS}))
            return 0
        if len(argv) == 4 and argv[0] == "apply":
            data = load(argv[1])
            request = json.loads(Path(argv[3]).read_text(encoding="utf-8"))
            changed, done = data, {}
            if request.get("amounts"):
                changed, amounts = set_amounts(changed, request["amounts"])
                done.update(amounts)
            if request.get("trees"):
                changed, raised = max_trees(changed, [str(key) for key in request["trees"]])
                done.update(raised)
            if len(changed) != len(data):
                raise SaveError("size changed")
            if any(request.get(key) for key in ("swaps", "adds", "skills", "upgrades", "upgradeAll", "ammo")) or request.get("cash") is not None:
                changed, more = edit(changed, request)
                done.update(more)
            save(argv[2], changed)
            if load(argv[2]) != changed:
                raise SaveError("write check failed")
            print(json.dumps({"ok": True, "changed": done}))
            return 0
        print(json.dumps({"error": "usage: inspect <save> | apply <save> <out> <request.json>"}))
        return 2
    except (SaveError, OSError, ValueError, KeyError, TypeError, struct.error, zlib.error) as error:
        print(json.dumps({"error": str(error)}))
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
