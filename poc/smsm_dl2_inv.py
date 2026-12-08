"""Save PS5 SMSM - add new items to a Dying Light 2 save (save_main_*.sav, decompressed).

Our own reader/writer for the parts of the save we touch. The save is a list of chunks; each chunk holds
a class table ("SGDD" with "SGDd" class definitions), a root reference ("SDGm") and the objects
("SGDS" with "SGDs" records). Every object record is

    "SGDs" [u32 1] [u32 size] [u64 object id] [u64 class index] [fields, as the class table says]

Adding an item = copy an item the player already has (same kind) with new object ids, give it the new
name, put its id at the end of the stash list (Storage > Items) and grow every size that holds it:
the object block, the chunk's sizes and the file size in the header. Nothing else moves.
"""
import re
import struct

REC = b"SGDs"
NAME_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_]*$")


class SaveError(ValueError):
    pass


def _u32(raw, at):
    return struct.unpack_from("<I", raw, at)[0]


def _string(raw, at):
    length = struct.unpack_from("<H", raw, at)[0]
    return raw[at + 2:at + 2 + length].decode("latin-1"), 2 + length


# Field sizes by type code (from the class table). Only the types the inventory classes use.
def _field_size(raw, at, kind):
    fixed = {2: 1, 3: 2, 5: 4, 6: 4, 7: 8, 8: 4, 9: 4, 11: 1, 85: 8}
    if kind in fixed:
        return fixed[kind]
    if kind == 12:
        return _string(raw, at)[1]
    if kind == 20:
        return 4 + _string(raw, at + 4)[1]
    if kind in (25, 57, 86):
        return 4 + 8 * _u32(raw, at)
    if kind == 43:
        return 4 + 4 * _u32(raw, at)
    raise SaveError(f"unknown field type {kind}")


def _file_size_at(raw):
    """Offset of the u32 that holds the size of everything after it (file header)."""
    at = 16
    for _ in range(2):
        at += 2 + struct.unpack_from("<H", raw, at)[0]
    at += 4
    if _u32(raw, at) != len(raw) - at - 4:
        raise SaveError("file header size does not match")
    return at


