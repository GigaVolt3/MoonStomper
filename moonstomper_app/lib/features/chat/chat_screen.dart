import 'dart:async';
import 'dart:io';
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:go_router/go_router.dart';
import 'package:http/http.dart' as http;
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/storage/local_storage.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/services/voice_call_service.dart';
import '../../core/services/voice_protocol.dart';
import '../../core/services/voice_settings.dart';
import '../../core/utils/responsive.dart';
import '../../models/chat_message_model.dart';
import '../../models/guild_model.dart';
import '../../state/auth_controller.dart';
import '../../state/guild_controller.dart';
import '../guilds/server_discovery_dialog.dart';
import '../messages/messages_controller.dart';
import '../messages/messages_screen.dart';
import 'chat_message_widgets.dart';
import 'chat_parsers.dart';
import 'chat_sidebar_widgets.dart';
import 'chat_voice_widgets.dart';
import '../../core/theme/app_typography.dart';

class ChatScreen extends StatefulWidget {
  const ChatScreen({super.key, this.initialDmMode = false});

  final bool initialDmMode;

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final TextEditingController _msgController = TextEditingController();
  final ScrollController _scrollController = ScrollController();
  final GuildController _guildCtrl = GuildController.instance;
  final AuthController _auth = AuthController.instance;
  final MessagesController _dmCtrl = MessagesController.instance;
  bool _isDmMode = false;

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
    _isDmMode = widget.initialDmMode;
    _guildCtrl.addListener(_onGuildStateChanged);
    _dmCtrl.addListener(_onDmStateChanged);
    VoiceCallService.instance.revision.addListener(_onVoiceStateChanged);
    _initChat();
  }

  @override
  void didUpdateWidget(covariant ChatScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.initialDmMode != oldWidget.initialDmMode && widget.initialDmMode) {
      setState(() => _isDmMode = true);
    }
  }

  void _onDmStateChanged() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _closeStream();
    _fallbackPollTimer?.cancel();
    _readMarkTimer?.cancel();
    _voiceHeartbeat?.cancel();
    _guildCtrl.removeListener(_onGuildStateChanged);
    _dmCtrl.removeListener(_onDmStateChanged);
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
    if ((ApiClient.instance.authToken ?? '').isNotEmpty) {
      unawaited(_dmCtrl.loadConversations());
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
                      Text(guild.id, style: AppTypography.caption11),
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
                    padding: AppSpacing.all24,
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
      final String raw = e.toString();
      final String friendly = (raw.contains('403') ||
              raw.toLowerCase().contains('no access') ||
              raw.toLowerCase().contains('permission denied'))
          ? 'You do not have access to this voice channel.'
          : 'Could not join voice. Please try again.';
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(friendly),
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

  Future<void> _selectVoiceOutput(String deviceId) async {
    final bool ok =
        await VoiceCallService.instance.switchAudioOutput(deviceId);
    if (!mounted) return;
    _onVoiceStateChanged();
    if (!ok) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
              'Could not switch audio output. Reconnect the device and try again.'),
          backgroundColor: AppColors.crimson,
        ),
      );
    }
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
              title: Text(label, style: AppTypography.body13),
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
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text('Devices', style: AppTypography.label13SemiBold),
                        TextButton.icon(
                          onPressed: () async {
                            await voice.refreshDevices();
                            if (!mounted) return;
                            setState(() {});
                          },
                          icon: const Icon(Icons.refresh, size: 16),
                          label: const Text('Refresh'),
                        ),
                      ],
                    ),
                    toggle('Push to talk (hold PTT)', s.pttEnabled,
                        (v) => s.pttEnabled = v),
                    if (defaultTargetPlatform != TargetPlatform.windows)
                      toggle('Voice activity detection', s.vadEnabled,
                          (v) => s.vadEnabled = v),
                    if (defaultTargetPlatform != TargetPlatform.windows) ...[
                      Text('Input sensitivity ${(s.sensitivity * 100).round()}%',
                          style: AppTypography.caption12),
                      Slider(
                        value: s.sensitivity,
                        min: 0.002,
                        max: 0.08,
                        onChanged: (double v) =>
                            setState(() => s.sensitivity = v),
                      ),
                    ],
                    Text('Output volume ${(s.outputVolume * 100).round()}%',
                        style: AppTypography.caption12),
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
                        onChanged: (String? id) async {
                          if (id == null) return;
                          final bool ok = await voice.switchAudioOutput(id);
                          if (!mounted || !context.mounted) return;
                          setState(() {});
                          if (!ok) {
                            ScaffoldMessenger.of(context).showSnackBar(
                              const SnackBar(
                                content: Text(
                                    'Could not switch audio output. Reconnect the device and try again.'),
                                backgroundColor: AppColors.crimson,
                              ),
                            );
                          }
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
              ? 'ðŸ¤– Bot successfully bridged to voice channel!'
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
              ? 'ðŸ¤– Bot disconnected from voice channel.'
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

  Widget _buildStage(
      ChannelModel? channel, GuildModel? guild, String currentUserId) {
    if (channel?.isVoice == true) {
      final ChannelModel voiceChan = channel!;
      final bool isConnected = _activeVoiceChannel?.id == voiceChan.id;
      return ChatVoiceStage(
        voiceChan: voiceChan,
        guild: guild,
        isConnected: isConnected,
        renderers: VoiceCallService.instance.renderers,
        roster: isConnected ? _mockVoicePeers : const <String>[],
        selfName: _auth.user?.username ?? 'You',
        voiceParticipants: _voiceParticipants,
        micMuted: _isMicMuted,
        deafened: _isDeafened,
        localSpeaking: _localSpeaking,
        voiceQuality: _voiceQuality,
        isBotActionLoading: _isBotActionLoading,
        pttEnabled: VoiceCallService.instance.settings.pttEnabled,
        onJoinVoice: _joinVoiceChannel,
        onLeaveVoice: _leaveVoiceChannel,
        onToggleMic: _toggleMicMute,
        onToggleDeafen: _toggleDeafen,
        onShowAudioSettings: _showVoiceAudioSettings,
        outputDevices: VoiceCallService.instance.snapshot.outputDevices,
        selectedOutputDeviceId:
            VoiceCallService.instance.settings.outputDeviceId,
        onSelectOutput: _selectVoiceOutput,
        onSummonBot: (ChannelModel vc) => _summonBotToVoice(vc.id),
        onDisconnectBot: _disconnectBotFromVoice,
        isConnecting: _isVoiceConnecting,
      );
    }
    return ChatTextStage(
      channel: channel,
      guild: guild,
      currentUserId: currentUserId,
      username: _auth.user?.username ?? '',
      isOwner: _auth.user?.isOwner == true,
      isLoading: _isLoading,
      isSending: _isSending,
      messages: _messages,
      translations: _translations,
      translatingIds: _translatingIds,
      highlightedMessageId: _highlightedMessageId,
      replyingTo: _replyingTo,
      translateTo: _translateTo,
      translateLangs: _translateLangs,
      scrollController: _scrollController,
      msgController: _msgController,
      onRefresh: _loadMessages,
      onDeleteMessage: _deleteMessage,
      onReplyMessage: (ChatMessageModel msg) =>
          setState(() => _replyingTo = msg),
      onCancelReply: () => setState(() => _replyingTo = null),
      onTranslateMessage: _translateMessage,
      onEditMessage: _editMessage,
      onJumpToMessage: _jumpToMessage,
      onSendMessage: _sendMessage,
      onShowMentionPicker: _showMentionPicker,
      onTranslateToChanged: (String value) {
        if (mounted) setState(() => _translateTo = value);
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final GuildModel? guild = _guildCtrl.currentGuild;
    final ChannelModel? channel = _guildCtrl.currentChannel;
    final String currentUserId = _auth.user?.userId ?? '';

    final bool effectiveDmMode =
        _isDmMode || (guild == null && _guildCtrl.guilds.isEmpty && !_guildCtrl.isLoading);

    if (_guildCtrl.isLoading && _guildCtrl.guilds.isEmpty && !effectiveDmMode) {
      return const Center(child: CircularProgressIndicator());
    }

    final Widget stage = effectiveDmMode
        ? const MessagesScreen()
        : _buildStage(channel, guild, currentUserId);

    if (Responsive.isCompact(context)) {
      return ChatCompactChrome(
        guilds: _guildCtrl.guilds,
        currentGuild: guild,
        currentChannel: channel,
        activeVoiceChannel: _activeVoiceChannel,
        localSpeaking: _localSpeaking,
        voiceQuality: _voiceQuality,
        isMicMuted: _isMicMuted,
        isDeafened: _isDeafened,
        isDmMode: effectiveDmMode,
        dmUnreadCount: _dmCtrl.totalUnread,
        onSelectDms: () {
          setState(() => _isDmMode = true);
          if ((ApiClient.instance.authToken ?? '').isNotEmpty &&
              _dmCtrl.conversations.isEmpty &&
              !_dmCtrl.isLoadingConversations) {
            unawaited(_dmCtrl.initialize());
          }
        },
        stage: stage,
        onGoEvents: () => context.go('/events'),
        onSelectGuild: (GuildModel g) async {
          setState(() => _isDmMode = false);
          await _guildCtrl.selectGuild(g);
          await _loadMessages();
        },
        onDiscoverServers: () => ServerDiscoveryDialog.show(context),
        onShowServerMenu: () => _showServerMenu(context, guild),
        onSelectChannel: (ChannelModel c) async {
          setState(() => _isDmMode = false);
          _guildCtrl.selectChannel(c);
          await _loadMessages();
        },
        onToggleMic: _toggleMicMute,
        onToggleDeafen: _toggleDeafen,
        onLeaveVoice: _leaveVoiceChannel,
      );
    }

    return Row(
      children: [
        ChatDesktopSidebar(
          guilds: _guildCtrl.guilds,
          currentGuild: guild,
          currentChannel: channel,
          activeVoiceChannel: _activeVoiceChannel,
          isVoiceConnected: VoiceCallService.instance.isConnected,
          username: _auth.user?.username,
          isOwner: _auth.user?.isOwner == true,
          isMicMuted: _isMicMuted,
          isDeafened: _isDeafened,
          isDmMode: effectiveDmMode,
          dmUnreadCount: _dmCtrl.totalUnread,
          hideChannelColumn: effectiveDmMode,
          onSelectDms: () {
            setState(() => _isDmMode = true);
            if ((ApiClient.instance.authToken ?? '').isNotEmpty &&
                _dmCtrl.conversations.isEmpty &&
                !_dmCtrl.isLoadingConversations) {
              unawaited(_dmCtrl.initialize());
            }
          },
          onGoEvents: () => context.go('/events'),
          onSelectGuild: (GuildModel g) async {
            setState(() => _isDmMode = false);
            await _guildCtrl.selectGuild(g);
            await _loadMessages();
          },
          onDiscoverServers: () => ServerDiscoveryDialog.show(context),
          onShowServerMenu: () => _showServerMenu(context, guild),
          onSelectTextChannel: (ChannelModel ch) {
            setState(() => _isDmMode = false);
            _guildCtrl.selectChannel(ch);
            _loadMessages();
          },
          onSelectVoiceChannel: (ChannelModel ch) {
            setState(() => _isDmMode = false);
            _guildCtrl.selectChannel(ch);
            setState(() {});
          },
          onShowVoiceBotStatus: _showVoiceBotStatus,
          onLeaveVoice: _leaveVoiceChannel,
          onToggleMic: _toggleMicMute,
          onToggleDeafen: _toggleDeafen,
          onGoSettings: () => context.go('/settings'),
        ),
        Expanded(child: stage),
      ],
    );
  }
}
