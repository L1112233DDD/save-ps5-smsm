"""Save PS5 SMSM - GTA V story save editor (PS4 SGTA500xx, decrypted container).

Layout of the file after the PlayStation container is decrypted:
    0x000 u32 BE 1, 0x004 title (UTF-16BE, 0x100 bytes), 0x104 title checksum
    0x114 AES-256-ECB body: "PSIN" data, "PMAP" block map, "PSCH" schema, "PSIG", "CHKS"
Checksums are Jenkins one-at-a-time hashes (title: seeded from the first u32, body: seed 0x3FAC7125).
The schema names every member with joaat(name) of the names the game scripts register, so values
are found by name, never by fixed offsets. Stats are a (joaat(lower name), i32) table.

    python -m poc.smsm_gta5 inspect <SGTA50000>
    python -m poc.smsm_gta5 apply <SGTA50000> <output> <changes.json>

changes.json: {"money": {"0": 999999999, ...}, "skills": ["0", "1", "2"],
               "garage": [{"slot": 7, "model": "adder", "plate": "SMSM", "set": {"iColour1": 27, ...},
                           "mods": {"0": 2, ...}, "vars": [1, 1], "flags": {"9": true}, "upgrades": true}]}
(mods: VEH_MOD_ID value = part index + 1, 0 = stock; vars: custom front / rear tyres)
(characters: 0 Michael, 1 Franklin, 2 Trevor)
"""
import json
import struct
import sys
from pathlib import Path

from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

KEY = bytes.fromhex('1685ffa38d010f0dfe661cf9b5572c500d802648db37b9ed0f48c57342c022f5')
BODY = 0x114
CHARACTERS = {'0': 'Michael', '1': 'Franklin', '2': 'Trevor'}
SKILLS = ['STAMINA', 'STRENGTH', 'LUNG_CAPACITY', 'WHEELIE_ABILITY', 'FLYING_ABILITY',
          'SHOOTING_ABILITY', 'STEALTH_ABILITY']
MAX_MONEY = 2_000_000_000
# VEH_MOD_ID holds (mod index + 1) per mod type, 0 = stock. Best levels every mod kit has:
# engine 4, brakes 3, transmission 3, armour 100%, turbo, xenon lights.
UPGRADES = {11: 4, 12: 3, 13: 3, 16: 5, 18: 1, 22: 1}
HERE = Path(__file__).resolve().parent.parent
VEHICLES = [HERE / 'electron' / 'smsm_gta5_vehicles.json', HERE / 'app' / 'electron' / 'smsm_gta5_vehicles.json']


def oaat(data, h):
    for c in data:
        h = (h + (c - 256 if c > 127 else c)) & 0xFFFFFFFF
        h = (h + (h << 10)) & 0xFFFFFFFF
        h ^= h >> 6
    h = (h + (h << 3)) & 0xFFFFFFFF
    h ^= h >> 11
    return (h + (h << 15)) & 0xFFFFFFFF


def joaat(text, lower=False):
    return oaat((text.lower() if lower else text).encode(), 0)


def _aes(data, encrypt):
    size = (len(data) - BODY) // 16 * 16
    cipher = Cipher(algorithms.AES(KEY), modes.ECB())
    work = cipher.encryptor() if encrypt else cipher.decryptor()
    data[BODY:BODY + size] = work.update(bytes(data[BODY:BODY + size])) + work.finalize()


def load(path):
    data = bytearray(Path(path).read_bytes())
    if len(data) < 0x200 or data[:3] != b'\0\0\0':
        raise SystemExit('ليس ملف حفظ قراند 5 للبلايستيشن 4')
    if data[BODY:BODY + 4] != b'PSIN':
        _aes(data, False)
    if data[BODY:BODY + 4] != b'PSIN':
        raise SystemExit('ما قدرت أفك تشفير ملف قراند 5')
    return data


def save(path, data):
    out = bytearray(data)
    seed = oaat(bytes(out[0:4][::-1]), 0)
    struct.pack_into('>I', out, 0x104, oaat(bytes(out[4:0x104]), seed))
    pos = BODY
    while True:
        at = out.find(b'CHKS\0\0\0\x14', pos)
        if at < 0:
            break
        size = struct.unpack_from('>I', out, at + 8)[0]
        out[at + 8:at + 16] = bytes(8)
        start = at - size + 0x14
        struct.pack_into('>II', out, at + 8, size, oaat(bytes(out[start:start + size]), 0x3FAC7125))
        pos = at + 0x14
    _aes(out, True)
    Path(path).write_bytes(out)