class Inventory:
    """The inventory chunk: class table, objects and every size that contains them."""

    def __init__(self, raw, root=b"Savegame::Inventory::State"):
        self.raw = raw
        found = None
        for match in re.finditer(rb"SGDD", raw):
            at = match.start()
            if raw[at + 12:at + 16] != b"SGDd":
                continue
            first = raw[at + 16:at + 200]
            if root in first[:80]:
                found = at
                break
        if found is None:
            raise SaveError(f"{root.decode()} not found")
        sgdd = found
        if _u32(raw, sgdd + 4) != 1:
            raise SaveError("unsupported class table version")
        types_size = _u32(raw, sgdd + 8)
        sgdm = sgdd + 12 + types_size
        sgds = sgdm + 20
        if raw[sgdm:sgdm + 4] != b"SDGm" or raw[sgds:sgds + 4] != b"SGDS" or _u32(raw, sgds + 4) != 1:
            raise SaveError("unexpected inventory layout")
        self.types = (sgdd + 12, sgdd + 12 + types_size)
        self.data = (sgds + 12, sgds + 12 + _u32(raw, sgds + 8))
        # Sizes that contain the objects, innermost first.
        self.sizes = [sgds + 8]
        if raw[sgdd - 5] != 1 or _u32(raw, sgdd - 4) != self.data[1] - sgdd:
            raise SaveError("inventory block size does not match")
        self.sizes.append(sgdd - 4)
        if _u32(raw, sgdd - 9) != _u32(raw, sgdd - 4) + 5:
            raise SaveError("inventory chunk size does not match")
        self.sizes.append(sgdd - 9)
        # Chunk tail after the objects: [u32] [u32 n] [n bytes]; the chunk's outer size ends there.
        tail = self.data[1]
        chunk_end = tail + 8 + _u32(raw, tail + 4)
        outer = [at for at in range(max(0, sgdd - 9 - 80), sgdd - 9) if _u32(raw, at) == chunk_end - at - 4]
        if len(outer) != 1:
            raise SaveError("inventory outer size not found")
        self.sizes.append(outer[0])
        self.sizes.append(_file_size_at(raw))
        self._read_types()
        self._read_records()

    def _read_types(self):
        raw = self.raw
        self.classes = {}
        at, end = self.types
        while at < end:
            if raw[at:at + 4] != b"SGDd":
                raise SaveError("bad class table")
            size = _u32(raw, at + 8)
            body = at + 12
            index = struct.unpack_from("<Q", raw, body)[0]
            name, step = _string(raw, body + 12)
            pos = body + 12 + step
            fields = []
            count = struct.unpack_from("<i", raw, pos)[0]
            pos += 4
            for _ in range(count):
                field, step = _string(raw, pos)
                pos += step
                fields.append((field, struct.unpack_from("<h", raw, pos)[0]))
                pos += 2
            self.classes[index] = (name, fields)
            at = body + size
        self.class_index = {name: index for index, (name, _f) in self.classes.items()}

    def _read_records(self):
        raw = self.raw
        self.records = {}
        self.order = []
        at, end = self.data
        while at < end:
            if raw[at:at + 4] != REC or _u32(raw, at + 4) != 1:
                raise SaveError(f"bad object record at {at}")
            size = _u32(raw, at + 8)
            pointer, kind = struct.unpack_from("<QQ", raw, at + 12)
            self.records[pointer] = (at, size, kind)
            self.order.append(pointer)
            at += 12 + size
        if at != end:
            raise SaveError("object block size does not match")

    def fields(self, pointer):
        """[(name, type, offset, length)] of an object's fields; checks they fill the record exactly."""
        at, size, kind = self.records[pointer]
        name, fields = self.classes[kind]
        pos, end = at + 28, at + 12 + size
        out = []
        for field, ftype in fields:
            length = _field_size(self.raw, pos, ftype)
            out.append((field, ftype, pos, length))
            pos += length
        if pos != end:
            raise SaveError(f"{name} record does not match its class")
        return out

    def field(self, pointer, wanted):
        for field, ftype, pos, length in self.fields(pointer):
            if field == wanted:
                return ftype, pos, length
        raise SaveError(f"field {wanted} missing")

    def kind_of(self, pointer):
        return self.classes[self.records[pointer][2]][0]

    def item_name(self, item):
        _t, pos, _l = self.field(item, "m_Id")
        target = struct.unpack_from("<Q", self.raw, pos)[0]
        _t, npos, _l = self.field(target, "m_NameId")
        return _string(self.raw, npos)[0]

    def items(self):
        """{object id: name} of every inventory item."""
        index = self.class_index.get("Savegame::Inventory::Item")
        return {p: self.item_name(p) for p in self.order if self.records[p][2] == index}

    def stash_list(self):
        """The object id of the stash's item list (Storage > Items)."""
        groups = self.class_index["Savegame::Inventory::Group"]
        containers = self.class_index["Savegame::Inventory::ItemContainer"]
        for pointer in self.order:
            if self.records[pointer][2] != groups:
                continue
            _t, pos, _l = self.field(pointer, "m_Type")
            if _string(self.raw, pos + 4)[0] != "Storage":
                continue
            _t, pos, _l = self.field(pointer, "m_ItemContainers")
            for i in range(_u32(self.raw, pos)):
                child = struct.unpack_from("<Q", self.raw, pos + 4 + 8 * i)[0]
                if self.records.get(child, (0, 0, -1))[2] != containers:
                    continue
                _t, cpos, _l = self.field(child, "m_Type")
                if _string(self.raw, cpos + 4)[0] == "Items":
                    return child
        raise SaveError("stash list not found")


def _all_pointers(raw):
    top = 0
    for match in re.finditer(rb"SGDs\x01\x00\x00\x00", raw):
        top = max(top, struct.unpack_from("<Q", raw, match.start() + 12)[0])
    return top


def _known_ids(inv):
    """name -> the game's number for it, from names already in the save."""
    index = inv.class_index["Savegame::Inventory::ItemId"]
    known = {}
    for pointer in inv.order:
        if inv.records[pointer][2] != index:
            continue
        _t, ipos, _l = inv.field(pointer, "m_Id")
        _t, npos, _l = inv.field(pointer, "m_NameId")
        known[_string(inv.raw, npos)[0]] = struct.unpack_from("<i", inv.raw, ipos)[0]
    return known


