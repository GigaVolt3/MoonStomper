import '../../core/utils/wwm_name_key.dart';

String? validateNameplateInput({required String ign, required String uid}) {
  if (ign.isEmpty) {
    return 'In-Game Name (IGN) cannot be empty';
  }
  if (ign.length > 30) {
    return 'IGN cannot exceed 30 characters';
  }
  if (uid.isNotEmpty && !RegExp(r'^\d{10}$').hasMatch(uid)) {
    return 'In-Game UID must be exactly 10 digits';
  }
  return null;
}

Map<String, dynamic> buildNameplateUpdatePayload({
  required String ign,
  required String uid,
  required String bio,
  required String sect,
  required String primaryWeapon,
  required String secondaryWeapon,
  required String slot1Name,
  required String slot1Tier,
  required String slot2Name,
  required String slot2Tier,
  required String slot3Name,
  required String slot3Tier,
  required String slot4Name,
  required String slot4Tier,
  required List<String> partners,
  required List<String> disciples,
  String avatarSource = 'auto',
}) {
  return <String, dynamic>{
    'game_username': ign,
    'avatar_source': avatarSource,
    'game_uid': uid,
    'bio': bio,
    'sect': sect,
    'loadout': <String, dynamic>{
      'primary': primaryWeapon,
      'secondary': secondaryWeapon,
    },
    'inner_ways': <String, dynamic>{
      'slot_1': <String, dynamic>{'name': slot1Name, 'tier': slot1Tier},
      'slot_2': <String, dynamic>{'name': slot2Name, 'tier': slot2Tier},
      'slot_3': <String, dynamic>{'name': slot3Name, 'tier': slot3Tier},
      'slot_4': <String, dynamic>{'name': slot4Name, 'tier': slot4Tier},
    },
    'partners': partners,
    'disciples': disciples,
  };
}

/// Comparison key matching the server's nameKey() (see wwmNameKey).
String nameplateNameKey(String value) => wwmNameKey(value);

/// Old sect spellings and their official names (mirrors WWM_ALIASES.sect).
const Map<String, String> nameplateSectAliases = <String, String>{
  'Sectless Wanderer': 'Sectless',
  'No Sect': 'Sectless',
  'Lone Cloud Sect': 'Lone Cloud',
  'Silver Needle Sect': 'Silver Needle',
  'Masked Troupe': 'The Masked Troupe',
  'Nine Mortal Sect': 'Nine Mortal Ways',
};

/// The option in [options] that means the same as [value] (by name key or
/// alias), or null when the list does not know it.
String? nameplateMatchOption(List<String> options, String value,
    {Map<String, String> aliases = const <String, String>{}}) {
  if (value.isEmpty) return null;
  if (options.contains(value)) return value;
  String key = nameplateNameKey(value);
  for (final MapEntry<String, String> a in aliases.entries) {
    if (nameplateNameKey(a.key) == key) {
      key = nameplateNameKey(a.value);
      break;
    }
  }
  for (final String o in options) {
    if (nameplateNameKey(o) == key) return o;
  }
  return null;
}

/// [options] with [current] in it exactly once, so a picker shows the user's
/// saved choice instead of silently replacing it. A listed variant of the
/// same name (different case/spacing) is replaced by the saved spelling.
List<String> nameplateOptionsWith(List<String> options, String current) {
  if (current.isEmpty || options.contains(current)) return options;
  final String key = nameplateNameKey(current);
  final int i = options.indexWhere((String o) => nameplateNameKey(o) == key);
  if (i < 0) return <String>[...options, current];
  return <String>[...options]..[i] = current;
}

/// Server list with 'None' first and duplicates (by name key) removed.
List<String> parseNameplateMetadataList(List raw) {
  final Set<String> seen = <String>{nameplateNameKey('None')};
  final List<String> parsed = <String>['None'];
  for (final dynamic e in raw) {
    final String name = e.toString().trim();
    if (name.isEmpty || !seen.add(nameplateNameKey(name))) continue;
    parsed.add(name);
  }
  return parsed;
}

List<Map<String, dynamic>> parseRegisteredUsers(List raw) {
  return raw.whereType<Map>().map((u) => Map<String, dynamic>.from(u)).toList();
}

String nameplateUserDisplayName(
  String userId,
  List<Map<String, dynamic>> registeredUsers,
) {
  for (final Map<String, dynamic> u in registeredUsers) {
    if (u['id'] == userId) {
      final String ign = u['game_username']?.toString() ?? '';
      final String name = u['username']?.toString() ?? '';
      return ign.isNotEmpty ? '$ign (@$name)' : '@$name';
    }
  }
  return userId;
}