class Save:
    def __init__(self, data):
        self.d = data
        self.psin = data.find(b'PSIN', BODY)
        pmap = data.find(b'PMAP', BODY)
        psch = data.find(b'PSCH', BODY)
        _, count = struct.unpack_from('>iH', data, pmap + 8)
        self.blocks = [struct.unpack_from('>IiiI', data, pmap + 16 + i * 16) for i in range(count)]
        self.structs = {}
        for i in range(struct.unpack_from('>I', data, psch + 8)[0]):
            key, offset = struct.unpack_from('>II', data, psch + 12 + i * 8)
            at = psch + offset
            head = struct.unpack_from('>I', data, at)[0]
            if head >> 24:
                continue
            members = []
            for j in range(head & 0xFFFF):
                name, kind, sub, low, ref = struct.unpack_from('>IBBHI', data, at + 12 + j * 12)
                members.append((name, kind, low + ((sub >> 6) << 16), ref))
            self.structs[key] = members
        self.main = None
        for key, offset, _, size in self.blocks:
            if any(m[0] == joaat('VEHICLE_GEN_SAVED_DATA_STRUCT') for m in self.structs.get(key, ())):
                self.main = (key, self.psin + offset)
            if size >= 4096 and key in self.structs and not self.structs[key][0][3] \
                    and len(self.structs[key]) == 2 and self.structs[key][1][2] == 4:
                stats = self.psin + offset
                if self._stat_index(stats, size):
                    self.stats_at, self.stats_size = stats, size
        if not self.main or not hasattr(self, 'stats_at'):
            raise SystemExit('ما لقيت بيانات القصة داخل الحفظ')

    def _stat_index(self, at, size):
        cash = joaat('SP0_TOTAL_CASH', True)
        index = {}
        for pos in range(at, at + size, 8):
            index[struct.unpack_from('>I', self.d, pos)[0]] = pos + 4
        if cash not in index:
            return False
        self.stat_pos = index
        return True

    def stat(self, name):
        pos = self.stat_pos.get(joaat(name, True))
        return None if pos is None else struct.unpack_from('>i', self.d, pos)[0]

    def set_stat(self, name, value):
        pos = self.stat_pos.get(joaat(name, True))
        if pos is not None:
            struct.pack_into('>i', self.d, pos, value)

    def member(self, struct_key, base, name):
        for key, kind, offset, ref in self.structs[struct_key]:
            if key == joaat(name):
                return kind, base + offset, ref
        raise KeyError(name)

    def elements(self, struct_key, base):
        """Members of an array struct, in memory order."""
        return [(kind, base + offset, ref) for _, kind, offset, ref in
                sorted(self.structs[struct_key], key=lambda m: m[2])]

    def garage(self):
        kind, at, ref = self.member(self.main[0], self.main[1], 'VEHICLE_GEN_SAVED_DATA_STRUCT')
        kind, at, ref = self.member(ref, at, 'DYANMIC_DATA')
        return [(slot, base, sref) for slot, (_, base, sref) in enumerate(self.elements(ref, at))]

    def car(self, sref, base, name):
        kind, at, _ = self.member(sref, base, name)
        if kind == 11:
            return self.d[at:at + 16].split(b'\0')[0].decode('latin1')
        return struct.unpack_from('>i', self.d, at)[0]

    def set_car(self, sref, base, name, value):
        kind, at, _ = self.member(sref, base, name)
        if kind == 11:
            text = value.encode('ascii', 'ignore')[:8]
            self.d[at:at + 16] = text + bytes(16 - len(text))
        else:
            struct.pack_into('>i', self.d, at, value)

    def array(self, sref, base, name):
        kind, at, ref = self.member(sref, base, name)
        return [pos for _, pos, _ in self.elements(ref, at)]

    def mods(self, sref, base):
        return self.array(sref, base, 'VEH_MOD_ID')


# Garage vehicle fields (DYANMIC_DATA) and the values the game accepts for each.
CAR_FIELDS = {
    'iColour1': (0, 160), 'iColour2': (0, 160), 'iColourExtra1': (0, 160), 'iColourExtra2': (0, 160),
    'iCustomR': (0, 255), 'iCustomG': (0, 255), 'iCustomB': (0, 255),
    'iNeonR': (0, 255), 'iNeonG': (0, 255), 'iNeonB': (0, 255),
    'iTyreR': (0, 255), 'iTyreG': (0, 255), 'iTyreB': (0, 255),
    'iPlateIndex': (0, 12), 'iWindowTintColour': (-1, 6), 'iWheelType': (0, 12), 'iLivery': (-1, 30),
}
# iFlags bits the game reads when it spawns the vehicle (vehicle_gen_controller):
# 9 bulletproof tyres, 12 custom secondary colour, 13 custom primary colour, 28-31 neon left/right/front/back.
CAR_FLAGS = (9, 12, 13, 28, 29, 30, 31)