def _clone(inv, item, new_name, next_pointer, known):
    """New records for a copy of `item` named new_name. Returns (bytes, new item id, next free id)."""
    raw = inv.raw
    allowed = {inv.class_index[name] for name in ("Savegame::Inventory::Item", "Savegame::Inventory::ItemId",
                                                   "Savegame::Inventory::BaseItem::Mod")}
    # Everything the item owns (its names, mods and their names).
    owned, queue = [], [item]
    while queue:
        pointer = queue.pop(0)
        if pointer in owned:
            continue
        if pointer not in inv.records or inv.records[pointer][2] not in allowed:
            raise SaveError("item links to something unexpected")
        owned.append(pointer)
        for _f, ftype, pos, _l in inv.fields(pointer):
            if ftype == 85:
                queue.append(struct.unpack_from("<Q", raw, pos)[0])
            elif ftype == 86:
                queue.extend(struct.unpack_from("<Q", raw, pos + 4 + 8 * i)[0] for i in range(_u32(raw, pos)))
    remap = {}
    for pointer in owned:
        remap[pointer] = next_pointer
        next_pointer += 0x20
    name_record = struct.unpack_from("<Q", raw, inv.field(item, "m_Id")[1])[0]
    out = bytearray()
    for pointer in owned:
        at, size, kind = inv.records[pointer]
        body = bytearray()
        for field, ftype, pos, length in inv.fields(pointer):
            chunk = bytearray(raw[pos:pos + length])
            if ftype == 85:
                struct.pack_into("<Q", chunk, 0, remap[struct.unpack_from("<Q", chunk, 0)[0]])
            elif ftype == 86:
                for i in range(_u32(chunk, 0)):
                    struct.pack_into("<Q", chunk, 4 + 8 * i, remap[struct.unpack_from("<Q", chunk, 4 + 8 * i)[0]])
            if pointer == name_record and field == "m_NameId":
                encoded = new_name.encode("ascii")
                chunk = bytearray(struct.pack("<H", len(encoded)) + encoded)
            if pointer == name_record and field == "m_Id" and new_name in known:
                struct.pack_into("<i", chunk, 0, known[new_name])
            if pointer == item and field == "m_SlotId":
                struct.pack_into("<h", chunk, 0, -1)
            if pointer == item and field == "m_IsVisited":
                chunk = bytearray(b"\x00")
            body += chunk
        head = struct.pack("<QQ", remap[pointer], kind)
        out += REC + struct.pack("<II", 1, len(head) + len(body)) + head + body
    return bytes(out), remap[item], next_pointer


def add_items(raw, adds):
    """adds: [{"id": new item name, "like": name of an item the player has (same kind)}].

    Each new item is a copy of the "like" item with the new name, put in the stash.
    """
    inv = Inventory(raw)
    have = inv.items()
    by_name = {}
    for pointer, name in have.items():
        by_name.setdefault(name, pointer)
    known = _known_ids(inv)
    next_pointer = (_all_pointers(raw) | 0xF) + 0x11
    stash = inv.stash_list()
    new_records = bytearray()
    new_ids = []
    done = {}
    for add in adds:
        new_name, like = str(add.get("id", "")), str(add.get("like", ""))
        if not NAME_RE.match(new_name) or len(new_name) > 80:
            raise SaveError(f"invalid item ID: {new_name}")
        if like not in by_name:
            raise SaveError(f"item not in the save: {like}")
        records, pointer, next_pointer = _clone(inv, by_name[like], new_name, next_pointer, known)
        new_records += records
        new_ids.append(pointer)
        done[f"add:{new_name}"] = done.get(f"add:{new_name}", 0) + 1
    if not new_ids:
        return raw, done
    # The stash list with the new ids at its end.
    at, size, _kind = inv.records[stash]
    _t, vpos, vlen = inv.field(stash, "m_Items")
    count = _u32(raw, vpos)
    if vpos + vlen != at + 12 + size:
        raise SaveError("stash list is not where expected")
    grown = struct.pack("<I", count + len(new_ids)) + raw[vpos + 4:vpos + vlen] + b"".join(struct.pack("<Q", p) for p in new_ids)
    delta = (len(grown) - vlen) + len(new_records)
    out = bytearray(raw)
    for pos in inv.sizes:  # all before the stash list, so their positions do not move
        struct.pack_into("<I", out, pos, _u32(raw, pos) + delta)
    struct.pack_into("<I", out, at + 8, size + len(grown) - vlen)
    data_end = inv.data[1]
    out = out[:vpos] + grown + out[vpos + vlen:data_end] + new_records + out[data_end:]
    result = bytes(out)
    check(result, expect={pointer: True for pointer in new_ids}, stash_count=count + len(new_ids))
    return result, done


def walk_chunks(raw):
    """Every chunk of the file, by their sizes; they must end exactly at the end of the file."""
    at = _file_size_at(raw) + 4
    count = _u32(raw, at)
    at += 4 + 4 * count
    for _ in range(count):
        at += 8 + _u32(raw, at + 4)
    if at != len(raw):
        raise SaveError("file chunks do not add up")
    return count


