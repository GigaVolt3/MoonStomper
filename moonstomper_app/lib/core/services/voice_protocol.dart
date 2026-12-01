import 'dart:convert';
import 'dart:typed_data';




const String kVoiceRoom = 'vc-beta';
const String kVoiceRoomPrefix = 'vc-';




String voiceRoomForChannel(String guildId, String channelId) {
  final String cleaned = channelId
      .trim()
      .toLowerCase()
      .replaceAll(RegExp(r'[^a-z0-9-]'), '');
  if (cleaned.isEmpty) return kVoiceRoom;
  final String bounded =
      cleaned.length > 29 ? cleaned.substring(0, 29) : cleaned;
  return '$kVoiceRoomPrefix$bounded';
}



const int kVoiceMeshLimit = 8;
const int kVoiceMaxHops = 4;

const Set<String> kVoiceSignalTypes = <String>{
  'offer',
  'answer',
  'candidate',
  'bye',
  'ping',
};


class VoiceParticipant {
  const VoiceParticipant({
    required this.peerId,
    this.userId = '',
    this.username = 'Wanderer',
    this.muted = false,
    this.deafened = false,
    this.speaking = false,
  });

  final String peerId;
  final String userId;
  final String username;
  final bool muted;
  final bool deafened;
  final bool speaking;

  VoiceParticipant copyWith({
    String? peerId,
    String? userId,
    String? username,
    bool? muted,
    bool? deafened,
    bool? speaking,
  }) {
    return VoiceParticipant(
      peerId: peerId ?? this.peerId,
      userId: userId ?? this.userId,
      username: username ?? this.username,
      muted: muted ?? this.muted,
      deafened: deafened ?? this.deafened,
      speaking: speaking ?? this.speaking,
    );
  }
}


class VoiceSignal {
  const VoiceSignal({
    required this.id,
    required this.from,
    required this.to,
    required this.type,
    this.payload,
  });

  final int id;
  final String from;
  final String to;
  final String type;
  final Map<String, dynamic>? payload;

  bool addressedTo(String peerId) => to == '*' || to == peerId;
}


class VoiceTree {
  const VoiceTree({
    this.root,
    this.parent = const <String, String>{},
    this.children = const <String, List<String>>{},
    this.maxHops = kVoiceMaxHops,
  });

  final String? root;
  final Map<String, String> parent;
  final Map<String, List<String>> children;
  final int maxHops;


  Set<String> neighbors(String selfId) {
    final Set<String> out = <String>{};
    final String? p = parent[selfId];
    if (p != null && p.isNotEmpty) out.add(p);
    for (final String child in children[selfId] ?? const <String>[]) {
      out.add(child);
    }
    return out;
  }
}




class VoiceSessionScope {
  const VoiceSessionScope({
    required this.room,
    required this.guildId,
    required this.channelId,
    required this.username,
    this.userId,
  });

  factory VoiceSessionScope.fromChannel({
    required String guildId,
    required String channelId,
    required String username,
    String? userId,
  }) {
    return VoiceSessionScope(
      room: voiceRoomForChannel(guildId, channelId),
      guildId: guildId,
      channelId: channelId,
      username: username,
      userId: userId,
    );
  }

  final String room;
  final String guildId;
  final String channelId;
  final String username;
  final String? userId;

  VoiceSessionScope copyWithRoom(String newRoom) => VoiceSessionScope(
        room: newRoom,
        guildId: guildId,
        channelId: channelId,
        username: username,
        userId: userId,
      );
}

class VoiceProtocol {
  VoiceProtocol._();



  static String optimizeAudioSdp(String sdp) {
    final RegExp ptRe = RegExp(r'a=rtpmap:(\d+)\s+opus/48000', caseSensitive: false);
    final Match? match = ptRe.firstMatch(sdp);
    if (match == null) return sdp;
    final String pt = match.group(1)!;
    const String fmtp =
        'usedtx=1;useinbandfec=1;maxaveragebitrate=32000;stereo=0;sprop-stereo=0;cbr=0';




    final String newline = sdp.contains('\r\n') ? '\r\n' : '\n';
    final List<String> lines = sdp.split(RegExp(r'\r?\n'));
    final int rtpmap = lines.indexWhere(
        (String l) => l.toLowerCase().startsWith('a=rtpmap:$pt '));
    if (rtpmap < 0) return sdp;
    final int fmtpLine = lines.indexWhere(
        (String l) => l.startsWith('a=fmtp:$pt '));
    if (fmtpLine >= 0) {
      lines[fmtpLine] = 'a=fmtp:$pt $fmtp';
    } else {
      lines.insert(rtpmap + 1, 'a=fmtp:$pt $fmtp');
    }
    return lines.join(newline);
  }



  static bool shouldDial(String selfId, String otherId) =>
      selfId.isNotEmpty && otherId.isNotEmpty && selfId.compareTo(otherId) < 0;