def vehicles():
    for path in VEHICLES:
        if path.is_file():
            return json.loads(path.read_text(encoding='utf-8'))
    return []


def car_state(save_data, sref, base, known):
    state = {name: save_data.car(sref, base, name) for name in CAR_FIELDS}
    flags = save_data.car(sref, base, 'iFlags') & 0xFFFFFFFF
    return {'model': known.get('name'), 'name': known.get('display'), 'type': known.get('type'),
            'plate': save_data.car(sref, base, 'tlPlateText'), 'fields': state,
            'flags': {str(bit): bool(flags >> bit & 1) for bit in CAR_FLAGS},
            'mods': [struct.unpack_from('>i', save_data.d, pos)[0] for pos in save_data.mods(sref, base)],
            'vars': [struct.unpack_from('>i', save_data.d, pos)[0] for pos in save_data.array(sref, base, 'VEH_MOD_VAR')]}


# The 44 base weapon slots (selector.c restores slot i from WEAPON_IN_SLOT_i) and the ammo to put in each.
WEAPON_SLOTS = {
    1: ('KNIFE', 0), 2: ('NIGHTSTICK', 0), 3: ('HAMMER', 0), 4: ('BAT', 0), 5: ('CROWBAR', 0), 6: ('GOLFCLUB', 0),
    7: ('STUNGUN', 0), 8: ('PISTOL', 9999), 9: ('COMBATPISTOL', 9999), 10: ('APPISTOL', 9999), 11: ('MICROSMG', 9999),
    12: ('SMG', 9999), 13: ('ASSAULTRIFLE', 9999), 14: ('CARBINERIFLE', 9999), 15: ('ADVANCEDRIFLE', 9999), 16: ('MG', 9999),
    17: ('COMBATMG', 9999), 18: ('PUMPSHOTGUN', 9999), 19: ('SAWNOFFSHOTGUN', 9999), 20: ('ASSAULTSHOTGUN', 9999),
    21: ('SNIPERRIFLE', 9999), 22: ('HEAVYSNIPER', 9999), 23: ('GRENADELAUNCHER', 20), 24: ('RPG', 20), 25: ('MINIGUN', 9999),
    26: ('GRENADE', 25), 27: ('STICKYBOMB', 25), 28: ('SMOKEGRENADE', 25), 29: ('MOLOTOV', 25), 30: ('FIREEXTINGUISHER', 2000),
    31: ('PETROLCAN', 4500), 36: ('ASSAULTSMG', 9999), 37: ('BULLPUPSHOTGUN', 9999), 38: ('PISTOL50', 9999),
}
# DLC slots keep whatever weapon the game put there; only the ammo is topped up (by weapon kind).
DLC_AMMO = {'PROXMINE': 5, 'HOMINGLAUNCHER': 10, 'GRENADELAUNCHERSMOKE': 20, 'FIREWORK': 20, 'RAILGUN': 20, 'FLARE': 25,
            'SNOWBALL': 10, 'PIPEBOMB': 10, 'COMPACTLAUNCHER': 20}

# Weapons that come with updates (shown by name when a DLC slot holds one).
DLC_WEAPONS = ['BOTTLE', 'SNSPISTOL', 'GUSENBERG', 'HEAVYPISTOL', 'SPECIALCARBINE', 'BULLPUPRIFLE', 'DAGGER', 'VINTAGEPISTOL', 'MUSKET',
               'HEAVYSHOTGUN', 'MARKSMANRIFLE', 'PROXMINE', 'HOMINGLAUNCHER', 'COMBATPDW', 'KNUCKLE', 'MACHETE', 'HATCHET', 'MARKSMANPISTOL',
               'MACHINEPISTOL', 'FIREWORK', 'RAILGUN', 'FLAREGUN', 'SWITCHBLADE', 'REVOLVER', 'COMPACTRIFLE', 'DBSHOTGUN', 'MINISMG',
               'PIPEBOMB', 'POOLCUE', 'WRENCH', 'AUTOSHOTGUN', 'BATTLEAXE', 'COMPACTLAUNCHER', 'FLASHLIGHT', 'SNOWBALL', 'FLARE', 'BZGAS', 'BALL']

# Director Mode unlock bitsets (director_mode.c): how many characters / places each one holds.
DIRECTOR_BITS = {'BitsetCharacterStoryUnlock': 28, 'BitsetCharacterHeistUnlock': 13, 'BitsetCharacterSpecialUnlock': 13,
                 'BitsetCharacterAnimalUnlock': 22, 'BitsetTravelLocationRevealed': 30}


