import 'dart:async';
import 'dart:io';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:http/http.dart' as http;
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/storage/local_storage.dart';
import '../../core/theme/app_colors.dart';
import '../../core/services/voice_call_service.dart';
import '../../core/services/voice_protocol.dart';
import '../../core/services/voice_settings.dart';
import '../../core/utils/formatters.dart';
import '../../core/utils/responsive.dart';
import '../../models/chat_message_model.dart';
import '../../models/guild_model.dart';
import '../../state/auth_controller.dart';
import '../../state/guild_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/empty_state.dart';
import '../../widgets/media_view.dart';
import '../guilds/server_discovery_dialog.dart';
import 'chat_parsers.dart';

class ChatScreen extends StatefulWidget {
  const ChatScreen({super.key});

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final TextEditingController _msgController = TextEditingController();
  final ScrollController _scrollController = ScrollController();
  final GuildController _guildCtrl = GuildController.instance;
  final AuthController _auth = AuthController.instance;

  final List<ChatMessageModel> _messages = <ChatMessageModel>[];
  final Map<String, String> _translations = <String, String>{};
  final Set<String> _translatingIds = <String>{};
  final TextEditingController _editController = TextEditingController();


  final List<Map<String, String>> _mentionMembers = <Map<String, String>>[];
  bool _isEditingMessage = false;


  Map<String, String> _translateLangs = <String, String>{};
  String _translateTo = 'en';
  Timer? _readMarkTimer;

  bool _isLoading = false;
  bool _isSending = false;


  String? _pendingSendClientId;
  String? _pendingSendText;
  int _sendSequence = 0;
  ChatMessageModel? _replyingTo;
  String? _highlightedMessageId;


  http.Client? _streamClient;
  StreamSubscription<String>? _streamSub;
  Timer? _fallbackPollTimer;


  ChannelModel? _activeVoiceChannel;
  bool _isMicMuted = false;
  bool _isDeafened = false;
  bool _isVoiceConnecting = false;
  bool _voiceJoinStarted = false;
  bool _isBotActionLoading = false;
  Timer? _voiceHeartbeat;
  final List<String> _mockVoicePeers = <String>[];
  final List<VoiceParticipant> _voiceParticipants = <VoiceParticipant>[];
  bool _localSpeaking = false;
  String _voiceQuality = 'idle';

  @override
  void initState() {
    super.initState();
    _guildCtrl.addListener(_onGuildStateChanged);
    VoiceCallService.instance.revision.addListener(_onVoiceStateChanged);
    _initChat();
  }

  @override
  void dispose() {
    _closeStream();
    _fallbackPollTimer?.cancel();
    _readMarkTimer?.cancel();
    _voiceHeartbeat?.cancel();
    _guildCtrl.removeListener(_onGuildStateChanged);
    VoiceCallService.instance.revision.removeListener(_onVoiceStateChanged);




    if (_activeVoiceChannel != null || VoiceCallService.instance.isConnected) {
      unawaited(VoiceCallService.instance.leave());
    }
    _msgController.dispose();
    _editController.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  void _onGuildStateChanged() {
    if (mounted) setState(() {});


    const bool compiledAutoJoin = bool.fromEnvironment('VOICE_HARNESS_UI_JOIN');
    if ((compiledAutoJoin ||
            Platform.environment['VOICE_HARNESS_UI_JOIN'] == '1') &&
        mounted &&
        !VoiceCallService.instance.isConnected) {
      ChannelModel? channel = _guildCtrl.currentChannel;
      if (channel?.isVoice != true) {
        try {
          channel = _guildCtrl.currentGuild?.channels
              .firstWhere((ChannelModel c) => c.isVoice);
        } catch (_) {}
      }
      if (channel?.isVoice == true && !_isVoiceConnecting) {
        unawaited(_joinVoiceChannel(channel!));
      }
    }
  }

  Future<void> _initChat() async {
    if (_guildCtrl.guilds.isEmpty) {
      await _guildCtrl.fetchGuilds();
    }
    unawaited(_loadTranslateLangs());
    await _loadMessages();
  }

  void _closeStream() {
    _streamSub?.cancel();
    _streamSub = null;
    _streamClient?.close();
    _streamClient = null;
  }

  void _startStream(String guildId, String channelId) {
    _closeStream();
    _fallbackPollTimer?.cancel();

    final String token =
        LocalStorage.instance.getSecureToken('auth_token') ?? '';
    final Uri streamUri = Uri.parse(
      '${ApiClient.instance.baseUrl}${ApiEndpoints.betaStream(guildId, channelId)}',
    );

    _streamClient = http.Client();
    final http.Request request = http.Request('GET', streamUri)
      ..headers.addAll({
        'Accept': 'text/event-stream',
        'Cache-Control': 'no-cache',
        if (token.isNotEmpty) 'Authorization': 'Bearer $token',
        if (token.isNotEmpty) 'Cookie': 'jwt_token=$token',
      });

    _streamClient!.send(request).then((response) {
      if (response.statusCode != 200) {
        _startPollingFallback(guildId, channelId);
        return;
      }

      _streamSub = response.stream
          .transform(const Utf8Decoder(allowMalformed: true))
          .transform(const LineSplitter())
          .listen(
        (line) {
          if (line.startsWith('data: ')) {
            try {
              final String jsonStr = line.substring(6).trim();
              if (jsonStr.isEmpty || jsonStr == ': ping') return;
              final dynamic data = jsonDecode(jsonStr);
              if (data is Map<String, dynamic>) {
                if (data['type'] == 'delete') {
                  final String? delMid = data['message_id']?.toString();
                  if (delMid != null && mounted) {
                    setState(() {
                      _messages.removeWhere((m) => m.effectiveId == delMid);
                    });
                  }
                  return;
                }

                final ChatMessageModel newMsg = ChatMessageModel.fromJson(data);
                if (mounted) {
                  setState(() {
                    final int idx = _messages
                        .indexWhere((m) => m.effectiveId == newMsg.effectiveId);
                    if (idx >= 0) {
                      _messages[idx] = newMsg;
                    } else {
                      _messages.add(newMsg);
                    }
                  });
                  _scrollToBottom();
                }
              }
            } catch (_) {}
          }
        },
        onError: (_) => _startPollingFallback(guildId, channelId),
        onDone: () => _startPollingFallback(guildId, channelId),
        cancelOnError: true,
      );
    }).catchError((_) {
      _startPollingFallback(guildId, channelId);
    });
  }

  void _startPollingFallback(String guildId, String channelId) {
    _fallbackPollTimer?.cancel();
    _fallbackPollTimer = Timer.periodic(const Duration(seconds: 6), (_) async {
      if (!mounted) return;
      final GuildModel? g = _guildCtrl.currentGuild;
      final ChannelModel? c = _guildCtrl.currentChannel;
      if (g?.id != guildId || c?.id != channelId || c?.isVoice == true) return;

      try {
        final dynamic res = await ApiClient.instance.get(
          ApiEndpoints.betaMessages(guildId, channelId, limit: 20),
          useCache: false,
        );
        if (res is List<dynamic> && mounted) {
          final List<ChatMessageModel> fresh = res
              .whereType<Map<String, dynamic>>()
              .map((m) => ChatMessageModel.fromJson(m))
              .toList();
          _mergeMessages(fresh);
        }
      } catch (_) {}
    });
  }

  void _mergeMessages(List<ChatMessageModel> incoming) {
    bool hasNew = false;
    for (final ChatMessageModel m in incoming) {
      if (!_messages.any((ex) => ex.effectiveId == m.effectiveId)) {
        _messages.add(m);
        hasNew = true;
      }
    }
    if (hasNew && mounted) {
      _messages.sort((a, b) => a.timestamp.compareTo(b.timestamp));
      setState(() {});
      _scrollToBottom();
    }
  }

  void _showServerMenu(BuildContext context, GuildModel? guild) {
    if (guild == null) return;
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: AppColors.darkSurface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (ctx) {
        return SafeArea(
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                ListTile(
                  leading: const Icon(Icons.admin_panel_settings,
                      color: AppColors.gold),
                  title: const Text('Server Administration'),
                  subtitle: const Text(
                      'Manage joining policy, membership requests, and modules'),
                  onTap: () {
                    Navigator.of(ctx).pop();
                    context.go('/admin');
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.notifications_active,
                      color: AppColors.azure),
                  title: const Text('Notification Preferences'),
                  subtitle: const Text(
                      'Configure server-specific alerts and overrides'),
                  onTap: () {
                    Navigator.of(ctx).pop();
                    context.go('/notifications');
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.explore, color: AppColors.jade),
                  title: const Text('Discover Other Servers'),
                  subtitle:
                      const Text('Browse all servers powered by MoonStomper'),
                  onTap: () {
                    Navigator.of(ctx).pop();
                    ServerDiscoveryDialog.show(context);
                  },
                ),
                ListTile(
                  leading: const Icon(Icons.copy,
                      color: AppColors.textSecondaryDark),
                  title: const Text('Copy Server ID'),
                  subtitle:
                      Text(guild.id, style: const TextStyle(fontSize: 11)),
                  onTap: () {
                    Clipboard.setData(ClipboardData(text: guild.id));
                    Navigator.of(ctx).pop();
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(content: Text('Server ID copied: ${guild.id}')),
                    );
                  },
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Future<void> _loadMessages() async {
    final GuildModel? guild = _guildCtrl.currentGuild;
    final ChannelModel? channel = _guildCtrl.currentChannel;
    if (guild == null || channel == null) return;


    if (channel.isVoice) {
      _closeStream();
      _fallbackPollTimer?.cancel();
      setState(() {
        _isLoading = false;
        _messages.clear();
      });
      return;
    }

    setState(() => _isLoading = true);

    try {
      final dynamic res = await ApiClient.instance.get(
        ApiEndpoints.betaMessages(guild.id, channel.id, limit: 60),
        useCache: false,
      );

      List<ChatMessageModel> msgs = <ChatMessageModel>[];
      if (res is List<dynamic>) {
        msgs = res
            .whereType<Map<String, dynamic>>()
            .map((m) => ChatMessageModel.fromJson(m))
            .toList();
      } else if (res is Map<String, dynamic> &&
          res['messages'] is List<dynamic>) {
        msgs = (res['messages'] as List<dynamic>)
            .whereType<Map<String, dynamic>>()
            .map((m) => ChatMessageModel.fromJson(m))
            .toList();
      }

      msgs.sort((a, b) => a.timestamp.compareTo(b.timestamp));

      if (mounted) {
        setState(() {
          _messages.clear();
          _messages.addAll(msgs);
          _isLoading = false;
        });

        _scrollToBottom();
        _startStream(guild.id, channel.id);
        unawaited(_loadMembers(guild.id));
        _scheduleChannelReadMark(guild.id, channel.id);
      }
    } catch (_) {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  String _resolveReplyAuthor(ChatMessageModel msg) {
    if (msg.replyAuthor != null &&
        msg.replyAuthor!.trim().isNotEmpty &&
        msg.replyAuthor!.trim().toLowerCase() != 'member') {
      return msg.replyAuthor!.trim();
    }
    if (msg.replyTo != null && msg.replyTo!.isNotEmpty) {
      final String repId = msg.replyTo!.trim();
      for (final ChatMessageModel m in _messages) {
        if (m.effectiveId == repId || m.messageId == repId || m.id == repId) {
          if (m.authorName.trim().isNotEmpty &&
              m.authorName.trim().toLowerCase() != 'member') {
            return m.authorName.trim();
          }
        }
      }
    }
    if (msg.replyAuthor != null && msg.replyAuthor!.trim().isNotEmpty) {
      return msg.replyAuthor!.trim();
    }
    return 'Member';
  }

  String _resolveReplyContent(ChatMessageModel msg) {
    if (msg.replyContent != null && msg.replyContent!.trim().isNotEmpty) {
      return msg.replyContent!.trim().replaceAll('\n', ' ');
    }
    if (msg.replyTo != null && msg.replyTo!.isNotEmpty) {
      final String repId = msg.replyTo!.trim();
      for (final ChatMessageModel m in _messages) {
        if (m.effectiveId == repId || m.messageId == repId || m.id == repId) {
          if (m.content.trim().isNotEmpty) {
            return m.content.trim().replaceAll('\n', ' ');
          }
        }
      }
    }
    return '';
  }

  void _jumpToMessage(String messageId) {
    final int targetIdx = _messages.indexWhere(
      (m) =>
          m.effectiveId == messageId ||
          m.messageId == messageId ||
          m.id == messageId,
    );
    if (targetIdx != -1) {
      setState(() => _highlightedMessageId = messageId);
      final double estimatedOffset = (targetIdx * 64.0)
          .clamp(0.0, _scrollController.position.maxScrollExtent);
      _scrollController.animateTo(
        estimatedOffset,
        duration: const Duration(milliseconds: 350),
        curve: Curves.easeOutCubic,
      );
      Future.delayed(const Duration(milliseconds: 2200), () {
        if (mounted && _highlightedMessageId == messageId) {
          setState(() => _highlightedMessageId = null);
        }
      });
    }
  }

  String _newClientId() =>
      'cl_${DateTime.now().millisecondsSinceEpoch}_${_sendSequence++}';

  Future<void> _sendMessage() async {
    final String text = _msgController.text.trim();
    final GuildModel? guild = _guildCtrl.currentGuild;
    final ChannelModel? channel = _guildCtrl.currentChannel;
    if (text.isEmpty ||
        guild == null ||
        channel == null ||
        channel.isVoice ||
        _isSending) return;

    setState(() => _isSending = true);
    _msgController.clear();
    final ChatMessageModel? replyTarget = _replyingTo;
    final String? repId = _replyingTo?.effectiveId;
    final String? repAuthor = _replyingTo?.authorName;
    final String? repContent = _replyingTo?.content;
    setState(() => _replyingTo = null);




    final bool isRetry = _pendingSendClientId != null && _pendingSendText == text;
    final String clientId = isRetry ? _pendingSendClientId! : _newClientId();
    _pendingSendClientId = clientId;
    _pendingSendText = text;

    try {
      final Map<String, dynamic> body = <String, dynamic>{
        'content': text,
        'client_id': clientId,
      };
      if (repId != null) {
        body['reply_to'] = repId;
        if (repAuthor != null && repAuthor.isNotEmpty)
          body['reply_author'] = repAuthor;
        if (repContent != null && repContent.isNotEmpty)
          body['reply_content'] = repContent;
      }

      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.betaSendMessage(guild.id, channel.id),
        body: body,
      );

      _pendingSendClientId = null;
      _pendingSendText = null;

      if (res is Map<String, dynamic> && mounted) {
        final ChatMessageModel sentMsg = ChatMessageModel.fromJson(res);
        if (!_messages.any((m) => m.effectiveId == sentMsg.effectiveId)) {
          setState(() {
            _messages.add(sentMsg);
          });
          _scrollToBottom();
          _scheduleChannelReadMark(guild.id, channel.id);
        }
      }
    } on ApiException catch (e) {




      final bool ambiguous = e.statusCode == 0 || e.statusCode == 408;
      if (!ambiguous) {
        _pendingSendClientId = null;
        _pendingSendText = null;
      }
      if (mounted && ambiguous) {
        if (_msgController.text.isEmpty) {
          _msgController.text = text;
          _msgController.selection =
              TextSelection.collapsed(offset: text.length);
        }
        setState(() => _replyingTo = replyTarget);
      }
      if (mounted) _showSendFailure(e, restored: ambiguous);
    } catch (e) {
      _pendingSendClientId = null;
      _pendingSendText = null;
      if (mounted) _showSendFailure(e, restored: false);
    } finally {
      if (mounted) setState(() => _isSending = false);
    }
  }

  void _showSendFailure(Object error, {required bool restored}) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(restored
            ? 'Message not sent ($error). It is back in the composer; sending it again will not duplicate it.'
            : 'Failed to send message: $error'),
        backgroundColor: AppColors.error,
      ),
    );
  }

  Future<void> _deleteMessage(ChatMessageModel msg) async {
    final GuildModel? guild = _guildCtrl.currentGuild;
    final ChannelModel? channel = _guildCtrl.currentChannel;
    if (guild == null || channel == null) return;

    final bool? confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Delete Message'),
        content: Text(
            'Are you sure you want to delete this message?\n\n"${msg.content}"'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: AppColors.error),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );

    if (confirm != true) return;

    try {
      await ApiClient.instance.delete(
        ApiEndpoints.betaMessageDetail(guild.id, channel.id, msg.effectiveId),
      );
      if (mounted) {
        setState(() {
          _messages.removeWhere((m) => m.effectiveId == msg.effectiveId);
        });
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Delete failed: $e')),
        );
      }
    }
  }

