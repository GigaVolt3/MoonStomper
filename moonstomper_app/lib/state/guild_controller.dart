import 'package:flutter/material.dart';
import '../core/api/api_client.dart';
import '../core/api/api_endpoints.dart';
import '../core/storage/local_storage.dart';
import '../models/guild_model.dart';

class GuildController extends ChangeNotifier {
  static GuildController? _instance;
  static GuildController get instance => _instance ??= GuildController._();

  GuildController._();

  List<GuildModel> _guilds = <GuildModel>[];
  GuildModel? _currentGuild;
  ChannelModel? _currentChannel;
  bool _isLoading = false;
  bool _hasLoaded = false;
  bool _loadFailed = false;
  int _epoch = 0;

  List<GuildModel> get guilds => _guilds;
  GuildModel? get currentGuild => _currentGuild;
  ChannelModel? get currentChannel => _currentChannel;
  bool get isLoading => _isLoading;

  /// True once the server list was asked for at least once, so an empty list
  /// means "none" and not "not asked yet".
  bool get hasLoaded => _hasLoaded;

  /// True when the last load got no answer from the server.
  bool get loadFailed => _loadFailed;

  /// Forgets the signed-in person's servers and channels.
  void reset() {
    _epoch++;
    _guilds = <GuildModel>[];
    _currentGuild = null;
    _currentChannel = null;
    _isLoading = false;
    _hasLoaded = false;
    _loadFailed = false;
    notifyListeners();
  }

  Future<void> fetchGuilds() async {
    final int epoch = _epoch;
    _isLoading = true;
    // Pages call this while they are being built; tell them just after.
    await Future<void>.value();
    if (epoch != _epoch) return;
    notifyListeners();

    try {
      dynamic res;
      try {
        res = await ApiClient.instance.get(ApiEndpoints.betaServers, useCache: false);
      } catch (_) {}

      if (res is! List || res.isEmpty) {
        try {
          res = await ApiClient.instance.get(ApiEndpoints.myGuilds, useCache: false);
        } catch (_) {}
      }

      // Signed out or switched account while waiting: not this person's list.
      if (epoch != _epoch) return;

      _loadFailed = res is! List;
      if (res is List<dynamic>) {
        _guilds = res
            .whereType<Map<String, dynamic>>()
            .map((g) => GuildModel.fromJson(g))
            .toList();

        final String? savedGuildId = LocalStorage.instance.getString('active_guild_id');
        if (savedGuildId != null && _guilds.any((g) => g.id == savedGuildId)) {
          _currentGuild = _guilds.firstWhere((g) => g.id == savedGuildId);
        } else if (_guilds.isNotEmpty) {
          _currentGuild = _guilds.first;
        }

        if (_currentGuild != null) {
          await fetchChannelsForCurrentGuild();
        }
      }
    } catch (_) {
      if (epoch == _epoch) _loadFailed = _guilds.isEmpty;
    } finally {
      if (epoch == _epoch) {
        _isLoading = false;
        _hasLoaded = true;
        notifyListeners();
      }
    }
  }

  Future<void> selectGuild(GuildModel guild) async {
    _currentGuild = guild;
    await LocalStorage.instance.setString('active_guild_id', guild.id);
    notifyListeners();
    await fetchChannelsForCurrentGuild();
  }