def director(save_data, unlock=False):
    _, at, ref = save_data.member(save_data.main[0], save_data.main[1], 'DIRECTOR_SAVED_STRUCT')
    out = {}
    for name, count in DIRECTOR_BITS.items():
        pos = save_data.member(ref, at, name)[1]
        value = struct.unpack_from('>i', save_data.d, pos)[0]
        if unlock:
            value |= (1 << count) - 1
            struct.pack_into('>i', save_data.d, pos, value)
        out[name] = [bin(value & ((1 << count) - 1)).count('1'), count]
    return out


TATTOO_MASKS = {'0': [0x1FFFFF], '1': [0xFFEFFFFF, 0xFF], '2': [0xFFFFFFFF, 0x3]}
PROPERTY_NONE = 145


def _bits(value):
    return bin(value & 0xFFFFFFFF).count('1')


def tattoo_words(save_data, key):
    _, at, ref = save_data.member(save_data.main[0], save_data.main[1], 'TATTOOS_ARRAY')
    _, cat, cref = save_data.member(ref, at, f'SP{key}')
    _, uat, uref = save_data.member(cref, cat, 'UNLOCKED')
    return [pos for _, pos, _ in save_data.elements(uref, uat)]


def tattoos(save_data, key, unlock=False):
    d = save_data.d
    words = tattoo_words(save_data, key)
    have = total = 0
    for pos, mask in zip(words, TATTOO_MASKS[key]):
        value = struct.unpack_from('>I', d, pos)[0]
        if unlock:
            value |= mask
            struct.pack_into('>I', d, pos, value)
        have += _bits(value & mask)
        total += _bits(mask)
    return have, total


def properties(save_data, buy=None):
    """PROPERTIES_SAVED_DATA.OwnershipData: owner 0/1/2, 145 = for sale. buy = {name: owner} only for unowned ones."""
    d = save_data.d
    _, at, ref = save_data.member(save_data.main[0], save_data.main[1], 'PROPERTIES_SAVED_DATA')
    _, oat, oref = save_data.member(ref, at, 'OwnershipData')
    out, done = {}, []
    for name in PROPERTIES:
        try:
            _, pat, pref = save_data.member(oref, oat, name)
        except KeyError:
            continue
        opos = save_data.member(pref, pat, 'propertyOwner')[1]
        bpos = save_data.member(pref, pat, 'bit')[1]
        owner = struct.unpack_from('>i', d, opos)[0]
        want = (buy or {}).get(name)
        if owner == PROPERTY_NONE and str(want) in CHARACTERS:
            owner = int(want)
            struct.pack_into('>i', d, opos, owner)
            struct.pack_into('>i', d, bpos, struct.unpack_from('>i', d, bpos)[0] | 1)
            done.append(f'property {name}')
        out[name] = owner if owner in (0, 1, 2) else None
    return out, done


PROPERTIES = ['PROPERTY_TOWING_IMPOUND', 'PROPERTY_TAXI_LOT', 'PROPERTY_ARMS_TRAFFICKING', 'PROPERTY_SONAR_COLLECTIONS',
              'PROPERTY_CAR_MOD_SHOP', 'PROPERTY_CINEMA_VINEWOOD', 'PROPERTY_CINEMA_DOWNTOWN', 'PROPERTY_CINEMA_MORNINGWOOD',
              'PROPERTY_GOLF_CLUB', 'PROPERTY_CAR_SCRAP_YARD', 'PROPERTY_WEED_SHOP', 'PROPERTY_BAR_TEQUILALA',
              'PROPERTY_BAR_PITCHERS', 'PROPERTY_BAR_HEN_HOUSE', 'PROPERTY_BAR_HOOKIES', 'PROPERTY_BAR_STRIP_CLUB']


# Collectibles: 50 each, a bit per item (two words) and the count stat the game shows.
COLLECTIBLES = {
    'letters': ('LETTER_SCRAPS_SAVED_STRUCT', ['GLOBAL_SCRAP_DATA_iScrap0to31', 'GLOBAL_SCRAP_DATA_iScrap32to63'], 'NUM_HIDDEN_PACKAGES_0'),
    'spaceship': ('SPACESHIP_PARTS_SAVED_STRUCT', ['GLOBAL_SCRAP_DATA_iScrap0to31', 'GLOBAL_SCRAP_DATA_iScrap32to63'], 'NUM_HIDDEN_PACKAGES_1'),
    'monkeys': ('PHOTOGRAPHY_MONKEY_FLAGS', ['PHOTOGRAPHY_MONKEY_FLAGS_1', 'PHOTOGRAPHY_MONKEY_FLAGS_2'], 'NUM_HIDDEN_PACKAGES_6'),
}
COLLECT_MASKS = [0xFFFFFFFF, 0x3FFFF]  # 32 + 18 = 50