def check(raw, expect=None, stash_count=None):
    """Re-read the whole inventory after a change; raises if anything does not add up."""
    walk_chunks(raw)
    inv = Inventory(raw)
    for pointer in inv.order:
        inv.fields(pointer)
    stash = inv.stash_list()
    _t, vpos, _l = inv.field(stash, "m_Items")
    items = [struct.unpack_from("<Q", raw, vpos + 4 + 8 * i)[0] for i in range(_u32(raw, vpos))]
    if stash_count is not None and len(items) != stash_count:
        raise SaveError("stash count wrong after adding")
    for pointer in items:
        if pointer not in inv.records:
            raise SaveError("stash points to a missing item")
    for pointer in (expect or {}):
        if pointer not in items:
            raise SaveError("new item not in the stash")
        inv.item_name(pointer)
    return inv


# Skills: the "Savegame::SkillsState" chunk. Its first object holds two lists, m_Skills (Skills::SkillInstance:
# name, level, slot, learn method "Learned") and m_Buffs (Buffs::BuffInstance: "<skill>_skill", stack count).
# A learned skill = one record in each list. Learning a skill = add both records and their ids to the lists.
SKILL_ROOT = b"Savegame::SkillsState"


def _list_names(skills, root, field):
    raw = skills.raw
    _t, pos, _l = skills.field(root, field)
    names = []
    for i in range(_u32(raw, pos)):
        pointer = struct.unpack_from("<Q", raw, pos + 4 + 8 * i)[0]
        _k, at, _s = skills.field(pointer, "m_NameId")
        names.append(_string(raw, at)[0])
    return names


def learned_skills(raw):
    skills = Inventory(raw, SKILL_ROOT)
    return _list_names(skills, skills.order[0], "m_Skills")


def learn_skills(raw, names):
    """Learn the given skills (names as the game saves them). Already learned ones are left as they are."""
    skills = Inventory(raw, SKILL_ROOT)
    root = skills.order[0]
    if skills.classes[skills.records[root][2]][0] != "Savegame::SkillsState":
        raise SaveError("skills root is not first")
    have = set(_list_names(skills, root, "m_Skills"))
    buffs = set(_list_names(skills, root, "m_Buffs"))
    skill_kind = skills.class_index["Skills::SkillInstance"]
    buff_kind = skills.class_index["Buffs::BuffInstance"]
    next_pointer = (_all_pointers(raw) | 0xF) + 0x11
    new_skills, new_buffs, records, done = [], [], bytearray(), {}

    def record(kind, body):
        nonlocal next_pointer
        pointer = next_pointer
        next_pointer += 0x20
        records.extend(REC + struct.pack("<II", 1, 16 + len(body)) + struct.pack("<QQ", pointer, kind) + body)
        return pointer

    def text(value):
        data = value.encode("ascii")
        return struct.pack("<H", len(data)) + data

    for name in dict.fromkeys(str(n) for n in names):
        if not NAME_RE.match(name) or len(name) > 60:
            raise SaveError(f"invalid skill: {name}")
        if name in have:
            continue
        new_skills.append(record(skill_kind, text(name) + struct.pack("<hB", 1, 0) + struct.pack("<I", 0) + text("Learned")))
        if f"{name}_skill" not in buffs:
            new_buffs.append(record(buff_kind, text(f"{name}_skill") + struct.pack("<h", 1)))
        done[f"skill:{name}"] = 1
    if not new_skills:
        return raw, done
    at, size, _kind = skills.records[root]
    if any(pos >= at for pos in skills.sizes):
        raise SaveError("unexpected skills layout")
    # The root record with the longer lists (m_Skills comes before m_Buffs, so the buffs list moves).
    _t, spos, slen = skills.field(root, "m_Skills")
    _t, bpos, blen = skills.field(root, "m_Buffs")
    if not spos + slen <= bpos:
        raise SaveError("unexpected skills field order")
    def grown(pos, length, added):
        return struct.pack("<I", _u32(raw, pos) + len(added)) + raw[pos + 4:pos + length] + b"".join(struct.pack("<Q", p) for p in added)
    body = (raw[at:spos] + grown(spos, slen, new_skills) + raw[spos + slen:bpos] + grown(bpos, blen, new_buffs)
            + raw[bpos + blen:at + 12 + size])
    body = bytearray(body)
    struct.pack_into("<I", body, 8, size + 8 * (len(new_skills) + len(new_buffs)))
    delta = len(body) - (12 + size) + len(records)
    out = bytearray(raw[:at]) + body + raw[at + 12 + size:skills.data[1]] + records + raw[skills.data[1]:]
    for pos in skills.sizes:
        struct.pack_into("<I", out, pos, _u32(raw, pos) + delta)
    out = bytes(out)
    # Check: the chunks still walk to the end and the lists hold the new skills.
    walk_chunks(out)
    again = Inventory(out, SKILL_ROOT)
    for pointer in again.order:
        again.fields(pointer)
    now = set(_list_names(again, again.order[0], "m_Skills"))
    if not all(name in now for name in (k[6:] for k in done)):
        raise SaveError("skills check failed")
    return out, done