  static List<VoiceParticipant> parsePeers(dynamic raw, {String? selfId}) {
    if (raw is! List) return const <VoiceParticipant>[];
    final List<VoiceParticipant> out = <VoiceParticipant>[];
    for (final dynamic p in raw) {
      if (p is! Map) continue;
      final String id = p['peerId']?.toString() ?? '';
      if (id.isEmpty || id == selfId) continue;
      out.add(VoiceParticipant(
        peerId: id,
        userId: p['userId']?.toString() ?? '',
        username: p['username']?.toString() ?? 'Wanderer',
      ));
    }
    return out;
  }

  static VoiceTree parseTree(dynamic raw) {
    if (raw is! Map) return const VoiceTree();
    final Map<String, String> parent = <String, String>{};
    (raw['parent'] as Map?)?.forEach((dynamic k, dynamic v) {
      if (v != null && v.toString().isNotEmpty) {
        parent[k.toString()] = v.toString();
      }
    });
    final Map<String, List<String>> children = <String, List<String>>{};
    (raw['children'] as Map?)?.forEach((dynamic k, dynamic v) {
      if (v is List) {
        children[k.toString()] =
            v.whereType<String>().toList(growable: false);
      }
    });
    return VoiceTree(
      root: raw['root']?.toString(),
      parent: parent,
      children: children,
      maxHops: (raw['maxHops'] as num?)?.toInt() ?? kVoiceMaxHops,
    );
  }

  static List<VoiceSignal> parseSignals(dynamic raw) {
    if (raw is! List) return const <VoiceSignal>[];
    final List<VoiceSignal> out = <VoiceSignal>[];
    for (final dynamic s in raw) {
      if (s is! Map) continue;
      final Map<dynamic, dynamic> payload = s['payload'] is Map
          ? s['payload'] as Map<dynamic, dynamic>
          : const <dynamic, dynamic>{};
      out.add(VoiceSignal(
        id: (s['id'] as num?)?.toInt() ?? 0,
        from: s['from']?.toString() ?? '',
        to: s['to']?.toString() ?? '*',
        type: s['type']?.toString() ?? '',
        payload: Map<String, dynamic>.from(payload),
      ));
    }
    return out;
  }

  static int maxSignalId(dynamic raw) {
    int max = 0;
    if (raw is List) {
      for (final dynamic item in raw) {
        if (item is VoiceSignal) {
          if (item.id > max) max = item.id;
        } else if (item is Map) {
          final int id = (item['id'] as num?)?.toInt() ?? 0;
          if (id > max) max = id;
        }
      }
      return max;
    }
    for (final VoiceSignal s in parseSignals(raw)) {
      if (s.id > max) max = s.id;
    }
    return max;
  }


  static double rms(List<int> pcm16le) {
    if (pcm16le.length < 2) return 0;
    final ByteData view = ByteData.sublistView(Uint8List.fromList(pcm16le));
    double sum = 0;
    int n = 0;
    for (int i = 0; i + 1 < pcm16le.length; i += 2) {
      final int sample = view.getInt16(i, Endian.little);
      sum += sample * sample;
      n++;
    }
    if (n == 0) return 0;
    return (sum / n).clamp(0, 32768 * 32768) / 32768;
  }


  static String ctrlMessage(Map<String, dynamic> fields) => jsonEncode(fields);

  static Map<String, dynamic>? parseCtrlMessage(dynamic data) {
    if (data is Map<String, dynamic>) return data;
    if (data is! String) return null;
    try {
      final dynamic decoded = jsonDecode(data);
      return decoded is Map<String, dynamic> ? decoded : null;
    } catch (_) {
      return null;
    }
  }


  static bool mayForward({
    required String origin,
    required String srcNeighbor,
    required String target,
    required int hop,
  }) {
    if (target == origin || target == srcNeighbor) return false;
    return hop + 1 <= kVoiceMaxHops;
  }





  static String? originForInboundTrack(
    String trackIdentifier,
    Map<String, String> trackOrigin,
  ) {
    if (trackIdentifier.isEmpty) return null;
    for (final MapEntry<String, String> e in trackOrigin.entries) {
      final int split = e.key.indexOf(':');
      if (split < 0) continue;
      if (e.key.substring(split + 1) == trackIdentifier) return e.value;
    }
    return null;
  }












  static Map<String, dynamic> audioConstraints({
    required bool echoCancellation,
    required bool noiseSuppression,
    required bool autoGainControl,
    required bool isMobile,
    bool isWindows = false,
    String? deviceId,
  }) {
    final bool hasDevice = deviceId != null && deviceId.isNotEmpty;
    return <String, dynamic>{
      'channelCount': 1,
      'sampleRate': 48000,
      'echoCancellation': echoCancellation,
      'noiseSuppression': isMobile ? false : noiseSuppression,
      'autoGainControl': autoGainControl,
      if (hasDevice && isWindows)
        'optional': <Map<String, String>>[
          <String, String>{'sourceId': deviceId},
        ],
      if (hasDevice && !isWindows) 'deviceId': deviceId,
    };
  }



  static const Duration speakingHangover = Duration(milliseconds: 2600);
}