def collectibles(save_data, want=()):
    d = save_data.d
    out, done = {}, []
    for key, (struct_name, words, stat) in COLLECTIBLES.items():
        try:
            _, at, ref = save_data.member(save_data.main[0], save_data.main[1], struct_name)
            spots = [save_data.member(ref, at, name)[1] for name in words]
        except KeyError:
            continue
        if key in want:
            for pos, mask in zip(spots, COLLECT_MASKS):
                struct.pack_into('>I', d, pos, struct.unpack_from('>I', d, pos)[0] | mask)
            if save_data.stat(stat) is not None:
                save_data.set_stat(stat, 50)
            done.append(f'collect {key}')
        out[key] = [sum(_bits(struct.unpack_from('>I', d, pos)[0] & mask) for pos, mask in zip(spots, COLLECT_MASKS)), 50]
    return out, done


def completion(save_data, finish=False):
    """The 100% checklist: every entry with a weight counts. finish marks them all done."""
    d = save_data.d
    _, at, ref = save_data.member(save_data.main[0], save_data.main[1], 'COMP_PERCENT_SAVED_ARRAY')
    _, lat, lref = save_data.member(ref, at, 'struct_g_CompletionPercentage')
    have = total = 0
    for _, pos, sref in save_data.elements(lref, lat):
        try:
            weight = struct.unpack_from('>f', d, save_data.member(sref, pos, 'CompPercentage_Weighting')[1])[0]
            mark = save_data.member(sref, pos, 'Marked_as_Completed')[1]
        except KeyError:
            continue
        if weight <= 0:
            continue
        total += 1
        if finish:
            struct.pack_into('>i', d, mark, 1)
        have += 1 if struct.unpack_from('>i', d, mark)[0] else 0
    ppos = save_data.member(ref, at, 'Game_Complete_Percentage')[1]
    if finish:
        struct.pack_into('>f', d, ppos, 100.0)
    return {'percent': round(struct.unpack_from('>f', d, ppos)[0], 1), 'done': have, 'all': total}


def _weapon_name(value):
    for name, _ in WEAPON_SLOTS.values():
        if joaat(f'WEAPON_{name}', True) == value & 0xFFFFFFFF:
            return name
    return None


def people_parts(save_data):
    """Per character: health %, armour, wanted level, special ability, weapon slots, clothes groups."""
    d = save_data.d
    kind, info, iref = save_data.member(save_data.main[0], save_data.main[1], 'PP_INFO_STRUCT')
    arr = lambda name: [pos for _, pos, _ in save_data.elements(save_data.member(iref, info, name)[2], save_data.member(iref, info, name)[1])]
    health, armour, wanted, special = arr('HEALTH_PERCENTAGE'), arr('ARMOUR'), arr('LAST_KNOWN_WANTED'), arr('SPEC_AB_UNLOCK')
    _, wat, wref = save_data.member(iref, info, 'WEAPONS')
    weapons = save_data.elements(wref, wat)
    _, cat, cref = save_data.member(save_data.main[0], save_data.main[1], 'COMPONENTS_ARRAY')
    parts = {}
    for key in CHARACTERS:
        c = int(key)
        _, base, sref = weapons[c]
        slots = {}
        for part, count in (('WEAPON_INFO', 44), ('DLC_INFO', 50)):
            _, pat, pref = save_data.member(sref, base, part)
            for i in range(count):
                try:
                    slots[(part, i)] = (save_data.member(pref, pat, f'WEAPON_IN_SLOT_{i}')[1], save_data.member(pref, pat, f'AMMO_IN_SLOT_{i}')[1])
                except KeyError:
                    break
        _, gat, gref = save_data.member(cref, cat, f'SP{c}')
        clothes = []
        for _, gpos, gsref in save_data.elements(gref, gat):
            try:
                clothes.append((save_data.member(gsref, gpos, 'AVAILABLE')[1], save_data.member(gsref, gpos, 'ACQUIRED')[1]))
            except KeyError:
                pass
        parts[key] = {'health': health[c], 'armour': armour[c], 'wanted': wanted[c], 'special': special[c], 'slots': slots, 'clothes': clothes}
    return parts


