import '../api/api_client.dart';
import '../api/api_endpoints.dart';



class UserResolverService {
  UserResolverService._();

  static final Map<String, String> _idToDisplayName = <String, String>{};
  static final Map<String, String> _idToIgn = <String, String>{};
  static final Map<String, String> _idToDiscordName = <String, String>{};
  static bool _isPrewarming = false;
  static bool _hasPrewarmed = false;


  static void registerUser({
    required String userId,
    String? ign,
    String? username,
    String? gameUid,
  }) {
    final String cleanId = userId.trim();
    if (cleanId.isEmpty) return;

    final String cleanIgn = (ign ?? '').trim();
    final String cleanUsername = (username ?? '').trim();

    if (cleanIgn.isNotEmpty) {
      _idToIgn[cleanId] = cleanIgn;
    }
    if (cleanUsername.isNotEmpty) {
      _idToDiscordName[cleanId] = cleanUsername;
    }

    if (cleanIgn.isNotEmpty && cleanUsername.isNotEmpty && cleanIgn.toLowerCase() != cleanUsername.toLowerCase()) {
      _idToDisplayName[cleanId] = '$cleanIgn (@$cleanUsername)';
    } else if (cleanIgn.isNotEmpty) {
      _idToDisplayName[cleanId] = cleanIgn;
    } else if (cleanUsername.isNotEmpty) {
      _idToDisplayName[cleanId] = '@$cleanUsername';
    }
  }





  static String resolve(dynamic rawInput, {String fallback = 'Wanderer'}) {
    if (rawInput == null) return fallback;
    final String raw = rawInput.toString().trim();
    if (raw.isEmpty) return fallback;

    // A 3v3 team is three players joined by "|".
    if (raw.contains('|') && raw.contains('§')) {
      return raw
          .split('|')
          .map((String player) => resolve(player, fallback: fallback))
          .join(', ');
    }

    if (raw.contains('§')) {
      final List<String> parts = raw.split('§');
      final String uid = parts.isNotEmpty ? parts[0].trim() : '';
      final String uName = parts.length > 1 ? parts[1].trim() : '';
      final String iName = parts.length > 2 ? parts[2].trim() : '';

      if (uid.isNotEmpty) {
        registerUser(userId: uid, ign: iName, username: uName);
      }

      if (iName.isNotEmpty && uName.isNotEmpty && iName.toLowerCase() != uName.toLowerCase()) {
        return '$iName (@$uName)';
      }
      if (iName.isNotEmpty) return iName;
      if (uName.isNotEmpty) return '@$uName';
      if (uid.isNotEmpty && _idToDisplayName.containsKey(uid)) {
        return _idToDisplayName[uid]!;
      }
      return fallback;
    }


    if (_idToDisplayName.containsKey(raw)) {
      return _idToDisplayName[raw]!;
    }
    if (_idToIgn.containsKey(raw)) {
      final String ign = _idToIgn[raw]!;
      final String? uname = _idToDiscordName[raw];
      if (uname != null && uname.isNotEmpty && uname.toLowerCase() != ign.toLowerCase()) {
        return '$ign (@$uname)';
      }
      return ign;
    }
    if (_idToDiscordName.containsKey(raw)) {
      return '@${_idToDiscordName[raw]!}';
    }


    final bool isSnowflake = RegExp(r'^\d{17,21}$').hasMatch(raw);
    if (isSnowflake) {

      if (!_hasPrewarmed) {
        prewarm();
      }
      return fallback;
    }


    return raw;
  }


  static String resolveIgnOrUsername(dynamic rawInput, {String fallback = 'Wanderer'}) {
    if (rawInput == null) return fallback;
    final String raw = rawInput.toString().trim();
    if (raw.isEmpty) return fallback;

    if (raw.contains('§')) {
      final List<String> parts = raw.split('§');
      final String uName = parts.length > 1 ? parts[1].trim() : '';
      final String iName = parts.length > 2 ? parts[2].trim() : '';
      if (iName.isNotEmpty) return iName;
      if (uName.isNotEmpty) return '@$uName';
    }

    if (_idToIgn.containsKey(raw)) return _idToIgn[raw]!;
    if (_idToDiscordName.containsKey(raw)) return '@${_idToDiscordName[raw]!}';

    final bool isSnowflake = RegExp(r'^\d{17,21}$').hasMatch(raw);
    if (isSnowflake) {
      if (!_hasPrewarmed) prewarm();
      return fallback;
    }
    return raw;
  }


  static Future<void> prewarm() async {
    if (_isPrewarming) return;
    _isPrewarming = true;

    try {
      final dynamic res = await ApiClient.instance.get(ApiEndpoints.botMetadata);
      if (res is Map<String, dynamic> && res['users'] is List) {
        final List<dynamic> users = res['users'] as List<dynamic>;
        for (final dynamic item in users) {
          if (item is Map<String, dynamic>) {
            final String id = item['id']?.toString() ?? item['userId']?.toString() ?? '';
            final String ign = item['game_username']?.toString() ?? item['ign']?.toString() ?? '';
            final String username = item['username']?.toString() ?? '';
            final String gameUid = item['game_uid']?.toString() ?? '';
            if (id.isNotEmpty) {
              registerUser(userId: id, ign: ign, username: username, gameUid: gameUid);
            }
          }
        }
      }
      _hasPrewarmed = true;
    } catch (_) {

    } finally {
      _isPrewarming = false;
    }
  }
}