  Future<void> _loadTranslateLangs() async {
    try {
      final dynamic res =
          await ApiClient.instance.get(ApiEndpoints.betaTranslateLangs);
      final Map<String, String> langs = ChatParsers.translateLangs(res);
      if (!mounted || langs.isEmpty) return;
      setState(() {
        _translateLangs = langs;
        if (!_translateLangs.containsKey(_translateTo)) {
          _translateTo = _translateLangs.keys.first;
        }
      });
    } catch (_) {

    }
  }

  Future<void> _loadMembers(String guildId) async {
    try {
      final dynamic res =
          await ApiClient.instance.get(ApiEndpoints.betaMembers(guildId));
      final List<Map<String, String>> parsed =
          ChatParsers.mentionMembers(res);
      if (mounted) {
        setState(() => _mentionMembers
          ..clear()
          ..addAll(parsed));
      }
    } catch (_) {

    }
  }

  Future<void> _showMentionPicker() async {
    final GuildModel? guild = _guildCtrl.currentGuild;
    if (guild == null) return;
    if (_mentionMembers.isEmpty) await _loadMembers(guild.id);
    if (!mounted || _mentionMembers.isEmpty) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Member list is unavailable right now.')),
        );
      }
      return;
    }

    final TextEditingController searchController = TextEditingController();
    try {
      final String? selected = await _showMemberSelector(searchController);
      if (selected == null || !mounted) return;
      final String current = _msgController.text;
      final String separator =
          current.isEmpty || current.endsWith(' ') ? '' : ' ';
      _msgController.text = '$current$separator@$selected ';
      _msgController.selection = TextSelection.fromPosition(
        TextPosition(offset: _msgController.text.length),
      );
    } finally {
      searchController.dispose();
    }
  }

  Future<String?> _showMemberSelector(TextEditingController searchController) {
    Widget content(BuildContext ctx, StateSetter setSheetState) {
      final String query = searchController.text.trim().toLowerCase();
      final List<Map<String, String>> matches = _mentionMembers
          .where((Map<String, String> m) =>
              query.isEmpty ||
              (m['displayName'] ?? '').toLowerCase().contains(query) ||
              (m['username'] ?? '').toLowerCase().contains(query))
          .take(80)
          .toList();
      return Column(
        mainAxisSize: MainAxisSize.min,
        children: <Widget>[
          TextField(
            controller: searchController,
            autofocus: true,
            decoration: const InputDecoration(
              hintText: 'Search members',
              prefixIcon: Icon(Icons.search),
            ),
            onChanged: (_) => setSheetState(() {}),
          ),
          const SizedBox(height: 8),
          Flexible(
            child: matches.isEmpty
                ? const Padding(
                    padding: EdgeInsets.all(24),
                    child: Text('No members found.'),
                  )
                : ListView.builder(
                    shrinkWrap: true,
                    itemCount: matches.length,
                    itemBuilder: (BuildContext context, int index) {
                      final Map<String, String> member = matches[index];
                      return ListTile(
                        leading: const CircleAvatar(child: Icon(Icons.person)),
                        title: Text(member['displayName'] ?? 'Member'),
                        subtitle: member['username'] != null &&
                                member['username'] != member['displayName']
                            ? Text(member['username']!)
                            : null,
                        onTap: () => Navigator.of(ctx).pop(member['displayName']),
                      );
                    },
                  ),
          ),
        ],
      );
    }

    if (Responsive.isCompact(context)) {
      return showModalBottomSheet<String>(
        context: context,
        isScrollControlled: true,
        builder: (BuildContext ctx) => Padding(
          padding: EdgeInsets.only(
            left: 16,
            right: 16,
            top: 16,
            bottom: MediaQuery.of(ctx).viewInsets.bottom + 16,
          ),
          child: StatefulBuilder(builder: (ctx, setSheetState) {
            return content(ctx, setSheetState);
          }),
        ),
      );
    }
    return showDialog<String>(
      context: context,
      builder: (BuildContext ctx) => AlertDialog(
        title: const Text('Mention a member'),
        content: SizedBox(
          width: 380,
          height: 420,
          child: StatefulBuilder(builder: (ctx, setSheetState) {
            return content(ctx, setSheetState);
          }),
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Cancel'),
          ),
        ],
      ),
    );
  }

  Future<void> _editMessage(ChatMessageModel msg) async {
    final GuildModel? guild = _guildCtrl.currentGuild;
    final ChannelModel? channel = _guildCtrl.currentChannel;
    if (guild == null || channel == null || _isEditingMessage) return;

    _editController.text = msg.content;
    setState(() => _isEditingMessage = true);
    final String? edited = await showDialog<String>(
      context: context,
      builder: (BuildContext ctx) {
        return AlertDialog(
          title: const Text('Edit Message'),
          content: TextField(
            controller: _editController,
            autofocus: true,
            maxLines: 5,
            maxLength: 2000,
            decoration: const InputDecoration(hintText: 'New message content'),
          ),
          actions: <Widget>[
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('Cancel'),
            ),
            TextButton(
              onPressed: () {
                final String value = _editController.text.trim();
                if (value.isNotEmpty && value.length <= 2000) {
                  Navigator.of(ctx).pop(value);
                }
              },
              child: const Text('Save'),
            ),
          ],
        );
      },
    );

    if (edited == null || edited == msg.content) {
      if (mounted) setState(() => _isEditingMessage = false);
      return;
    }

    try {
      final dynamic res = await ApiClient.instance.patch(
        ApiEndpoints.betaMessageDetail(guild.id, channel.id, msg.effectiveId),
        body: <String, dynamic>{'content': edited},
      );
      if (mounted) {
        setState(() {
          final int idx =
              _messages.indexWhere((m) => m.effectiveId == msg.effectiveId);
          if (idx >= 0) {
            _messages[idx] = _messages[idx].copyWith(content: edited);
          } else if (res is Map<String, dynamic>) {
            _messages.add(ChatMessageModel.fromJson(res));
          }
          _isEditingMessage = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() => _isEditingMessage = false);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Edit failed: $e'),
            backgroundColor: AppColors.error,
          ),
        );
      }
    }
  }

  void _scheduleChannelReadMark(String guildId, String channelId) {
    _readMarkTimer?.cancel();
    _readMarkTimer = Timer(const Duration(milliseconds: 600), () async {
      if (!mounted) return;
      final String? lastId =
          _messages.isEmpty ? null : _messages.last.effectiveId;
      if (lastId == null || lastId.isEmpty || lastId == '0') return;
      try {
        await ApiClient.instance.post(
          ApiEndpoints.postChannelRead,
          body: <String, dynamic>{
            'guildId': guildId,
            'channelId': channelId,
            'lastReadId': lastId,
          },
        );
      } catch (_) {

      }
    });
  }

  Future<void> _translateMessage(ChatMessageModel msg) async {
    if (_translations.containsKey(msg.effectiveId)) {
      setState(() => _translations.remove(msg.effectiveId));
      return;
    }

    setState(() => _translatingIds.add(msg.effectiveId));

    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.betaTranslate,
        body: <String, dynamic>{
          'q': msg.content,
          'to': _translateTo,
          'from': 'auto',
        },
      );

      if (res is Map<String, dynamic> && res['text'] != null && mounted) {
        setState(() {
          _translations[msg.effectiveId] = res['text'].toString();
        });
      }
    } catch (_) {
    } finally {
      if (mounted) setState(() => _translatingIds.remove(msg.effectiveId));
    }
  }


  Future<void> _showVoiceBotStatus() async {
    final GuildModel? guild = _guildCtrl.currentGuild;
    if (guild == null) return;
    final Map<String, dynamic>? status =
        await _guildCtrl.fetchVoiceBotStatus();
    if (!mounted) return;
    if (status == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Voice status unavailable.')),
      );
      return;
    }
    final bool connected = status['connected'] == true;
    final String channel = (status['channelName'] ??
            status['channelId'] ??
            'none')
        .toString();
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Bot voice status'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text('Connected: ${connected ? 'Yes' : 'No'}'),
            const SizedBox(height: 6),
            Text('Channel: $channel'),
          ],
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Close'),
          ),
        ],
      ),
    );
  }

  void _onVoiceStateChanged() {
    if (!mounted) return;
    setState(() {
      final VoiceCallService voice = VoiceCallService.instance;
      final VoiceSnapshot snap = voice.snapshot;
      _mockVoicePeers
        ..clear()
        ..addAll(<String>[_auth.user?.username ?? 'You', ...voice.peerNames]);
      _voiceParticipants
        ..clear()
        ..addAll(snap.participants);
      _localSpeaking = snap.localSpeaking;
      _voiceQuality = snap.quality;
      _isMicMuted = voice.isMuted;
      _isDeafened = voice.isDeafened;
    });
  }

  Future<void> _joinVoiceChannel(ChannelModel ch) async {
    if (_voiceJoinStarted) return;
    final VoiceCallService voice = VoiceCallService.instance;
    if (voice.isConnected && _activeVoiceChannel?.id == ch.id) return;
    _voiceJoinStarted = true;
    final bool fake = VoiceCallService.testMode;
    if (!fake) {
      final PermissionStatus status = await Permission.microphone.request();
      await Permission.notification.request();
      if (!status.isGranted) {
        _voiceJoinStarted = false;
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text('Microphone permission is required for voice chat.'),
              backgroundColor: AppColors.crimson,
            ),
          );
        }
        return;
      }
    }
    setState(() => _isVoiceConnecting = true);
    try {



      if (voice.isConnected) {
        await voice.leave();
        if (mounted) {
          setState(() {
            _activeVoiceChannel = null;
            _voiceParticipants.clear();
            _mockVoicePeers.clear();
          });
        }
      }
      await voice.join(
        guildId: _guildCtrl.currentGuild?.id ?? 'main',
        channelId: ch.id,
        username: _auth.user?.username ?? 'Wanderer',
        userId: _auth.user?.userId,
      );
      if (!mounted) return;





      setState(() {
        _activeVoiceChannel = ch;
        _isVoiceConnecting = false;
        _voiceJoinStarted = false;
      });
      _onVoiceStateChanged();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _isVoiceConnecting = false;
        _voiceJoinStarted = false;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Could not join voice: $e'),
          backgroundColor: AppColors.crimson,
        ),
      );
    }
  }

  Future<void> _leaveVoiceChannel() async {
    await VoiceCallService.instance.leave();
    if (!mounted) return;
    setState(() {
      _activeVoiceChannel = null;
      _voiceJoinStarted = false;
      _mockVoicePeers.clear();
    });
  }

  Future<void> _toggleMicMute() async {
    final VoiceCallService voice = VoiceCallService.instance;
    await voice.setMuted(!voice.isMuted);
    _onVoiceStateChanged();
  }

  Future<void> _toggleDeafen() async {
    final VoiceCallService voice = VoiceCallService.instance;
    await voice.setDeafened(!voice.isDeafened);
    _onVoiceStateChanged();
  }



  Future<void> _showVoiceAudioSettings() async {
    final VoiceCallService voice = VoiceCallService.instance;
    final VoiceSettings s = voice.settings;
    await showDialog<void>(
      context: context,
      builder: (BuildContext context) {
        return StatefulBuilder(builder: (context, setState) {
          Widget toggle(String label, bool value, ValueChanged<bool> onChanged) {
            return SwitchListTile(
              dense: true,
              title: Text(label, style: const TextStyle(fontSize: 13)),
              value: value,
              onChanged: (bool v) {
                setState(() => onChanged(v));
                _onVoiceStateChanged();
              },
            );
          }

          return AlertDialog(
            title: const Text('Voice audio'),
            content: SingleChildScrollView(
              child: SizedBox(
                width: 320,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    toggle('Push to talk (hold PTT)', s.pttEnabled,
                        (v) => s.pttEnabled = v),
                    if (defaultTargetPlatform != TargetPlatform.windows)
                      toggle('Voice activity detection', s.vadEnabled,
                          (v) => s.vadEnabled = v),
                    if (defaultTargetPlatform != TargetPlatform.windows) ...[
                      Text('Input sensitivity ${(s.sensitivity * 100).round()}%',
                          style: const TextStyle(fontSize: 12)),
                      Slider(
                        value: s.sensitivity,
                        min: 0.002,
                        max: 0.08,
                        onChanged: (double v) =>
                            setState(() => s.sensitivity = v),
                      ),
                    ],
                    Text('Output volume ${(s.outputVolume * 100).round()}%',
                        style: const TextStyle(fontSize: 12)),
                    Slider(
                      value: s.outputVolume,
                      min: 0,
                      max: 1,
                      onChanged: (double v) {
                        setState(() => s.outputVolume = v);
                        voice.setOutputVolume(v);
                      },
                    ),
                    const Divider(),
                    toggle('Bridge app audio to Discord bot',
                        s.discordBridgeEnabled, (v) {
                      s.discordBridgeEnabled = v;
                      unawaited(voice.setDiscordBridge(v));
                    }),
                    toggle('Echo cancellation', s.echoCancellation, (v) {
                      s.echoCancellation = v;
                      voice.reapplyAudioConstraints();
                    }),
                    toggle('Noise suppression', s.noiseSuppression, (v) {
                      s.noiseSuppression = v;
                      voice.reapplyAudioConstraints();
                    }),
                    toggle('Automatic gain control', s.autoGainControl, (v) {
                      s.autoGainControl = v;
                      voice.reapplyAudioConstraints();
                    }),
                    if (voice.snapshot.inputDevices.isNotEmpty)
                      DropdownButton<String>(
                        isExpanded: true,
                        hint: const Text('Microphone'),
                        value: s.inputDeviceId,
                        items: voice.snapshot.inputDevices
                            .map((d) => DropdownMenuItem<String>(
                                value: d.deviceId,
                                child: Text(d.label.isEmpty
                                    ? 'Microphone ${d.deviceId.substring(0, 6)}'
                                    : d.label,
                                    overflow: TextOverflow.ellipsis)))
                            .toList(),
                        onChanged: (String? id) {
                          if (id == null) return;
                          voice.switchAudioInput(id);
                          setState(() {});
                        },
                      ),
                    if (voice.snapshot.outputDevices.isNotEmpty)
                      DropdownButton<String>(
                        isExpanded: true,
                        hint: const Text('Speaker'),
                        value: s.outputDeviceId,
                        items: voice.snapshot.outputDevices
                            .map((d) => DropdownMenuItem<String>(
                                value: d.deviceId,
                                child: Text(d.label.isEmpty
                                    ? 'Speaker ${d.deviceId.substring(0, 6)}'
                                    : d.label,
                                    overflow: TextOverflow.ellipsis)))
                            .toList(),
                        onChanged: (String? id) {
                          if (id == null) return;
                          voice.switchAudioOutput(id);
                          setState(() {});
                        },
                      ),
                  ],
                ),
              ),
            ),
            actions: [
              TextButton(
                  onPressed: () => Navigator.pop(context),
                  child: const Text('Done')),
            ],
          );
        });
      },
    );
  }

  Future<void> _summonBotToVoice(String channelId) async {
    setState(() => _isBotActionLoading = true);
    final bool ok = await _guildCtrl.summonBotToVoice(channelId);
    if (mounted) {
      setState(() => _isBotActionLoading = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(ok
              ? '🤖 Bot successfully bridged to voice channel!'
              : 'Failed to summon bot. Check bot permissions on Discord.'),
          backgroundColor: ok ? AppColors.gold : AppColors.error,
        ),
      );
    }
  }

  Future<void> _disconnectBotFromVoice() async {
    setState(() => _isBotActionLoading = true);
    final bool ok = await _guildCtrl.disconnectBotFromVoice();
    if (mounted) {
      setState(() => _isBotActionLoading = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(ok
              ? '🤖 Bot disconnected from voice channel.'
              : 'Failed to disconnect bot.'),
        ),
      );
    }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollController.hasClients) {
        _scrollController.animateTo(
          _scrollController.position.maxScrollExtent,
          duration: const Duration(milliseconds: 250),
          curve: Curves.easeOut,
        );
      }
    });
  }

  Color _parseRoleColor(String? hex) {
    if (hex == null || hex.isEmpty) return AppColors.textPrimaryDark;
    try {
      final String clean = hex.replaceAll('#', '');
      return Color(int.parse('FF$clean', radix: 16));
    } catch (_) {
      return AppColors.textPrimaryDark;
    }
  }

  @override
  Widget build(BuildContext context) {
    final GuildModel? guild = _guildCtrl.currentGuild;
    final ChannelModel? channel = _guildCtrl.currentChannel;
    final String currentUserId = _auth.user?.userId ?? '';

    if (_guildCtrl.isLoading && _guildCtrl.guilds.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }

    if (guild == null && _guildCtrl.guilds.isEmpty) {
      return EmptyState(
        icon: Icons.forum,
        title: 'No Discord Server Available',
        message:
            'Join an approved Discord server with this account or try Demo / Guest mode.',
        actionLabel: 'Refresh Servers',
        onAction: () => _guildCtrl.fetchGuilds(),
      );
    }

    final List<ChannelModel> announcements =
        guild?.channels.where((c) => c.isAnnouncement).toList() ??
            <ChannelModel>[];
    final List<ChannelModel> textChannels =
        guild?.channels.where((c) => c.isText).toList() ?? <ChannelModel>[];
    final List<ChannelModel> voiceChannels =
        guild?.channels.where((c) => c.isVoice).toList() ?? <ChannelModel>[];



    if (Responsive.isCompact(context)) {
      return _buildCompactChat(guild, channel, currentUserId);
    }

    return Row(
      children: [

        Container(
          width: 72,
          color: AppColors.discordRail,
          child: Column(
            children: [
              const SizedBox(height: 12),

              Tooltip(
                message: 'Portal Mode / Home',
                child: InkWell(
                  onTap: () => context.go('/events'),
                  borderRadius: BorderRadius.circular(16),
                  child: Container(
                    width: 48,
                    height: 48,
                    decoration: BoxDecoration(
                      color: AppColors.discordBlurple,
                      borderRadius: BorderRadius.circular(16),
                    ),
                    child: const Center(
                      child: Text(
                        '🌙',
                        style: TextStyle(fontSize: 24),
                      ),
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 8),

              Container(
                width: 32,
                height: 2,
                decoration: BoxDecoration(
                  color: AppColors.discordChannelHover,
                  borderRadius: BorderRadius.circular(1),
                ),
              ),
              const SizedBox(height: 8),


              Expanded(
                child: ListView.separated(
                  padding: EdgeInsets.zero,
                  itemCount: _guildCtrl.guilds.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (context, idx) {
                    final GuildModel g = _guildCtrl.guilds[idx];
                    final bool isSelected = g.id == guild?.id;

                    return Tooltip(
                      message: '${g.name} (${g.memberCount} members)',
                      child: SizedBox(
                        height: 48,
                        child: Stack(
                          alignment: Alignment.centerLeft,
                          children: [

                            if (isSelected)
                              Positioned(
                                left: 0,
                                child: Container(
                                  width: 4,
                                  height: 40,
                                  decoration: const BoxDecoration(
                                    color: Colors.white,
                                    borderRadius: BorderRadius.horizontal(
                                        right: Radius.circular(4)),
                                  ),
                                ),
                              ),

                            Center(
                              child: InkWell(
                                onTap: () async {
                                  if (g.id != guild?.id) {
                                    await _guildCtrl.selectGuild(g);
                                    await _loadMessages();
                                  }
                                },
                                borderRadius:
                                    BorderRadius.circular(isSelected ? 16 : 24),
                                child: AnimatedContainer(
                                  duration: const Duration(milliseconds: 200),
                                  width: 48,
                                  height: 48,
                                  decoration: BoxDecoration(
                                    borderRadius: BorderRadius.circular(
                                        isSelected ? 16 : 24),
                                    color: isSelected
                                        ? AppColors.discordBlurple
                                        : AppColors.discordSidebar,
                                  ),
                                  child: ClipRRect(
                                    borderRadius: BorderRadius.circular(
                                        isSelected ? 16 : 24),
                                    child: g.icon != null && g.icon!.isNotEmpty
                                        ? Image.network(
                                            g.icon!,
                                            fit: BoxFit.cover,
                                            errorBuilder: (_, __, ___) =>
                                                Center(
                                              child: Text(
                                                g.name.isNotEmpty
                                                    ? g.name[0].toUpperCase()
                                                    : 'S',
                                                style: const TextStyle(
                                                  fontWeight: FontWeight.bold,
                                                  fontSize: 16,
                                                  color: Colors.white,
                                                ),
                                              ),
                                            ),
                                          )
                                        : Center(
                                            child: Text(
                                              g.name.isNotEmpty
                                                  ? g.name[0].toUpperCase()
                                                  : 'S',
                                              style: const TextStyle(
                                                fontWeight: FontWeight.bold,
                                                fontSize: 16,
                                                color: Colors.white,
                                              ),
                                            ),
                                          ),
                                  ),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
              ),


              Tooltip(
                message: 'Discover Servers',
                child: InkWell(
                  onTap: () => ServerDiscoveryDialog.show(context),
                  borderRadius: BorderRadius.circular(24),
                  child: Container(
                    width: 48,
                    height: 48,
                    decoration: const BoxDecoration(
                      color: AppColors.discordSidebar,
                      shape: BoxShape.circle,
                    ),
                    child: const Icon(
                      Icons.explore,
                      color: AppColors.discordGreen,
                      size: 24,
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 8),
            ],
          ),
        ),


        Container(
          width: 240,
          color: AppColors.discordSidebar,
          child: Column(
            children: [

              InkWell(
                onTap: () => _showServerMenu(context, guild),
                child: Container(
                  height: 48,
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  decoration: const BoxDecoration(
                    border: Border(
                      bottom: BorderSide(color: AppColors.chatSurface, width: 1.5),
                    ),
                  ),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          guild?.name ?? 'Where Winds Meet',
                          style: const TextStyle(
                            fontWeight: FontWeight.w700,
                            fontSize: 15,
                            color: AppColors.discordTextActive,
                          ),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      const Icon(Icons.keyboard_arrow_down,
                          size: 18, color: AppColors.discordTextNormal),
                    ],
                  ),
                ),
              ),


              Expanded(
                child: ListView(
                  padding: const EdgeInsets.symmetric(vertical: 8),
                  children: [

                    if (announcements.isNotEmpty) ...[
                      _buildCategoryHeader('📢 ANNOUNCEMENTS'),
                      ...announcements
                          .map((ch) => _buildChannelTile(ch, channel)),
                      const SizedBox(height: 12),
                    ],


                    if (textChannels.isNotEmpty) ...[
                      _buildCategoryHeader('# TEXT CHANNELS'),
                      ...textChannels
                          .map((ch) => _buildChannelTile(ch, channel)),
                      const SizedBox(height: 12),
                    ],


                    if (voiceChannels.isNotEmpty) ...[
                      Row(
                        children: <Widget>[
                          Expanded(
                            child: _buildCategoryHeader('🔊 VOICE CHANNELS'),
                          ),
                          IconButton(
                            icon: const Icon(Icons.info_outline,
                                size: 16,
                                color: AppColors.discordTextMuted),
                            tooltip: 'Bot voice status',
                            onPressed: _showVoiceBotStatus,
                          ),
                        ],
                      ),
                      ...voiceChannels.map((ch) {
                        final bool isBotInThis =
                            ch.id == guild?.connectedVoiceChannelId;
                        return _buildVoiceChannelTile(ch, channel, isBotInThis);
                      }),
                      const SizedBox(height: 12),
                    ],

                    if ((guild?.channels.isEmpty ?? true)) ...[
                      const Padding(
                        padding: EdgeInsets.all(16.0),
                        child: Text(
                          'No readable channels on this server.\nMake sure the bot has View Channel permissions.',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                              fontSize: 12, color: AppColors.discordTextMuted),
                        ),
                      ),
                    ],
                  ],
                ),
              ),


              if (_activeVoiceChannel != null) ...[
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  decoration: const BoxDecoration(
                    color: AppColors.chatSurface,
                    border: Border(
                        top: BorderSide(
                            color: AppColors.discordGreen, width: 2)),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.sensors,
                          size: 18, color: AppColors.discordGreen),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'Voice Connected',
                              style: const TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.bold,
                                  color: AppColors.discordGreen),
                            ),
                            Text(
                              '${_activeVoiceChannel!.name} · '
                              '${VoiceCallService.instance.isConnected ? 'WebRTC connected' : 'Connecting...'}',
                              style: const TextStyle(
                                  fontSize: 10,
                                  color: AppColors.discordTextMuted),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ],
                        ),
                      ),
                      IconButton(
                        icon: const Icon(Icons.call_end,
                            size: 16, color: AppColors.discordRed),
                        tooltip: 'Disconnect',
                        splashRadius: 14,
                        onPressed: _leaveVoiceChannel,
                      ),
                    ],
                  ),
                ),
              ],


              Container(
                height: 52,
                padding: const EdgeInsets.symmetric(horizontal: 10),
                color: AppColors.discordUserTray,
                child: Row(
                  children: [

                    Stack(
                      children: [
                        CircleAvatar(
                          radius: 16,
                          backgroundColor: AppColors.discordBlurple,
                          child: Text(
                            (_auth.user?.username.isNotEmpty ?? false)
                                ? _auth.user!.username[0].toUpperCase()
                                : 'W',
                            style: const TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.bold,
                                color: Colors.white),
                          ),
                        ),
                        Positioned(
                          right: 0,
                          bottom: 0,
                          child: Container(
                            width: 10,
                            height: 10,
                            decoration: BoxDecoration(
                              color: AppColors.discordGreen,
                              shape: BoxShape.circle,
                              border: Border.all(
                                  color: AppColors.discordUserTray, width: 2),
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(width: 8),


                    Expanded(
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            _auth.user?.username ?? 'Wanderer',
                            style: const TextStyle(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w700,
                              color: AppColors.discordTextActive,
                            ),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                          Text(
                            _auth.user?.isOwner == true
                                ? 'Online · Owner'
                                : 'Online',
                            style: const TextStyle(
                                fontSize: 10.5,
                                color: AppColors.discordTextMuted),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ],
                      ),
                    ),


                    IconButton(
                      icon: Icon(_isMicMuted ? Icons.mic_off : Icons.mic,
                          size: 16),
                      color: _isMicMuted
                          ? AppColors.discordRed
                          : AppColors.discordTextNormal,
                      tooltip: _isMicMuted ? 'Unmute' : 'Mute',
                      padding: EdgeInsets.zero,
                      constraints:
                          const BoxConstraints(minWidth: 28, minHeight: 28),
                      onPressed: () =>
                          _toggleMicMute(),
                    ),


                    IconButton(
                      icon: Icon(
                          _isDeafened ? Icons.headset_off : Icons.headset,
                          size: 16),
                      color: _isDeafened
                          ? AppColors.discordRed
                          : AppColors.discordTextNormal,
                      tooltip: _isDeafened ? 'Undeafen' : 'Deafen',
                      padding: EdgeInsets.zero,
                      constraints:
                          const BoxConstraints(minWidth: 28, minHeight: 28),
                      onPressed: () =>
                          _toggleDeafen(),
                    ),


                    IconButton(
                      icon: const Icon(Icons.settings,
                          size: 16, color: AppColors.discordTextNormal),
                      tooltip: 'User Settings',
                      padding: EdgeInsets.zero,
                      constraints:
                          const BoxConstraints(minWidth: 28, minHeight: 28),
                      onPressed: () => context.go('/settings'),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),


        Expanded(
          child: channel?.isVoice == true
              ? _buildVoiceStage(channel!, guild)
              : _buildTextChatStage(channel, guild, currentUserId),
        ),
      ],
    );
  }



  Widget _buildCompactChat(
      GuildModel? guild, ChannelModel? channel, String currentUserId) {
    final List<ChannelModel> channels = guild?.channels ?? <ChannelModel>[];
    final Widget stage = channel?.isVoice == true
        ? _buildVoiceStage(channel!, guild)
        : _buildTextChatStage(channel, guild, currentUserId);




    return Row(
      children: [
        Container(
          width: 56,
          color: AppColors.discordRail,
          child: Column(
            children: [
              const SizedBox(height: 8),
              InkWell(
                onTap: () => context.go('/events'),
                borderRadius: BorderRadius.circular(16),
                child: Container(
                  width: 44,
                  height: 44,
                  decoration: BoxDecoration(
                    color: AppColors.discordBlurple,
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: const Center(
                    child: Text('🌙', style: TextStyle(fontSize: 20)),
                  ),
                ),
              ),
              const SizedBox(height: 8),
              Container(width: 32, height: 2, color: AppColors.discordChannelHover),
              const SizedBox(height: 8),
              Expanded(
                child: ListView.separated(
                  padding: EdgeInsets.zero,
                  itemCount: _guildCtrl.guilds.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (context, idx) {
                    final GuildModel g = _guildCtrl.guilds[idx];
                    return _buildCompactServerIcon(g, g.id == guild?.id);
                  },
                ),
              ),
              InkWell(
                onTap: () => ServerDiscoveryDialog.show(context),
                borderRadius: BorderRadius.circular(16),
                child: Container(
                  width: 44,
                  height: 44,
                  decoration: const BoxDecoration(
                    color: AppColors.discordSidebar,
                    shape: BoxShape.circle,
                  ),
                  child: const Icon(Icons.explore,
                      color: AppColors.discordGreen, size: 22),
                ),
              ),
              const SizedBox(height: 8),
            ],
          ),
        ),
        Expanded(
          child: Column(
            children: [
              SizedBox(
                height: 46,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  itemCount: channels.length + 1,
                  separatorBuilder: (_, __) => const SizedBox(width: 6),
                  itemBuilder: (context, idx) {
                    if (idx == 0) {

                      return Padding(
                        padding: const EdgeInsets.symmetric(vertical: 5),
                        child: InkWell(
                          onTap: guild == null
                              ? null
                              : () => _showServerMenu(context, guild),
                          borderRadius: BorderRadius.circular(8),
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10),
                            alignment: Alignment.center,
                            decoration: BoxDecoration(
                              color: AppColors.discordSidebar,
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                ConstrainedBox(
                                  constraints: const BoxConstraints(maxWidth: 110),
                                  child: Text(
                                    guild?.name ?? 'No server',
                                    style: const TextStyle(
                                        fontSize: 12,
                                        color: AppColors.discordTextActive),
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                                const Icon(Icons.expand_more,
                                    size: 14, color: AppColors.discordTextMuted),
                              ],
                            ),
                          ),
                        ),
                      );
                    }
                    final ChannelModel c = channels[idx - 1];
                    final bool selected = c.id == channel?.id;
                    return Padding(
                      padding: const EdgeInsets.symmetric(vertical: 5),
                      child: InkWell(
                        onTap: () async {
                          if (c.id == channel?.id) return;
                          _guildCtrl.selectChannel(c);
                          await _loadMessages();
                        },
                        borderRadius: BorderRadius.circular(8),
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 12),
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            color: selected
                                ? AppColors.discordChannelSelected
                                : AppColors.discordSidebar,
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                c.isVoice
                                    ? Icons.volume_up
                                    : (c.isAnnouncement
                                        ? Icons.campaign
                                        : Icons.tag),
                                size: 14,
                                color: selected
                                    ? AppColors.discordTextActive
                                    : AppColors.discordTextMuted,
                              ),
                              const SizedBox(width: 6),
                              Text(
                                c.name,
                                style: TextStyle(
                                  fontSize: 12,
                                  color: selected
                                      ? AppColors.discordTextActive
                                      : AppColors.discordTextMuted,
                                ),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ],
                          ),
                        ),
                      ),
                    );
                  },
                ),
              ),
              if (_activeVoiceChannel != null) _compactVoiceBar(),
              Expanded(child: stage),
            ],
          ),
        ),
      ],
    );
  }



  Widget _compactVoiceBar() {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: const BoxDecoration(
        color: AppColors.chatSurface,
        border: Border(top: BorderSide(color: AppColors.jade, width: 2)),
      ),
      child: Row(
        children: [
          Icon(Icons.sensors,
              size: 16,
              color: _localSpeaking ? AppColors.jade : AppColors.discordTextMuted),
          const SizedBox(width: 6),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  _activeVoiceChannel!.name,
                  style: const TextStyle(
                      fontSize: 11, fontWeight: FontWeight.bold,
                      color: AppColors.discordGreen),
                  overflow: TextOverflow.ellipsis,
                ),
                Text('P2P · $_voiceQuality',
                    style: const TextStyle(
                        fontSize: 10, color: AppColors.discordTextMuted)),
              ],
            ),
          ),
          IconButton(
            icon: Icon(_isMicMuted ? Icons.mic_off : Icons.mic, size: 18),
            color: _isMicMuted ? AppColors.crimson : AppColors.jade,
            tooltip: _isMicMuted ? 'Unmute' : 'Mute',
            onPressed: _toggleMicMute,
          ),
          IconButton(
            icon: Icon(_isDeafened ? Icons.headset_off : Icons.headset,
                size: 18),
            color: _isDeafened ? AppColors.crimson : Colors.white,
            tooltip: _isDeafened ? 'Undeafen' : 'Deafen',
            onPressed: _toggleDeafen,
          ),
          IconButton(
            icon: const Icon(Icons.call_end, size: 18, color: AppColors.crimson),
            tooltip: 'Disconnect',
            onPressed: _leaveVoiceChannel,
          ),
        ],
      ),
    );
  }

  Widget _buildCompactServerIcon(GuildModel g, bool selected) {
    return SizedBox(
      width: 48,
      height: 48,
      child: Stack(
        alignment: Alignment.centerLeft,
        children: [
          if (selected)
            Positioned(
              left: 0,
              child: Container(
                width: 3,
                height: 36,
                decoration: const BoxDecoration(
                  color: Colors.white,
                  borderRadius:
                      BorderRadius.horizontal(right: Radius.circular(3)),
                ),
              ),
            ),
          Center(
            child: InkWell(
              onTap: () async {
                if (g.id == _guildCtrl.currentGuild?.id) return;
                await _guildCtrl.selectGuild(g);
                await _loadMessages();
              },
              borderRadius:
                  BorderRadius.circular(selected ? 16 : 24),
              child: Container(
                width: 44,
                height: 44,
                decoration: BoxDecoration(
                  borderRadius:
                      BorderRadius.circular(selected ? 16 : 24),
                  color: selected
                      ? AppColors.discordBlurple
                      : AppColors.discordSidebar,
                ),
                child: ClipRRect(
                  borderRadius:
                      BorderRadius.circular(selected ? 16 : 24),
                  child: g.icon != null && g.icon!.isNotEmpty
                      ? Image.network(
                          g.icon!,
                          fit: BoxFit.cover,
                          cacheWidth: 88,
                          errorBuilder: (_, __, ___) => Center(
                            child: Text(
                              g.name.isNotEmpty ? g.name[0].toUpperCase() : 'S',
                              style: const TextStyle(
                                  fontWeight: FontWeight.bold,
                                  fontSize: 16,
                                  color: Colors.white),
                            ),
                          ),
                        )
                      : Center(
                          child: Text(
                            g.name.isNotEmpty ? g.name[0].toUpperCase() : 'S',
                            style: const TextStyle(
                                fontWeight: FontWeight.bold,
                                fontSize: 16,
                                color: Colors.white),
                          ),
                        ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }


  Widget _buildCategoryHeader(String title) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
      child: Text(
        title,
        style: const TextStyle(
          fontSize: 11,
          fontWeight: FontWeight.w700,
          color: AppColors.discordTextMuted,
          letterSpacing: 0.6,
        ),
      ),
    );
  }

  Widget _buildChannelTile(ChannelModel ch, ChannelModel? activeChan) {
    final bool isSelected = activeChan?.id == ch.id;

    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 8, vertical: 1.5),
      decoration: BoxDecoration(
        color:
            isSelected ? AppColors.discordChannelSelected : Colors.transparent,
        borderRadius: BorderRadius.circular(4),
      ),
      child: ListTile(
        dense: true,
        contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 0),
        visualDensity: const VisualDensity(vertical: -3.5),
        leading: Icon(
          ch.isAnnouncement ? Icons.campaign : Icons.tag,
          size: 18,
          color: isSelected
              ? AppColors.discordTextActive
              : AppColors.discordTextMuted,
        ),
        title: Row(
          children: [
            Expanded(
              child: Text(
                ch.name,
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: isSelected ? FontWeight.w600 : FontWeight.w500,
                  color: isSelected
                      ? AppColors.discordTextActive
                      : AppColors.discordTextNormal,
                ),
                overflow: TextOverflow.ellipsis,
              ),
            ),
            if (ch.nsfw) const Text(' 🔞', style: TextStyle(fontSize: 11)),
            if (!ch.canSend)
              const Icon(Icons.lock_outline,
                  size: 13, color: AppColors.discordTextMuted),
          ],
        ),
        onTap: () {
          if (activeChan?.id != ch.id) {
            _guildCtrl.selectChannel(ch);
            _loadMessages();
          }
        },
      ),
    );
  }

  Widget _buildVoiceChannelTile(
      ChannelModel ch, ChannelModel? activeChan, bool isBotInThis) {
    final bool isSelected = activeChan?.id == ch.id;
    final bool isInThisVoice = _activeVoiceChannel?.id == ch.id;

    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 8, vertical: 1.5),
      decoration: BoxDecoration(
        color: isSelected || isInThisVoice
            ? AppColors.discordChannelSelected
            : Colors.transparent,
        borderRadius: BorderRadius.circular(4),
      ),
      child: ListTile(
        dense: true,
        contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 0),
        visualDensity: const VisualDensity(vertical: -3.5),
        leading: Icon(
          isInThisVoice ? Icons.volume_up : Icons.volume_down_outlined,
          size: 18,
          color: isInThisVoice
              ? AppColors.discordGreen
              : (isSelected
                  ? AppColors.discordTextActive
                  : AppColors.discordTextMuted),
        ),
        title: Row(
          children: [
            Expanded(
              child: Text(
                ch.name,
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: isSelected || isInThisVoice
                      ? FontWeight.w600
                      : FontWeight.w500,
                  color: isInThisVoice
                      ? AppColors.discordGreen
                      : (isSelected
                          ? AppColors.discordTextActive
                          : AppColors.discordTextNormal),
                ),
                overflow: TextOverflow.ellipsis,
              ),
            ),
            if (isBotInThis) ...[
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
                decoration: BoxDecoration(
                  color: AppColors.gold,
                  borderRadius: BorderRadius.circular(3),
                ),
                child: const Text('BOT',
                    style: TextStyle(
                        fontSize: 9.5,
                        fontWeight: FontWeight.bold,
                        color: Colors.black)),
              ),
              const SizedBox(width: 6),
            ],
            if (ch.userCount > 0)
              Text('${ch.userCount}',
                  style: const TextStyle(
                      fontSize: 12, color: AppColors.discordTextMuted)),
          ],
        ),
        onTap: () {
          _guildCtrl.selectChannel(ch);
          setState(() {});
        },
      ),
    );
  }


  Widget _buildVoiceStage(ChannelModel voiceChan, GuildModel? guild) {
    final bool wide = MediaQuery.of(context).size.width >= 900;
    final bool isConnected = _activeVoiceChannel?.id == voiceChan.id;
    final String? botChanId = guild?.connectedVoiceChannelId;
    final bool isBotInThis = botChanId == voiceChan.id;
    final bool isBotInOther =
        botChanId != null && botChanId.isNotEmpty && botChanId != voiceChan.id;

    final Map<String, RTCVideoRenderer> renderers =
        VoiceCallService.instance.renderers;



    final List<String> roster =
        isConnected ? _mockVoicePeers : const <String>[];
    final String selfName = _auth.user?.username ?? 'You';
    return Container(
      color: AppColors.darkCanvas,
      child: Column(
        children: [


          Offstage(
            child: SizedBox(
              width: 1,
              height: 1,
              child: Stack(
                children: renderers.entries
                    .map((e) => RTCVideoView(e.value))
                    .toList(growable: false),
              ),
            ),
          ),

          Container(
            height: 48,
            padding: const EdgeInsets.symmetric(horizontal: 20),
            decoration: BoxDecoration(
              color: AppColors.darkSurface,
              border: Border(
                bottom: BorderSide(
                  color: Theme.of(context).brightness == Brightness.dark
                      ? AppColors.darkBorder
                      : AppColors.lightBorder,
                ),
              ),
            ),
            child: Row(
              children: [
                const Icon(Icons.volume_up, size: 20, color: AppColors.jade),
                const SizedBox(width: 8),
                Flexible(
                  child: Text(
                    voiceChan.name,
                    style: const TextStyle(
                        fontWeight: FontWeight.w700, fontSize: 15),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                if (wide) ...[
                  const SizedBox(width: 12),
                  Container(height: 14, width: 1, color: AppColors.darkBorder),
                  const SizedBox(width: 12),
                  AppBadge(
                      label: 'P2P · $_voiceQuality',
                      variant: AppBadgeVariant.jade),
                ],
                const Spacer(),
                if (isConnected) ...[
                  IconButton(
                    icon:
                        Icon(_isMicMuted ? Icons.mic_off : Icons.mic, size: 18),
                    color: _isMicMuted ? AppColors.crimson : AppColors.jade,
                    tooltip: _isMicMuted ? 'Unmute Mic' : 'Mute Mic',
                    onPressed: _toggleMicMute,
                  ),
                  IconButton(
                    icon: Icon(_isDeafened ? Icons.headset_off : Icons.headset,
                        size: 18),
                    color: _isDeafened
                        ? AppColors.crimson
                        : AppColors.textPrimaryDark,
                    tooltip: _isDeafened ? 'Undeafen' : 'Deafen',
                    onPressed: _toggleDeafen,
                  ),
                  if (wide)
                    IconButton(
                      icon: const Icon(Icons.tune, size: 18),
                      color: AppColors.discordTextMuted,
                      tooltip: 'Audio devices & voice processing',
                      onPressed: _showVoiceAudioSettings,
                    ),
                  if (VoiceCallService.instance.settings.pttEnabled)
                    Listener(
                      onPointerDown: (_) =>
                          VoiceCallService.instance.setPushToTalk(true),
                      onPointerUp: (_) =>
                          VoiceCallService.instance.setPushToTalk(false),
                      onPointerCancel: (_) =>
                          VoiceCallService.instance.setPushToTalk(false),
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 10, vertical: 6),
                        decoration: BoxDecoration(
                          color: _localSpeaking
                              ? AppColors.jade
                              : AppColors.discordSidebar,
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: const Text('PTT',
                            style: TextStyle(
                                fontSize: 11, fontWeight: FontWeight.bold)),
                      ),
                    ),
                  const SizedBox(width: 8),
                  ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppColors.crimson,
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(
                          horizontal: 14, vertical: 8),
                    ),
                    icon: const Icon(Icons.call_end, size: 16),
                    label: wide
                        ? const Text('Disconnect VC',
                            style: TextStyle(
                                fontSize: 12, fontWeight: FontWeight.bold))
                        : const SizedBox.shrink(),
                    onPressed: _leaveVoiceChannel,
                  ),
                ] else ...[
                  ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppColors.jade,
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(
                          horizontal: 14, vertical: 8),
                    ),
                    icon: const Icon(Icons.phone, size: 16),
                    label: wide
                        ? const Text('Join Voice (P2P)',
                            style: TextStyle(
                                fontSize: 12, fontWeight: FontWeight.bold))
                        : const Text('Join',
                            style: TextStyle(
                                fontSize: 12, fontWeight: FontWeight.bold)),
                    onPressed: () => _joinVoiceChannel(voiceChan),
                  ),
                ],
              ],
            ),
          ),


          Expanded(
            child: SingleChildScrollView(
              padding: EdgeInsets.all(wide ? 24 : 12),
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 820),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [


                      if (wide) ...[

                      Container(
                        padding: const EdgeInsets.all(18),
                        decoration: BoxDecoration(
                          color: AppColors.darkSurface,
                          borderRadius: BorderRadius.circular(12),
                          border: Border.all(
                            color: isBotInThis
                                ? AppColors.gold.withValues(alpha: 0.6)
                                : AppColors.darkBorder,
                            width: isBotInThis ? 1.5 : 1,
                          ),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                Container(
                                  padding: const EdgeInsets.all(8),
                                  decoration: BoxDecoration(
                                    color: AppColors.goldGlow,
                                    borderRadius: BorderRadius.circular(8),
                                  ),
                                  child: const Icon(Icons.smart_toy,
                                      color: AppColors.gold, size: 22),
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Wrap(
                                        crossAxisAlignment:
                                            WrapCrossAlignment.center,
                                        spacing: 8,
                                        runSpacing: 4,
                                        children: [
                                          const Text(
                                            'Discord Voice Bot Bridge',
                                            style: TextStyle(
                                                fontWeight: FontWeight.w700,
                                                fontSize: 15),
                                          ),
                                          AppBadge(
                                            label: isBotInThis
                                                ? 'BRIDGED HERE'
                                                : (isBotInOther
                                                    ? 'IN OTHER VC'
                                                    : 'STANDBY'),
                                            variant: isBotInThis
                                                ? AppBadgeVariant.gold
                                                : (isBotInOther
                                                    ? AppBadgeVariant.crimson
                                                    : AppBadgeVariant.muted),
                                          ),
                                        ],
                                      ),
                                      const SizedBox(height: 3),
                                      const Text(
                                        'Architecture constraint: Discord limits 1 bot connection per server. Users can VC in any channel over P2P mesh; only 1 channel can bridge the Discord bot simultaneously.',
                                        style: TextStyle(
                                            fontSize: 12,
                                            color: AppColors.textSecondaryDark,
                                            height: 1.3),
                                      ),
                                    ],
                                  ),
                                ),
                                const SizedBox(width: 12),


                                if (_isBotActionLoading) ...[
                                  const SizedBox(
                                    width: 24,
                                    height: 24,
                                    child: CircularProgressIndicator(
                                        strokeWidth: 2),
                                  ),
                                ] else if (isBotInThis) ...[
                                  ElevatedButton.icon(
                                    style: ElevatedButton.styleFrom(
                                      backgroundColor: AppColors.darkCardHover,
                                      foregroundColor: AppColors.crimson,
                                      side: const BorderSide(
                                          color: AppColors.crimson, width: 1),
                                    ),
                                    icon: const Icon(Icons.link_off, size: 16),
                                    label: const Text('Disconnect Bot'),
                                    onPressed: _disconnectBotFromVoice,
                                  ),
                                ] else if (isBotInOther) ...[
                                  ElevatedButton.icon(
                                    style: ElevatedButton.styleFrom(
                                      backgroundColor: AppColors.gold,
                                      foregroundColor: Colors.black,
                                    ),
                                    icon: const Icon(Icons.sync_alt, size: 16),
                                    label: Text(
                                        'Move Bot Here (${guild?.connectedVoiceChannelName ?? ''})'),
                                    onPressed: () =>
                                        _summonBotToVoice(voiceChan.id),
                                  ),
                                ] else ...[
                                  ElevatedButton.icon(
                                    style: ElevatedButton.styleFrom(
                                      backgroundColor: AppColors.gold,
                                      foregroundColor: Colors.black,
                                    ),
                                    icon: const Icon(Icons.link, size: 16),
                                    label: const Text('Summon Bot to Voice'),
                                    onPressed: () =>
                                        _summonBotToVoice(voiceChan.id),
                                  ),
                                ],
                              ],
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 24),
                      ],


                      Text(
                        'Wanderers in VC (${roster.length})',
                        style: const TextStyle(
                            fontWeight: FontWeight.w700, fontSize: 16),
                      ),
                      const SizedBox(height: 12),

                      if (roster.isEmpty) ...[
                        Container(
                          padding: const EdgeInsets.all(20),
                          decoration: BoxDecoration(
                            color: AppColors.darkSurface,
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: AppColors.darkBorder),
                          ),
                          child: Center(
                            child: Column(
                              children: [
                                const Icon(Icons.graphic_eq,
                                    size: 48, color: AppColors.textMutedDark),
                                const SizedBox(height: 12),
                                Text(
                                  'Voice Channel #${voiceChan.name} is Empty',
                                  style: const TextStyle(
                                      fontSize: 16,
                                      fontWeight: FontWeight.w600),
                                ),
                                const SizedBox(height: 4),
                                const Text(
                                  'Click "Join Voice" above to hop in and speak via P2P audio.',
                                  style: TextStyle(
                                      fontSize: 13,
                                      color: AppColors.textSecondaryDark),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ] else ...[
                        GridView.builder(
                          shrinkWrap: true,
                          physics: const NeverScrollableScrollPhysics(),
                          gridDelegate:
                              SliverGridDelegateWithFixedCrossAxisCount(
                            crossAxisCount: wide ? 3 : 2,
                            crossAxisSpacing: 14,
                            mainAxisSpacing: 14,
                            childAspectRatio: wide ? 1.25 : 1.0,
                          ),
                          itemCount:
                              roster.length + (isBotInThis ? 1 : 0),
                          itemBuilder: (context, idx) {
                            if (isBotInThis && idx == roster.length) {
                              return _buildBotPeerCard();
                            }
                            final String username = roster[idx];
                            final bool self = username == selfName;
                            VoiceParticipant? participant;
                            if (!self) {
                              for (final VoiceParticipant p
                                  in _voiceParticipants) {
                                if (p.username == username) {
                                  participant = p;
                                  break;
                                }
                              }
                            }
                            return _buildUserPeerCard(
                              username,
                              participant: participant,
                              self: self,
                            );
                          },
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildUserPeerCard(
    String username, {
    VoiceParticipant? participant,
    bool self = false,
  }) {
    final bool muted = self ? _isMicMuted : (participant?.muted ?? false);
    final bool deafened = self ? _isDeafened : (participant?.deafened ?? false);
    final bool speaking = self
        ? _localSpeaking && !muted && !deafened
        : (participant?.speaking ?? false);
    final String status = muted
        ? 'Muted'
        : deafened
            ? 'Deafened'
            : speaking
                ? 'Speaking'
                : 'Listening';
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppColors.darkSurface,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(
          color: speaking
              ? AppColors.jade
              : (muted || deafened ? AppColors.darkBorder : AppColors.gold),
          width: speaking ? 2 : 1,
        ),
        boxShadow: speaking
            ? [
                BoxShadow(
                  color: AppColors.jade.withValues(alpha: 0.25),
                  blurRadius: 10,
                  spreadRadius: 1,
                )
              ]
            : null,
      ),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          CircleAvatar(
            radius: 28,
            backgroundColor: AppColors.goldGlow,
            child: Text(
              username.isNotEmpty ? username[0].toUpperCase() : 'W',
              style: const TextStyle(
                  fontSize: 22,
                  fontWeight: FontWeight.bold,
                  color: AppColors.gold),
            ),
          ),
          const SizedBox(height: 8),
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Flexible(
                child: Text(
                  username,
                  style: const TextStyle(
                      fontWeight: FontWeight.w600, fontSize: 13),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              if (muted || deafened) ...[
                const SizedBox(width: 4),
                Icon(
                  deafened ? Icons.headset_off : Icons.mic_off,
                  size: 14,
                  color: AppColors.crimson,
                ),
              ],
            ],
          ),
          const SizedBox(height: 2),
          Text(
            status,
            style: TextStyle(
              fontSize: 11,
              color: speaking ? AppColors.jade : AppColors.textMutedDark,
              fontWeight: FontWeight.w500,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildBotPeerCard() {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppColors.darkSurface,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: AppColors.gold, width: 2),
        boxShadow: [
          BoxShadow(
            color: AppColors.gold.withValues(alpha: 0.25),
            blurRadius: 10,
            spreadRadius: 1,
          )
        ],
      ),
      child: const Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          CircleAvatar(
            radius: 28,
            backgroundColor: AppColors.goldGlow,
            child: Icon(Icons.smart_toy, size: 28, color: AppColors.gold),
          ),
          SizedBox(height: 8),
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Text(
                'MoonStomper Bot',
                style: TextStyle(
                    fontWeight: FontWeight.w700,
                    fontSize: 13,
                    color: AppColors.gold),
              ),
            ],
          ),
          SizedBox(height: 2),
          Text(
            'Discord Audio Bridge',
            style: TextStyle(fontSize: 11, color: AppColors.goldLight),
          ),
        ],
      ),
    );
  }


  Widget _buildTextChatStage(
      ChannelModel? channel, GuildModel? guild, String currentUserId) {


    final bool showWideHeaderExtras = MediaQuery.sizeOf(context).width >= 900;
    return Container(
      color: AppColors.discordChat,
      child: Column(
        children: [

          Container(
            height: 48,
            padding: const EdgeInsets.symmetric(horizontal: 16),
            decoration: const BoxDecoration(
              color: AppColors.discordChat,
              border: Border(
                bottom: BorderSide(color: AppColors.chatSurface, width: 1.5),
              ),
            ),
            child: Row(
              children: [
                Icon(
                  channel?.isAnnouncement ?? false ? Icons.campaign : Icons.tag,
                  size: 20,
                  color: AppColors.discordTextMuted,
                ),
                const SizedBox(width: 8),
                Flexible(
                  child: Text(
                    channel != null ? channel.name : 'select-a-channel',
                    style: const TextStyle(
                      fontWeight: FontWeight.w700,
                      fontSize: 15,
                      color: AppColors.discordTextActive,
                    ),
                    overflow: TextOverflow.ellipsis,
                    maxLines: 1,
                  ),
                ),
                if (showWideHeaderExtras &&
                    (channel?.topic.isNotEmpty ?? false)) ...[
                  const SizedBox(width: 12),
                  Container(
                      height: 14,
                      width: 1,
                      color: AppColors.discordChannelHover),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      channel!.topic,
                      style: const TextStyle(
                          fontSize: 12, color: AppColors.discordTextMuted),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ] else
                  const Spacer(),



                if (showWideHeaderExtras) ...[
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(
                      color: AppColors.discordRail,
                      borderRadius: BorderRadius.circular(4),
                    ),
                    child: const Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          'Search',
                          style: TextStyle(
                              fontSize: 12, color: AppColors.discordTextMuted),
                        ),
                        SizedBox(width: 24),
                        Icon(Icons.search,
                            size: 14, color: AppColors.discordTextMuted),
                      ],
                    ),
                  ),
                  const SizedBox(width: 8),
                ],
                IconButton(
                  icon: const Icon(Icons.refresh,
                      size: 18, color: AppColors.discordTextNormal),
                  tooltip: 'Refresh messages',
                  splashRadius: 16,
                  onPressed: _loadMessages,
                ),
              ],
            ),
          ),


          Expanded(
            child: _isLoading
                ? const Center(
                    child: CircularProgressIndicator(
                        color: AppColors.discordBlurple))
                : _messages.isEmpty
                    ? Center(
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Container(
                              width: 68,
                              height: 68,
                              decoration: const BoxDecoration(
                                color: AppColors.chatBadge,
                                shape: BoxShape.circle,
                              ),
                              child: const Center(
                                child: Icon(Icons.tag,
                                    size: 40, color: Colors.white),
                              ),
                            ),
                            const SizedBox(height: 16),
                            Text(
                              'Welcome to #${channel?.name ?? 'general'}!',
                              style: const TextStyle(
                                fontSize: 24,
                                fontWeight: FontWeight.w800,
                                color: AppColors.discordTextActive,
                              ),
                            ),
                            const SizedBox(height: 6),
                            Text(
                              'This is the start of the #${channel?.name ?? 'general'} channel.',
                              style: const TextStyle(
                                  fontSize: 13.5,
                                  color: AppColors.discordTextMuted),
                            ),
                          ],
                        ),
                      )
                    : ListView.builder(
                        controller: _scrollController,
                        padding: const EdgeInsets.symmetric(
                            horizontal: 16, vertical: 12),
                        itemCount: _messages.length,
                        itemBuilder: (context, idx) {
                          final ChatMessageModel msg = _messages[idx];
                          final Color authorColor =
                              _parseRoleColor(msg.roleColorHex);
                          final bool isMine = msg.authorId == currentUserId ||
                              (currentUserId.isNotEmpty &&
                                  msg.authorName == _auth.user?.username);
                          final String? translation =
                              _translations[msg.effectiveId];
                          final bool isTranslating =
                              _translatingIds.contains(msg.effectiveId);
                          final bool isHighlighted =
                              _highlightedMessageId != null &&
                                  (msg.effectiveId == _highlightedMessageId ||
                                      msg.messageId == _highlightedMessageId ||
                                      msg.id == _highlightedMessageId);

                          final bool canSwipeDelete = isMine ||
                              _auth.user?.isOwner == true;
                          return Dismissible(
                            key: ValueKey<String>('msg_${msg.effectiveId}'),
                            direction: Responsive.isCompact(context)
                                ? (canSwipeDelete
                                    ? DismissDirection.endToStart
                                    : DismissDirection.startToEnd)
                                : DismissDirection.none,
                            background: Container(
                              alignment: Alignment.centerLeft,
                              padding: const EdgeInsets.symmetric(horizontal: 20),
                              color: AppColors.discordBlurple.withValues(alpha: 0.25),
                              child: const Icon(Icons.reply,
                                  color: AppColors.discordTextActive),
                            ),
                            secondaryBackground: Container(
                              alignment: Alignment.centerRight,
                              padding: const EdgeInsets.symmetric(horizontal: 20),
                              color: AppColors.crimson.withValues(alpha: 0.25),
                              child: const Icon(Icons.delete_outline,
                                  color: AppColors.crimson),
                            ),
                            confirmDismiss: (DismissDirection direction) async {
                              HapticFeedback.lightImpact();
                              if (direction == DismissDirection.endToStart &&
                                  canSwipeDelete) {
                                unawaited(_deleteMessage(msg));
                              } else {
                                setState(() => _replyingTo = msg);
                              }


                              return false;
                            },
                            child: AnimatedContainer(
                            duration: const Duration(milliseconds: 300),
                            padding: const EdgeInsets.symmetric(
                                vertical: 4, horizontal: 8),
                            margin: const EdgeInsets.symmetric(vertical: 2),
                            decoration: BoxDecoration(
                              color: isHighlighted
                                  ? AppColors.gold.withValues(alpha: 0.15)
                                  : Colors.transparent,
                              borderRadius: BorderRadius.circular(8),
                              border: isHighlighted
                                  ? Border.all(
                                      color:
                                          AppColors.gold.withValues(alpha: 0.5),
                                      width: 1)
                                  : null,
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [

                                if (msg.replyTo != null) ...[
                                  Padding(
                                    padding: const EdgeInsets.only(
                                        left: 36, bottom: 3),
                                    child: InkWell(
                                      onTap: () => _jumpToMessage(msg.replyTo!),
                                      borderRadius: BorderRadius.circular(4),
                                      mouseCursor: SystemMouseCursors.click,
                                      child: Padding(
                                        padding: const EdgeInsets.symmetric(
                                            horizontal: 4, vertical: 2),
                                        child: Row(
                                          mainAxisSize: MainAxisSize.min,
                                          children: [
                                            const Icon(Icons.reply,
                                                size: 13,
                                                color: AppColors.gold),
                                            const SizedBox(width: 4),
                                            Text(
                                              'Replying to @${_resolveReplyAuthor(msg)}',
                                              style: const TextStyle(
                                                fontSize: 11,
                                                color: AppColors.gold,
                                                fontWeight: FontWeight.w600,
                                              ),
                                            ),
                                            if (_resolveReplyContent(msg)
                                                .isNotEmpty) ...[
                                              const SizedBox(width: 6),
                                              Flexible(
                                                child: Text(
                                                  _resolveReplyContent(msg),
                                                  maxLines: 1,
                                                  overflow:
                                                      TextOverflow.ellipsis,
                                                  style: TextStyle(
                                                    fontSize: 11,
                                                    color: AppColors
                                                        .discordTextMuted
                                                        .withValues(
                                                            alpha: 0.85),
                                                    fontStyle: FontStyle.italic,
                                                  ),
                                                ),
                                              ),
                                            ],
                                          ],
                                        ),
                                      ),
                                    ),
                                  ),
                                ],

                                Row(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [

                                    CircleAvatar(
                                      radius: 16,
                                      backgroundColor: AppColors.darkCardHover,
                                      backgroundImage:
                                          msg.authorAvatar != null &&
                                                  msg.authorAvatar!.isNotEmpty
                                              ? NetworkImage(msg.authorAvatar!)
                                              : null,
                                      child: msg.authorAvatar == null ||
                                              msg.authorAvatar!.isEmpty
                                          ? Text(
                                              msg.authorName.isNotEmpty
                                                  ? msg.authorName[0]
                                                      .toUpperCase()
                                                  : 'W',
                                              style: const TextStyle(
                                                  fontSize: 12,
                                                  color: AppColors.gold),
                                            )
                                          : null,
                                    ),
                                    const SizedBox(width: 10),


                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Row(
                                            children: [
                                              Text(
                                                msg.authorName,
                                                style: TextStyle(
                                                  fontWeight: FontWeight.w600,
                                                  fontSize: 13,
                                                  color: authorColor,
                                                ),
                                              ),
                                              const SizedBox(width: 8),
                                              Text(
                                                Formatters.timeAgo(
                                                    msg.timestamp),
                                                style: const TextStyle(
                                                    fontSize: 11,
                                                    color: AppColors
                                                        .textMutedDark),
                                              ),
                                              if (msg.isPending) ...[
                                                const SizedBox(width: 6),
                                                const Text(
                                                  '(sending...)',
                                                  style: TextStyle(
                                                      fontSize: 11,
                                                      color: AppColors
                                                          .textMutedDark,
                                                      fontStyle:
                                                          FontStyle.italic),
                                                ),
                                              ],
                                              const Spacer(),
                                              IconButton(
                                                icon: const Icon(Icons.reply,
                                                    size: 15),
                                                tooltip: 'Reply',
                                                splashRadius: 16,
                                                onPressed: () {
                                                  setState(
                                                      () => _replyingTo = msg);
                                                },
                                              ),
                                              IconButton(
                                                icon: isTranslating
                                                    ? const SizedBox(
                                                        width: 12,
                                                        height: 12,
                                                        child:
                                                            CircularProgressIndicator(
                                                                strokeWidth:
                                                                    1.5),
                                                      )
                                                    : const Icon(
                                                        Icons.g_translate,
                                                        size: 15),
                                                tooltip: translation != null
                                                    ? 'Hide Translation'
                                                    : 'Translate',
                                                splashRadius: 16,
                                                onPressed: () =>
                                                    _translateMessage(msg),
                                              ),
                                              if (isMine ||
                                                  _auth.user?.isOwner ==
                                                      true) ...[
                                                IconButton(
                                                  icon: const Icon(
                                                      Icons.edit_outlined,
                                                      size: 15),
                                                  tooltip: 'Edit Message',
                                                  splashRadius: 16,
                                                  onPressed: () =>
                                                      _editMessage(msg),
                                                ),
                                                IconButton(
                                                  icon: const Icon(
                                                      Icons.delete_outline,
                                                      size: 15,
                                                      color: AppColors.error),
                                                  tooltip: 'Delete Message',
                                                  splashRadius: 16,
                                                  onPressed: () =>
                                                      _deleteMessage(msg),
                                                ),
                                              ],
                                            ],
                                          ),
                                          const SizedBox(height: 2),


                                          Builder(
                                            builder: (context) {
                                              final List<String> rawFound =
                                                  <String>[...msg.attachments];
                                              final RegExp urlExp = RegExp(
                                                  r'''https?://[^\s<>"']+''');
                                              for (final Match m in urlExp
                                                  .allMatches(msg.content)) {
                                                final String u = m.group(0)!;
                                                if (MediaImageView.isImageUrl(
                                                        u) &&
                                                    !rawFound.contains(u)) {
                                                  rawFound.add(u);
                                                }
                                              }

                                              final List<String> mediaUrls =
                                                  _cleanAndDeduplicateMediaUrls(
                                                      rawFound);

                                              String textToShow = msg.content;
                                              final List<String> urlsToStrip =
                                                  <String>[...rawFound]..sort(
                                                      (a, b) => b.length
                                                          .compareTo(a.length));
                                              for (final String u
                                                  in urlsToStrip) {
                                                textToShow = textToShow
                                                    .replaceAll(u, '');
                                              }
                                              textToShow = textToShow.replaceAll(
                                                  RegExp(
                                                      r'''https?://[^\s<>"']+'''),
                                                  '');
                                              textToShow = textToShow.replaceAll(
                                                  RegExp(
                                                      r'\?(?:ex=[0-9a-fA-F]+|[a-zA-Z0-9_=&-]+)+'),
                                                  '');
                                              textToShow = textToShow
                                                  .replaceAll(
                                                      RegExp(
                                                          r'^[<>&?]+|[<>&?]+$'),
                                                      '')
                                                  .trim();

                                              return Column(
                                                crossAxisAlignment:
                                                    CrossAxisAlignment.start,
                                                children: [
                                                  if (textToShow.isNotEmpty)
                                                    _buildMessageText(
                                                        textToShow),
                                                  if (mediaUrls.isNotEmpty)
                                                    Padding(
                                                      padding:
                                                          const EdgeInsets.only(
                                                              top: 6),
                                                      child: Wrap(
                                                        spacing: 8,
                                                        runSpacing: 8,
                                                        children:
                                                            mediaUrls.map((u) {
                                                          return MediaImageView(
                                                            imageUrl: u,
                                                            maxHeight: 240,
                                                            maxWidth: 380,
                                                          );
                                                        }).toList(),
                                                      ),
                                                    ),
                                                ],
                                              );
                                            },
                                          ),

                                          if (translation != null) ...[
                                            const SizedBox(height: 4),
                                            Container(
                                              padding: const EdgeInsets.all(6),
                                              decoration: BoxDecoration(
                                                color: AppColors.darkCardHover,
                                                borderRadius:
                                                    BorderRadius.circular(6),
                                                border: Border.all(
                                                    color: AppColors.gold
                                                        .withValues(
                                                            alpha: 0.3)),
                                              ),
                                              child: Row(
                                                crossAxisAlignment:
                                                    CrossAxisAlignment.start,
                                                children: [
                                                  const Text('🌐 ',
                                                      style: TextStyle(
                                                          fontSize: 11)),
                                                  Expanded(
                                                    child: SelectableText(
                                                      translation,
                                                      style: const TextStyle(
                                                          fontSize: 12.5,
                                                          fontStyle:
                                                              FontStyle.italic),
                                                    ),
                                                  ),
                                                ],
                                              ),
                                            ),
                                          ],
                                        ],
                                      ),
                                    ),
                                  ],
                                ),
                              ],
                            ),
                          ),
                          );
                        },
                      ),
          ),


          if (_replyingTo != null) ...[
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
              color: AppColors.darkCardHover,
              child: Row(
                children: [
                  const Icon(Icons.reply, size: 14, color: AppColors.gold),
                  const SizedBox(width: 6),
                  Text(
                    'Replying to @${_replyingTo!.authorName}: ',
                    style: const TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: AppColors.gold),
                  ),
                  Expanded(
                    child: Text(
                      _replyingTo!.content,
                      style: const TextStyle(
                          fontSize: 12, color: AppColors.textSecondaryDark),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  IconButton(
                    icon: const Icon(Icons.close, size: 14),
                    tooltip: 'Cancel reply',
                    splashRadius: 14,
                    onPressed: () => setState(() => _replyingTo = null),
                  ),
                ],
              ),
            ),
          ],


          Container(
            margin: const EdgeInsets.fromLTRB(16, 0, 16, 16),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
            decoration: BoxDecoration(
              color: AppColors.discordInput,
              borderRadius: BorderRadius.circular(8),
            ),
            child: Row(
              children: [

                Expanded(
                  child: TextField(
                    controller: _msgController,
                    enabled: channel?.canSend != false,
                    style: const TextStyle(
                        color: AppColors.discordTextActive, fontSize: 14),
                    decoration: InputDecoration(
                      hintText: channel?.canSend == false
                          ? (Responsive.isCompact(context)
                              ? '🔒 No send permission'
                              : '🔒 You do not have permission to send messages here.')
                          : (channel != null
                              ? 'Message #${channel.name}'
                              : 'Select a channel'),
                      hintStyle: const TextStyle(
                          color: AppColors.discordTextMuted, fontSize: 14),
                      border: InputBorder.none,
                      enabledBorder: InputBorder.none,
                      focusedBorder: InputBorder.none,
                      isDense: true,
                      contentPadding: const EdgeInsets.symmetric(vertical: 12),
                    ),
                    onSubmitted: (_) => _sendMessage(),
                  ),
                ),
                const SizedBox(width: 8),


                IconButton(
                  icon: const Icon(Icons.alternate_email,
                      color: AppColors.discordTextMuted, size: 18),
                  tooltip: 'Mention a member',
                  splashRadius: 18,
                  onPressed: guild == null ? null : _showMentionPicker,
                ),


                PopupMenuButton<String>(
                  tooltip: 'Translate into',
                  icon: const Icon(Icons.language,
                      color: AppColors.discordTextMuted, size: 18),
                  initialValue: _translateTo,
                  onSelected: (String value) {
                    if (mounted) setState(() => _translateTo = value);
                  },
                  itemBuilder: (BuildContext context) => _translateLangs.isEmpty
                      ? <PopupMenuEntry<String>>[
                          const PopupMenuItem<String>(
                              value: 'en', child: Text('English')),
                        ]
                      : _translateLangs.entries
                          .map((MapEntry<String, String> entry) =>
                              PopupMenuItem<String>(
                                value: entry.key,
                                child: Text(entry.value),
                              ))
                          .toList(),
                ),


                IconButton(
                  icon: _isSending
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(
                              strokeWidth: 2, color: AppColors.discordBlurple),
                        )
                      : const Icon(Icons.send_rounded,
                          color: AppColors.discordBlurple, size: 20),
                  onPressed: channel?.canSend != false ? _sendMessage : null,
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  List<String> _cleanAndDeduplicateMediaUrls(List<String> urls) {
    final Map<String, String> byBasePath = <String, String>{};
    bool hasDirectTenorGiphy = false;

    for (final String u in urls) {
      if (u.contains('media.tenor.com') ||
          u.contains('c.tenor.com') ||
          u.contains('i.giphy.com') ||
          u.contains('media.giphy.com')) {
        hasDirectTenorGiphy = true;
        break;
      }
    }

    for (final String u in urls) {
      if (hasDirectTenorGiphy &&
          (u.contains('tenor.com/view/') || u.contains('giphy.com/gifs/'))) {
        continue;
      }

      final String basePath = u.split('?').first.split('#').first;
      if (byBasePath.containsKey(basePath)) {
        final String existing = byBasePath[basePath]!;
        if (u.contains('?') && !existing.contains('?')) {
          byBasePath[basePath] = u;
        }
      } else {
        byBasePath[basePath] = u;
      }
    }

    return byBasePath.values.toList();
  }

  Widget _buildMessageText(String text) {
    final RegExp emojiRegExp = RegExp(r'<a?:([a-zA-Z0-9_]+):(\d+)>');
    if (!emojiRegExp.hasMatch(text)) {
      return SelectableText(
        text,
        style: const TextStyle(fontSize: 13.5, height: 1.4),
      );
    }

    final List<InlineSpan> spans = <InlineSpan>[];
    int lastIndex = 0;

    for (final Match m in emojiRegExp.allMatches(text)) {
      if (m.start > lastIndex) {
        spans.add(TextSpan(text: text.substring(lastIndex, m.start)));
      }
      final String fullMatch = m.group(0)!;
      final bool isAnimated = fullMatch.startsWith('<a:');
      final String name = m.group(1)!;
      final String id = m.group(2)!;
      final String emojiUrl =
          'https://cdn.discordapp.com/emojis/$id.${isAnimated ? "gif" : "png"}?size=48';

      spans.add(
        WidgetSpan(
          alignment: PlaceholderAlignment.middle,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 2),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(3),
              child: Image.network(
                emojiUrl,
                width: 20,
                height: 20,
                fit: BoxFit.contain,
                errorBuilder: (context, error, stackTrace) =>
                    Text(':$name:', style: const TextStyle(fontSize: 12)),
              ),
            ),
          ),
        ),
      );
      lastIndex = m.end;
    }

    if (lastIndex < text.length) {
      spans.add(TextSpan(text: text.substring(lastIndex)));
    }

    return SelectableText.rich(
      TextSpan(
        style: const TextStyle(
            fontSize: 13.5, height: 1.4, color: AppColors.textPrimaryDark),
        children: spans,
      ),
    );
  }
}