def people_state(save_data):
    d = save_data.d
    i32 = lambda pos: struct.unpack_from('>i', d, pos)[0]
    out = {}
    for key, part in people_parts(save_data).items():
        have = [i for (kind, i), (wpos, _) in part['slots'].items() if kind == 'WEAPON_INFO' and i in WEAPON_SLOTS
                and _weapon_name(i32(wpos)) == WEAPON_SLOTS[i][0]]
        bits = lambda value: bin(value & 0xFFFFFFFF).count('1')
        dlc = {joaat(f'WEAPON_{n}', True) & 0xFFFFFFFF: n for n in DLC_WEAPONS}
        owned = [WEAPON_SLOTS[i][0] for i in sorted(have)]
        owned += [dlc[i32(wpos) & 0xFFFFFFFF] for (kind, i), (wpos, _) in sorted(part['slots'].items())
                  if kind == 'DLC_INFO' and (i32(wpos) & 0xFFFFFFFF) in dlc]
        out[key] = {
            'health': round(struct.unpack_from('>f', d, part['health'])[0]),
            'armour': i32(part['armour']), 'wanted': i32(part['wanted']),
            'special': save_data.stat(f'SP{key}_SPECIAL_ABILITY_UNLOCKED'),
            'weapons': len(have), 'weaponsAll': len(WEAPON_SLOTS), 'weaponList': owned,
            'clothes': sum(bits(i32(acq) & i32(av)) for av, acq in part['clothes']),
            'clothesAll': sum(bits(i32(av)) for av, _ in part['clothes']),
        }
        out[key]['tattoos'], out[key]['tattoosAll'] = tattoos(save_data, key)
    return out


def edit_people(save_data, changes):
    d = save_data.d
    i32 = lambda pos: struct.unpack_from('>i', d, pos)[0]
    done = []
    parts = people_parts(save_data)
    for key, want in (changes or {}).items():
        if key not in CHARACTERS or not isinstance(want, dict):
            continue
        part = parts[key]
        if want.get('health'):
            struct.pack_into('>f', d, part['health'], 100.0)
        if want.get('armour'):
            struct.pack_into('>i', d, part['armour'], 100)
        if want.get('wanted'):
            struct.pack_into('>i', d, part['wanted'], 0)
        if want.get('special'):
            struct.pack_into('>i', d, part['special'], 100)
            save_data.set_stat(f'SP{key}_SPECIAL_ABILITY_UNLOCKED', 100)
        if want.get('weapons'):
            for i, (name, _) in WEAPON_SLOTS.items():
                wpos, _ = part['slots'][('WEAPON_INFO', i)]
                if not i32(wpos):
                    struct.pack_into('>I', d, wpos, joaat(f'WEAPON_{name}', True) & 0xFFFFFFFF)
        if want.get('weapons') or want.get('ammo'):
            names = {joaat(f'WEAPON_{n}', True) & 0xFFFFFFFF: n for n in list(DLC_AMMO)}
            for (kind, i), (wpos, apos) in part['slots'].items():
                value = i32(wpos) & 0xFFFFFFFF
                if not value:
                    continue
                if kind == 'WEAPON_INFO' and i in WEAPON_SLOTS:
                    ammo = WEAPON_SLOTS[i][1]
                elif kind == 'DLC_INFO':
                    ammo = DLC_AMMO.get(names.get(value), 9999 if i32(apos) > 0 else 0)
                else:
                    continue
                if ammo > i32(apos):
                    struct.pack_into('>i', d, apos, ammo)
        if want.get('clothes'):
            for av, acq in part['clothes']:
                struct.pack_into('>i', d, acq, i32(acq) | i32(av))
        if want.get('tattoos'):
            tattoos(save_data, key, True)
        done.append(f'people {key}')
    return done


SPAWN_SLOT, SPAWN_GEN = 21, 24  # the game's "last vehicle" generator: spawns at its saved spot on load


def _floats(save_data, ref, at, name):
    _, cat, cref = save_data.member(ref, at, name)
    return [pos for _, pos, _ in save_data.elements(cref, cat)]


def _save_house(save_data):
    """Engine block with where the game puts the player on load: (position offset, heading offset)."""
    pos_hash, heading_hash = 0x3BFBBDA9, 0x9637B599
    for key, offset, _, _ in save_data.blocks:
        members = {m[0]: m[2] for m in save_data.structs.get(key, ())}
        if pos_hash in members and heading_hash in members:
            base = save_data.psin + offset
            return base + members[pos_hash], base + members[heading_hash]
    return None


def spawn_spot(save_data):
    """Where the player appears when this save loads: (x, y, z, heading) or None."""
    found = _save_house(save_data)
    if not found:
        return None
    x, y, z = struct.unpack_from('>3f', save_data.d, found[0])
    heading = struct.unpack_from('>f', save_data.d, found[1])[0]
    return (x, y, z, heading) if any((x, y, z)) else None


SPAWN_TYPES = ('CAR', 'BIKE', 'QUADBIKE', 'BICYCLE', 'HELI', 'PLANE')