# Money, health/stamina (inhibitor upgrades) and unbreakable hand weapons: numbers changed in place.
VITALS = {"health": "AntizinCapacityUpgradeHealth", "stamina": "AntizinCapacityUpgradeStamina"}
MAX_VITAL = 26        # highest level seen in a real finished save
MAX_CASH = 99999999
TOUGH = 100097.0      # durability a long-played save gives hand weapons
HAND = re.compile(r"^(wpn_(1h|15h|2hb|2hs)|LeaderWeapon_)", re.I)


def _main_cash(inv):
    groups = inv.class_index["Savegame::Inventory::Group"]
    for pointer in inv.order:
        if inv.records[pointer][2] != groups:
            continue
        _t, pos, _l = inv.field(pointer, "m_Type")
        if _string(inv.raw, pos + 4)[0] == "Main":
            return inv.field(pointer, "m_Cash")[1]
    raise SaveError("main inventory not found")


def _vital_spots(raw):
    """{key: (level offset or None, buff count offset or None)}."""
    skills = Inventory(raw, root=SKILL_ROOT)
    spots = {key: [None, None] for key in VITALS}
    names = {name: key for key, name in VITALS.items()}
    for pointer in skills.order:
        kind = skills.kind_of(pointer)
        if kind not in ("Skills::SkillInstance", "Buffs::BuffInstance"):
            continue
        _t, pos, _l = skills.field(pointer, "m_NameId")
        name = _string(raw, pos)[0]
        if kind == "Skills::SkillInstance" and name in names:
            spots[names[name]][0] = skills.field(pointer, "m_SkillLevel")[1]
        if kind == "Buffs::BuffInstance" and name.endswith("_skill") and name[:-6] in names:
            spots[names[name[:-6]]][1] = skills.field(pointer, "m_StackCount")[1]
    return spots


def extras(raw):
    inv = Inventory(raw)
    out = {"cash": struct.unpack_from("<i", raw, _main_cash(inv))[0]}
    try:
        for key, (level, _buff) in _vital_spots(raw).items():
            out[key] = struct.unpack_from("<h", raw, level)[0] if level is not None else 0
    except SaveError:
        pass
    weak = 0
    for pointer, name in inv.items().items():
        if HAND.match(name):
            value = struct.unpack_from("<f", raw, inv.field(pointer, "m_Condition")[1])[0]
            weak += 0 < value < TOUGH
    out["weak"] = weak
    return out


def set_extras(raw, cash=None, vitals=None, tough=False):
    done = {}
    vitals = {key: int(value) for key, value in (vitals or {}).items() if key in VITALS}
    if any(not 1 <= value <= MAX_VITAL for value in vitals.values()):
        raise SaveError("health/stamina out of range")
    missing = [VITALS[key] for key in vitals if _vital_spots(raw)[key][0] is None]
    if missing:
        raw, _learned = learn_skills(raw, missing)
    out = bytearray(raw)
    inv = Inventory(raw)
    if cash is not None:
        cash = int(cash)
        if not 0 <= cash <= MAX_CASH:
            raise SaveError("cash out of range")
        struct.pack_into("<i", out, _main_cash(inv), cash)
        done["cash"] = cash
    if vitals:
        spots = _vital_spots(raw)
        for key, value in vitals.items():
            level, buff = spots[key]
            struct.pack_into("<h", out, level, value)
            if buff is not None:
                struct.pack_into("<h", out, buff, value)
            done[key] = value
    if tough:
        count = 0
        for pointer, name in inv.items().items():
            if HAND.match(name):
                at = inv.field(pointer, "m_Condition")[1]
                if 0 < struct.unpack_from("<f", raw, at)[0] < TOUGH:
                    struct.pack_into("<f", out, at, TOUGH)
                    count += 1
        done["tough"] = count
    return bytes(out), done
