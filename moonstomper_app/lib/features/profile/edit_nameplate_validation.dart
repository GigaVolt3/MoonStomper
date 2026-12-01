// Validation, payload building and metadata parsing for the nameplate editor.
//
// PRJ-87 slice 1: pure functions moved verbatim from
// edit_nameplate_dialog.dart. Messages, order and shapes are unchanged.

/// Returns the validation error for the given inputs, or null when valid.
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

/// Builds the POST body for the profile update endpoint.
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
}) {
  return <String, dynamic>{
    'game_username': ign,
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

/// Maps a metadata list to strings and guarantees a leading 'None' option.
List<String> parseNameplateMetadataList(List raw) {
  final List<String> parsed = raw.map((e) => e.toString()).toList();
  if (!parsed.contains('None')) parsed.insert(0, 'None');
  return parsed;
}

/// Narrows a metadata users list to typed maps.
List<Map<String, dynamic>> parseRegisteredUsers(List raw) {
  return raw
      .whereType<Map>()
      .map((u) => Map<String, dynamic>.from(u))
      .toList();
}

/// Resolves a user id to its display name ('IGN (@username)') when known.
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