def spawn(save_data, name, models):
    """Put vehicle `name` right where the player appears on load: startup_positioning seats the
    player in any generated vehicle within 2.5 m of that spot (and lets the vehicle spawn there)."""
    wanted = models.get(name)
    if not wanted or wanted['type'] not in SPAWN_TYPES:
        raise SystemExit(f'مركبة ما تنفع: {name}')
    spot = spawn_spot(save_data)
    if not spot:
        raise SystemExit('ما لقيت مكان اللاعب داخل التخزينة')
    x, y, z, heading = spot
    _, vat, vref = save_data.member(save_data.main[0], save_data.main[1], 'VEHICLE_GEN_SAVED_DATA_STRUCT')
    _, base, sref = save_data.garage()[SPAWN_SLOT]
    d = save_data.d
    save_data.set_car(sref, base, 'eModel', wanted['hash'])
    for pos in save_data.mods(sref, base) + save_data.array(sref, base, 'VEH_MOD_VAR'):
        struct.pack_into('>i', d, pos, 0)
    save_data.set_car(sref, base, 'iLivery', -1)
    if wanted.get('wheel') is not None:
        save_data.set_car(sref, base, 'iWheelType', wanted['wheel'])
    coords = _floats(save_data, vref, vat, 'DYNAMIC_COORDS')[SPAWN_SLOT * 3:SPAWN_SLOT * 3 + 3]
    for pos, value in zip(coords, (x, y, z)):
        struct.pack_into('>f', d, pos, value)
    struct.pack_into('>f', d, _floats(save_data, vref, vat, 'DYANMIC_HEAD')[SPAWN_SLOT], heading)
    # 0 = no owner record: vehicle_gen_controller only sends the last vehicle to the impound when this is
    # above 3 (146 = "nobody's car") and 17 game hours passed since MISSVEH_TIME, which is old in a loaded save.
    struct.pack_into('>i', d, _floats(save_data, vref, vat, 'PLAYER_VEH')[SPAWN_SLOT], 0)
    struct.pack_into('>i', d, _floats(save_data, vref, vat, 'VEHICLE_GEN_PROPERTIES')[SPAWN_GEN], 1)  # active, not yet created
    # The name shown in Load Game: the vehicle, then the old completion part "(100.0%)".
    old = bytes(d[4:0x104]).decode('utf-16-le', 'ignore').split(chr(0))[0].strip()
    tail = old[old.rfind('('):] if '(' in old else ''
    title = f"{wanted.get('display') or name} {tail}".strip()[:120]
    d[4:0x104] = title.encode('utf-16-le')[:0x100].ljust(0x100, bytes(1))
    return [f'spawn {name}', f'title {title}']


def inspect(path):
    save_data = Save(load(path))
    by_hash = {v['hash']: v for v in vehicles()}
    money = {key: save_data.stat(f'SP{key}_TOTAL_CASH') for key in CHARACTERS}
    skills = {key: {s: save_data.stat(f'SP{key}_{s}') for s in SKILLS} for key in CHARACTERS}
    cars = []
    try:  # DYNAMIC_COORDS: x, y, z per slot (only the free-parking slots have one)
        _, vat, vref = save_data.member(save_data.main[0], save_data.main[1], 'VEHICLE_GEN_SAVED_DATA_STRUCT')
        _, cat, cref = save_data.member(vref, vat, 'DYNAMIC_COORDS')
        spots = [struct.unpack_from('>f', save_data.d, pos)[0] for _, pos, _ in save_data.elements(cref, cat)]
    except KeyError:
        spots = []
    for slot, base, sref in save_data.garage():
        model = save_data.car(sref, base, 'eModel')
        if not model:
            continue
        car = {'slot': slot, 'hash': model, **car_state(save_data, sref, base, by_hash.get(model, {}))}
        if slot < len(spots) // 3 and any(spots[slot * 3:slot * 3 + 3]):
            car['coords'] = [round(v, 1) for v in spots[slot * 3:slot * 3 + 3]]  # parked somewhere in the world
        cars.append(car)
    spot = spawn_spot(save_data)
    title = bytes(save_data.d[4:0x104]).decode('utf-16-le', 'ignore').split(chr(0))[0].strip()
    print(json.dumps({'game': 'gta5', 'title': title, 'money': money, 'skills': skills, 'people': people_state(save_data), 'director': director(save_data), 'properties': properties(save_data)[0], 'collect': collectibles(save_data)[0], 'completion': completion(save_data), 'garage': cars,
                      'spawn': {'at': [round(v, 1) for v in spot[:3]]} if spot else None},
                     ensure_ascii=False))