  Future<void> fetchChannelsForCurrentGuild() async {
    if (_currentGuild == null) return;
    final int epoch = _epoch;

    try {

      List<ChannelModel> textChans = <ChannelModel>[];
      try {
        final dynamic res = await ApiClient.instance.get(
          ApiEndpoints.betaChannels(_currentGuild!.id),
          useCache: false,
        );
        if (res is Map<String, dynamic> && res['channels'] is List<dynamic>) {
          textChans = (res['channels'] as List<dynamic>)
              .whereType<Map<String, dynamic>>()
              .map((c) => ChannelModel.fromJson(c))
              .toList();
        } else if (res is List<dynamic>) {
          textChans = res
              .whereType<Map<String, dynamic>>()
              .map((c) => ChannelModel.fromJson(c))
              .toList();
        }
      } catch (_) {}


      List<ChannelModel> voiceChans = <ChannelModel>[];
      String? connectedVoiceId;
      String? connectedVoiceName;
      try {
        final dynamic vRes = await ApiClient.instance.get(
          ApiEndpoints.voiceChannels(_currentGuild!.id),
          useCache: false,
        );
        if (vRes is Map<String, dynamic>) {
          connectedVoiceId = vRes['connectedChannelId']?.toString();
          connectedVoiceName = vRes['connectedChannelName']?.toString();
          if (vRes['channels'] is List<dynamic>) {
            voiceChans = (vRes['channels'] as List<dynamic>)
                .whereType<Map<String, dynamic>>()
                .map((c) {
                  final String cid = c['id']?.toString() ?? '';
                  final bool hasBot = cid.isNotEmpty && cid == connectedVoiceId;
                  return ChannelModel.fromJson({
                    ...c,
                    'type': 'voice',
                    'hasBot': hasBot,
                  });
                })
                .toList();
          }
        }
      } catch (_) {}

      if (epoch != _epoch) return;
      final List<ChannelModel> allChannels = <ChannelModel>[...textChans, ...voiceChans];
      _currentGuild = _currentGuild!.copyWith(
        channels: allChannels,
        connectedVoiceChannelId: connectedVoiceId,
        connectedVoiceChannelName: connectedVoiceName,
      );

      final String? savedChanId = LocalStorage.instance.getString('active_channel_${_currentGuild!.id}') ??
          LocalStorage.instance.getString('active_channel_id');
      if (savedChanId != null && allChannels.any((c) => c.id == savedChanId)) {
        _currentChannel = allChannels.firstWhere((c) => c.id == savedChanId);
      } else if (allChannels.isNotEmpty) {
        _currentChannel = allChannels.first;
      } else {
        _currentChannel = null;
      }
      notifyListeners();
    } catch (_) {}
  }

  void selectChannel(ChannelModel channel) {
    _currentChannel = channel;
    if (_currentGuild != null) {
      LocalStorage.instance.setString('active_channel_${_currentGuild!.id}', channel.id);
    }
    LocalStorage.instance.setString('active_channel_id', channel.id);
    notifyListeners();
  }


  Future<Map<String, dynamic>?> fetchVoiceBotStatus() async {
    final String? guildId = _currentGuild?.id;
    if (guildId == null || guildId.isEmpty) return null;
    try {
      final dynamic res = await ApiClient.instance.get(
        ApiEndpoints.voiceBotStatus(guildId),
        useCache: false,
      );
      if (res is Map<String, dynamic>) return res;
    } catch (_) {}
    return null;
  }

  Future<bool> summonBotToVoice(String channelId) async {
    if (_currentGuild == null) return false;
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.voiceConnectBot,
        body: <String, String>{
          'guildId': _currentGuild!.id,
          'channelId': channelId,
        },
      );
      if (res is Map<String, dynamic> && res['success'] == true) {
        await fetchChannelsForCurrentGuild();
        return true;
      }
    } catch (_) {}
    return false;
  }

  Future<bool> disconnectBotFromVoice() async {
    if (_currentGuild == null) return false;
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.voiceDisconnectBot,
        body: <String, String>{
          'guildId': _currentGuild!.id,
        },
      );
      if (res is Map<String, dynamic> && res['success'] == true) {
        await fetchChannelsForCurrentGuild();
        return true;
      }
    } catch (_) {}
    return false;
  }

  void setGuildsForTesting(List<GuildModel> guilds, {GuildModel? currentGuild, ChannelModel? currentChannel}) {
    _guilds = guilds;
    _currentGuild = currentGuild ?? (guilds.isNotEmpty ? guilds.first : null);
    _currentChannel = currentChannel ?? (_currentGuild?.channels.isNotEmpty == true ? _currentGuild!.channels.first : null);
    notifyListeners();
  }
}