def edit_car(save_data, sref, base, edit, models):
    data = save_data.d
    current = save_data.car(sref, base, 'eModel')
    if not current:
        raise SystemExit(f"الخانة {edit['slot']} فاضية")
    mods = save_data.mods(sref, base)
    variations = save_data.array(sref, base, 'VEH_MOD_VAR')
    if edit.get('model'):
        wanted = models.get(edit['model'])
        if not wanted:
            raise SystemExit(f"مركبة غير معروفة: {edit['model']}")
        old = next((v for v in models.values() if v['hash'] == current), None)
        if old and old['type'] != wanted['type'] and {old['type'], wanted['type']} - {'CAR', 'BIKE', 'QUADBIKE'}:
            raise SystemExit('لازم البديل من نفس النوع (سيارة / هليكوبتر / طيارة / قارب)')
        save_data.set_car(sref, base, 'eModel', wanted['hash'])
        for pos in mods + variations:  # the old car's parts don't fit the new one
            struct.pack_into('>i', data, pos, 0)
        save_data.set_car(sref, base, 'iLivery', -1)
        if wanted.get('wheel') is not None:
            save_data.set_car(sref, base, 'iWheelType', wanted['wheel'])
    if edit.get('plate') is not None:
        text = ''.join(c for c in str(edit['plate']).upper() if c.isascii() and (c.isalnum() or c == ' '))[:8]
        save_data.set_car(sref, base, 'tlPlateText', text)
    for name, value in (edit.get('set') or {}).items():
        if name in CAR_FIELDS and isinstance(value, int):
            low, high = CAR_FIELDS[name]
            save_data.set_car(sref, base, name, max(low, min(value, high)))
    for key, value in (edit.get('mods') or {}).items():
        index = int(key)
        if 0 <= index < len(mods) and isinstance(value, int):
            struct.pack_into('>i', data, mods[index], max(0, min(value, 80)))
    for index, value in enumerate((edit.get('vars') or [])[:len(variations)]):
        if value is not None:
            struct.pack_into('>i', data, variations[index], 1 if value else 0)
    if edit.get('flags'):
        flags = save_data.car(sref, base, 'iFlags') & 0xFFFFFFFF
        for key, on in edit['flags'].items():
            bit = int(key)
            if bit in CAR_FLAGS:
                flags = flags | (1 << bit) if on else flags & ~(1 << bit)
        save_data.set_car(sref, base, 'iFlags', struct.unpack('>i', struct.pack('>I', flags))[0])
    if edit.get('upgrades'):
        model = next((v for v in models.values() if v['hash'] == save_data.car(sref, base, 'eModel')), {})
        have = model.get('mods') or {}
        for index, level in UPGRADES.items():
            count = 1 if index in (18, 22) else have.get(str(index), 0)
            if count:
                struct.pack_into('>i', data, mods[index], min(level, count))


def apply(path, output, changes_path):
    changes = json.loads(Path(changes_path).read_text(encoding='utf-8'))
    data = load(path)
    save_data = Save(data)
    done = []
    for key, value in (changes.get('money') or {}).items():
        if key in CHARACTERS:
            save_data.set_stat(f'SP{key}_TOTAL_CASH', max(0, min(int(value), MAX_MONEY)))
            done.append(f'money {key}')
    for key in changes.get('skills') or []:
        if key in CHARACTERS:
            for skill in SKILLS:
                save_data.set_stat(f'SP{key}_{skill}', 100)
            done.append(f'skills {key}')
    done += edit_people(save_data, changes.get('people'))
    if changes.get('director'):
        director(save_data, True)
        done.append('director')
    if isinstance(changes.get('properties'), dict):
        done += properties(save_data, changes['properties'])[1]
    if changes.get('collect'):
        done += collectibles(save_data, set(changes['collect']))[1]
    if changes.get('completion'):
        completion(save_data, True)
        done.append('completion')
    models = {v['name']: v for v in vehicles()}
    if changes.get('spawn'):  # before the garage edits, so the new car can be painted too
        done += spawn(save_data, str(changes['spawn']), models)
    slots = {slot: (base, sref) for slot, base, sref in save_data.garage()}
    for edit in changes.get('garage') or []:
        base, sref = slots[int(edit['slot'])]
        edit_car(save_data, sref, base, edit, models)
        done.append(f"garage {edit['slot']}")
    save(output, data)
    print(json.dumps({'ok': True, 'changed': done}, ensure_ascii=False))


def main(argv):
    if len(argv) >= 2 and argv[0] == 'inspect':
        inspect(argv[1])
    elif len(argv) >= 4 and argv[0] == 'apply':
        apply(argv[1], argv[2], argv[3])
    else:
        print(__doc__)
        return 2
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
