import 'dart:async';
import 'dart:io';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:go_router/go_router.dart';
import 'package:http/http.dart' as http;
import '../../widgets/owned_controllers.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/storage/local_storage.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/services/voice_call_service.dart';
import '../../core/services/voice_protocol.dart';
import '../../core/utils/responsive.dart';
import '../../models/chat_message_model.dart';
import '../../models/guild_model.dart';
import '../../state/auth_controller.dart';
import '../../state/guild_controller.dart';
import '../guilds/server_discovery_dialog.dart';
import '../messages/messages_controller.dart';
import '../messages/messages_screen.dart';
import '../ai_chat/ai_chat_screen.dart';
import '../../widgets/app_error_state.dart';
import '../../widgets/app_segmented.dart';
import 'chat_message_widgets.dart';
import 'chat_parsers.dart';
import 'chat_sidebar_widgets.dart';
import 'chat_voice_widgets.dart';
import 'voice_dock.dart';
import '../../core/theme/app_typography.dart';

/// C5: Chat is one destination with Servers | Messages | Assistant
/// segments. There is no Server/Portal mode switch and navigation never
/// hides while chatting.
enum ChatSegment { servers, messages, assistant }

class ChatScreen extends StatefulWidget {
  const ChatScreen({
    super.key,
    this.initialDmMode = false,
    this.initialConversationId,
    this.initialSegment,
  });

  final bool initialDmMode;
  final String? initialConversationId;
  final ChatSegment? initialSegment;

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final TextEditingController _msgController = TextEditingController();
  final ScrollController _scrollController = ScrollController();
  final GuildController _guildCtrl = GuildController.instance;
  final AuthController _auth = AuthController.instance;
  final MessagesController _dmCtrl = MessagesController.instance;
  ChatSegment _segment = ChatSegment.servers;

  final List<ChatMessageModel> _messages = <ChatMessageModel>[];
  final Map<String, String> _translations = <String, String>{};
  final Set<String> _translatingIds = <String>{};
  final TextEditingController _editController = TextEditingController();


  final List<Map<String, String>> _mentionMembers = <Map<String, String>>[];
  bool _isEditingMessage = false;


  Map<String, String> _translateLangs = <String, String>{};
  String _translateTo = 'en';
  String _translateOut = '';
  bool _autoTranslate = false;
  Future<void> _autoChain = Future<void>.value();
  Timer? _readMarkTimer;

  bool _isLoading = false;
  bool _loadFailed = false;
  // Which channel the messages on screen belong to.
  String _shownChannel = '';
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

  bool _showJumpPill = false;
  int _pendingBelow = 0;
  bool _loadingOlder = false;
  bool _hasMoreHistory = true;
  bool _compactChannelOpen = false;

  bool get _isAtBottom {
    if (!_scrollController.hasClients) return true;
    final ScrollPosition pos = _scrollController.position;
    return pos.maxScrollExtent - pos.pixels < 250;
  }

  void _onChatScroll() {
    if (!mounted || !_scrollController.hasClients) return;
    final ScrollPosition pos = _scrollController.position;
    final bool away = pos.maxScrollExtent - pos.pixels > 300;
    if (away != _showJumpPill || (!away && _pendingBelow != 0)) {
      setState(() {
        _showJumpPill = away;
        if (!away) _pendingBelow = 0;
      });
    }
    if (pos.pixels <= 120) {
      unawaited(_loadOlderMessages());
    }
  }

  Future<void> _loadOlderMessages() async {
    if (_loadingOlder || !_hasMoreHistory || _messages.isEmpty) return;
    final GuildModel? guild = _guildCtrl.currentGuild;
    final ChannelModel? channel = _guildCtrl.currentChannel;
    if (guild == null || channel == null || channel.isVoice) return;
    final ChatMessageModel oldest = _messages.first;
    final String before = (oldest.messageId != null &&
            oldest.messageId!.isNotEmpty)
        ? oldest.messageId!
        : oldest.effectiveId;
    if (before.isEmpty || before == '0') return;

    _loadingOlder = true;
    final double prevPixels = _scrollController.hasClients
        ? _scrollController.position.pixels
        : 0;
    final double prevMax = _scrollController.hasClients
        ? _scrollController.position.maxScrollExtent
        : 0;
    try {
      final dynamic res = await ApiClient.instance.get(
        ApiEndpoints.betaMessages(guild.id, channel.id,
            limit: 50, before: before),
        useCache: false,
      );
      List<ChatMessageModel> older = <ChatMessageModel>[];
      if (res is List<dynamic>) {
        older = res
            .whereType<Map<String, dynamic>>()
            .map((m) => ChatMessageModel.fromJson(m))
            .toList();
      } else if (res is Map<String, dynamic> &&
          res['messages'] is List<dynamic>) {
        older = (res['messages'] as List<dynamic>)
            .whereType<Map<String, dynamic>>()
            .map((m) => ChatMessageModel.fromJson(m))
            .toList();
      }
      if (!mounted || !_isCurrentChannel(guild.id, channel.id)) return;
      older.sort((a, b) => a.timestamp.compareTo(b.timestamp));
      final Set<String> existing =
          _messages.map((m) => m.effectiveId).toSet();
      final List<ChatMessageModel> fresh = older
          .where((m) => !existing.contains(m.effectiveId))
          .toList();
      if (fresh.isEmpty) {
        setState(() => _hasMoreHistory = false);
        return;
      }
      if (fresh.length < 50) _hasMoreHistory = false;
      setState(() => _messages.insertAll(0, fresh));
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!_scrollController.hasClients) return;
        final double delta =
            _scrollController.position.maxScrollExtent - prevMax;
        if (delta > 0) {
          _scrollController
              .jumpTo((prevPixels + delta).clamp(0, _scrollController.position.maxScrollExtent));
        }
      });
    } catch (_) {
    } finally {
      _loadingOlder = false;
    }
  }

  @override
  void initState() {
    super.initState();
    _segment = widget.initialSegment ??
        (widget.initialDmMode ? ChatSegment.messages : ChatSegment.servers);
    _translateTo = LocalStorage.instance.getString('chat_translate_to') ?? _translateTo;
    _translateOut = LocalStorage.instance.getString('chat_translate_out') ?? '';
    _autoTranslate = LocalStorage.instance.getBool('chat_translate_auto') ?? false;
    _scrollController.addListener(_onChatScroll);
    _guildCtrl.addListener(_onGuildStateChanged);
    _dmCtrl.addListener(_onDmStateChanged);
    VoiceCallService.instance.revision.addListener(_onVoiceStateChanged);
    // Kick the load after the first frame: _initChat -> fetchGuilds
    // notifies listeners synchronously and must not setState mid-build.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) unawaited(_initChat());
    });
    final String? deepLinkConversation = widget.initialConversationId;
    if (deepLinkConversation != null && deepLinkConversation.isNotEmpty) {
      unawaited(_dmCtrl.selectConversation(deepLinkConversation));
    }
  }

  @override
  void didUpdateWidget(covariant ChatScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    final ChatSegment next = widget.initialSegment ??
        (widget.initialDmMode ? ChatSegment.messages : ChatSegment.servers);
    if (next != _segment) {
      setState(() => _segment = next);
    }
    final String? deepLinkConversation = widget.initialConversationId;
    if (deepLinkConversation != null &&
        deepLinkConversation.isNotEmpty &&
        deepLinkConversation != oldWidget.initialConversationId) {
      unawaited(_dmCtrl.selectConversation(deepLinkConversation));
    }
  }

  void _selectSegment(ChatSegment next) {
    if (next == _segment) return;
    setState(() {
      _segment = next;
      _compactChannelOpen = false;
    });
    if (next == ChatSegment.messages &&
        (ApiClient.instance.authToken ?? '').isNotEmpty &&
        _dmCtrl.conversations.isEmpty &&
        !_dmCtrl.isLoadingConversations) {
      unawaited(_dmCtrl.initialize(
        autoSelectFirst: MediaQuery.sizeOf(context).width >=
            Responsive.compactBreakpoint,
      ));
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

    // C6: the call now survives navigation. The persistent VoiceDock owns
    // leaving; disposing Chat must not hang up on the user.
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

  bool _isCurrentChannel(String guildId, String channelId) {
    final GuildModel? g = _guildCtrl.currentGuild;
    final ChannelModel? c = _guildCtrl.currentChannel;
    return g?.id == guildId && c?.id == channelId;
  }

  void _startStream(String guildId, String channelId) {
    // A late answer for a channel that was left must not end the open one's stream.
    if (!mounted || !_isCurrentChannel(guildId, channelId)) return;
    _closeStream();
    _fallbackPollTimer?.cancel();

    final String token =
        LocalStorage.instance.getSecureToken('auth_token') ?? '';
    final Uri streamUri = Uri.parse(
      '${ApiClient.instance.baseUrl}${ApiEndpoints.betaStream(guildId, channelId)}',
    );

    final http.Client client = http.Client();
    _streamClient = client;
    final http.Request request = http.Request('GET', streamUri)
      ..headers.addAll({
        'Accept': 'text/event-stream',
        'Cache-Control': 'no-cache',
        if (token.isNotEmpty) 'Authorization': 'Bearer $token',
        if (token.isNotEmpty) 'Cookie': 'jwt_token=$token',
      });

    client
        .send(request)
        .timeout(const Duration(seconds: 20))
        .then((http.StreamedResponse response) {
      if (!mounted ||
          !_isCurrentChannel(guildId, channelId) ||
          !identical(_streamClient, client)) {
        client.close();
        return;
      }
      if (response.statusCode != 200) {
        client.close();
        if (identical(_streamClient, client)) _streamClient = null;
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
                  // Discord parity: only auto-scroll when already at the
                  // latest messages; otherwise badge the jump-to-latest pill.
                  final bool wasAtBottom = _isAtBottom;
                  bool isNew = false;
                  setState(() {
                    final int idx = _messages
                        .indexWhere((m) => m.effectiveId == newMsg.effectiveId);
                    if (idx >= 0) {
                      _messages[idx] = newMsg;
                    } else {
                      isNew = true;
                      _messages.add(newMsg);
                      if (!wasAtBottom) _pendingBelow++;
                    }
                  });
                  if (isNew) _enqueueAutoTranslations(<ChatMessageModel>[newMsg]);
                  if (wasAtBottom) {
                    _scrollToBottom();
                  } else if (isNew) {
                    setState(() => _showJumpPill = true);
                  }
                }
              }
            } catch (_) {}
          }
        },
        onError: (_) {
          if (identical(_streamClient, client)) {
            client.close();
            _streamClient = null;
          }
          if (mounted && _isCurrentChannel(guildId, channelId)) {
            _startPollingFallback(guildId, channelId);
          }
        },
        onDone: () {
          if (identical(_streamClient, client)) {
            client.close();
            _streamClient = null;
          }
          if (mounted && _isCurrentChannel(guildId, channelId)) {
            _startPollingFallback(guildId, channelId);
          }
        },
        cancelOnError: true,
      );
    }).catchError((_) {
      client.close();
      if (identical(_streamClient, client)) _streamClient = null;
      if (mounted && _isCurrentChannel(guildId, channelId)) {
        _startPollingFallback(guildId, channelId);
      }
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
    final bool wasAtBottom = _isAtBottom;
    int added = 0;
    final List<ChatMessageModel> addedMsgs = <ChatMessageModel>[];
    for (final ChatMessageModel m in incoming) {
      if (!_messages.any((ex) => ex.effectiveId == m.effectiveId)) {
        _messages.add(m);
        addedMsgs.add(m);
        added++;
      }
    }
    if (addedMsgs.isNotEmpty) _enqueueAutoTranslations(addedMsgs);
    if (added > 0 && mounted) {
      _messages.sort((a, b) => a.timestamp.compareTo(b.timestamp));
      setState(() {
        if (!wasAtBottom) {
          _pendingBelow += added;
          _showJumpPill = true;
        }
      });
      if (wasAtBottom) _scrollToBottom();
    }
  }

  void _showServerMenu(BuildContext context, GuildModel? guild) {
    if (guild == null) return;
    final bool isOwner = _auth.user?.isOwner == true;
    final bool isAdmin = _auth.user?.isAdmin == true;
    final String? adminRoute =
        isOwner ? '/me/owner' : (isAdmin ? '/me/guild-admin' : null);
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: AppColors.surface,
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
                if (adminRoute != null)
                  ListTile(
                    leading: Icon(Icons.admin_panel_settings,
                        color: AppColors.gold),
                    title: const Text('Server administration'),
                    subtitle: const Text(
                        'Manage joining policy, membership requests, and modules'),
                    onTap: () {
                      Navigator.of(ctx).pop();
                      context.go(adminRoute);
                    },
                  ),
                ListTile(
                  leading: Icon(Icons.notifications_active,
                      color: AppColors.azure),
                  title: const Text('Notification preferences'),
                  subtitle: const Text(
                      'Configure server-specific alerts and overrides'),
                  onTap: () {
                    Navigator.of(ctx).pop();
                    context.go('/notifications');
                  },
                ),
                ListTile(
                  leading: Icon(Icons.explore, color: AppColors.jade),
                  title: const Text('Discover other servers'),
                  subtitle:
                      const Text('See every server you can join'),
                  onTap: () {
                    Navigator.of(ctx).pop();
                    ServerDiscoveryDialog.show(context);
                  },
                ),
                ListTile(
                  leading: Icon(Icons.copy,
                      color: AppColors.textSecondary),
                  title: const Text('Copy server ID'),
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
        _loadFailed = false;
        _shownChannel = '';
        _messages.clear();
      });
      return;
    }

    final String channelKey = '${guild.id}/${channel.id}';
    setState(() {
      // Another channel's messages must not stand under this one's name.
      if (_shownChannel != channelKey) {
        _messages.clear();
        _replyingTo = null;
        _shownChannel = channelKey;
      }
      _loadFailed = false;
      _isLoading = true;
    });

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

      // The person may have moved on to another channel meanwhile.
      if (mounted && _isCurrentChannel(guild.id, channel.id)) {
        setState(() {
          _messages.clear();
          _messages.addAll(msgs);
          _isLoading = false;
          _pendingBelow = 0;
          _showJumpPill = false;
          _hasMoreHistory = msgs.length >= 60;
        });

        _enqueueAutoTranslations(msgs);
        _scrollToBottom();
        _startStream(guild.id, channel.id);
        unawaited(_loadMembers(guild.id));
        _scheduleChannelReadMark(guild.id, channel.id);
      }
    } catch (_) {
      if (mounted && _isCurrentChannel(guild.id, channel.id)) {
        setState(() {
          _isLoading = false;
          _loadFailed = true;
        });
      }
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
      String sendContent = text;
      if (_translateOut.isNotEmpty) {
        try {
          final dynamic tr = await ApiClient.instance.post(
            ApiEndpoints.betaTranslate,
            body: <String, dynamic>{
              'q': text,
              'to': _translateOut,
              'from': 'auto',
            },
          );
          if (tr is Map<String, dynamic> &&
              tr['same'] != true &&
              tr['text'] != null) {
            final String translated = tr['text'].toString().trim();
            if (translated.isNotEmpty) sendContent = translated;
          }
        } catch (_) {
          // Translation unavailable: send as typed.
        }
      }
      final Map<String, dynamic> body = <String, dynamic>{
        'content': sendContent,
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
        if (_isCurrentChannel(guild.id, channel.id) &&
            !_messages.any((m) => m.effectiveId == sentMsg.effectiveId)) {
          setState(() {
            _messages.add(sentMsg);
            _pendingBelow = 0;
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
      bool restored = false;
      if (mounted) {
        // Put the typed text back unless the user already typed anew.
        if (_msgController.text.isEmpty) {
          _msgController.text = text;
          _msgController.selection =
              TextSelection.collapsed(offset: text.length);
          restored = true;
        }
        if (restored && _replyingTo == null) {
          setState(() => _replyingTo = replyTarget);
        }
      }
      if (mounted) _showSendFailure(e, restored: restored);
    } catch (e) {
      _pendingSendClientId = null;
      _pendingSendText = null;
      bool restored = false;
      if (mounted && _msgController.text.isEmpty) {
        _msgController.text = text;
        _msgController.selection =
            TextSelection.collapsed(offset: text.length);
        restored = true;
        if (_replyingTo == null) setState(() => _replyingTo = replyTarget);
      }
      if (mounted) _showSendFailure(e, restored: restored);
    } finally {
      if (mounted) setState(() => _isSending = false);
    }
  }

  void _showSendFailure(Object error, {required bool restored}) {
    debugPrint(error.toString());
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(restored
            ? 'Message not sent. It is back in the composer.'
            : 'Message not sent. Check your connection and try again.'),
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
        title: const Text('Delete message'),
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
          debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Delete failed. Try again.')),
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
        if (_translateTo.isNotEmpty &&
            !_translateLangs.containsKey(_translateTo)) {
          _translateTo = _translateLangs.keys.first;
        }
        if (_translateOut.isNotEmpty &&
            !_translateLangs.containsKey(_translateOut)) {
          _translateOut = '';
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
    final String? selected = await _showMemberSelector(searchController);
    if (selected == null || !mounted) return;
    final String current = _msgController.text;
    final String separator =
        current.isEmpty || current.endsWith(' ') ? '' : ' ';
    _msgController.text = '$current$separator@$selected ';
    _msgController.selection = TextSelection.fromPosition(
      TextPosition(offset: _msgController.text.length),
    );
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
      return OwnedControllers(
        controllers: <TextEditingController>[searchController],
        child: Column(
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
      ),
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
          title: const Text('Edit message'),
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
            content: Text('Edit failed. Try again.'),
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

  bool _isMine(ChatMessageModel msg) {
    final String uid = _auth.user?.userId ?? '';
    final String uname = _auth.user?.username ?? '';
    return (uid.isNotEmpty && msg.authorId == uid) ||
        (uname.isNotEmpty && msg.authorName == uname);
  }

  bool _autoEligible(ChatMessageModel msg) =>
      _autoTranslate &&
      _translateTo.isNotEmpty &&
      !_isMine(msg) &&
      !msg.isPending &&
      msg.content.trim().isNotEmpty &&
      !_translations.containsKey(msg.effectiveId) &&
      !_translatingIds.contains(msg.effectiveId);

  // The translate endpoint is rate-limited (10/min), so auto-translate
  // runs one at a time and only covers the latest eligible messages.
  void _enqueueAutoTranslations(Iterable<ChatMessageModel> source) {
    if (!_autoTranslate || _translateTo.isEmpty) return;
    final List<ChatMessageModel> eligible =
        source.where(_autoEligible).toList();
    if (eligible.isEmpty) return;
    final List<ChatMessageModel> batch = eligible.length > 10
        ? eligible.sublist(eligible.length - 10)
        : eligible;
    for (final ChatMessageModel msg in batch) {
      _autoChain = _autoChain.then((_) async {
        if (!mounted || !_autoEligible(msg)) return;
        await _fetchTranslation(msg);
        await Future<void>.delayed(const Duration(milliseconds: 1100));
      });
    }
  }

  Future<void> _fetchTranslation(ChatMessageModel msg) async {
    if (_translateTo.isEmpty ||
        _translations.containsKey(msg.effectiveId) ||
        _translatingIds.contains(msg.effectiveId)) {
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
        final String translated = res['text'].toString().trim();
        if (res['same'] != true &&
            translated.isNotEmpty &&
            translated != msg.content.trim()) {
          setState(() => _translations[msg.effectiveId] = translated);
        }
      }
    } catch (_) {
    } finally {
      if (mounted) setState(() => _translatingIds.remove(msg.effectiveId));
    }
  }

  Future<void> _translateMessage(ChatMessageModel msg) async {
    if (_translations.containsKey(msg.effectiveId)) {
      setState(() => _translations.remove(msg.effectiveId));
      return;
    }
    await _fetchTranslation(msg);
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
    final VoiceCallService voice = VoiceCallService.instance;
    final String? connectedChannelId = voice.channelId;
    ChannelModel? restored = _activeVoiceChannel;
    if (voice.isConnected &&
        connectedChannelId != null &&
        connectedChannelId.isNotEmpty) {
      final List<ChannelModel> channels =
          _guildCtrl.currentGuild?.channels ?? const <ChannelModel>[];
      for (final ChannelModel channel in channels) {
        if (channel.id == connectedChannelId) {
          restored = channel;
          break;
        }
      }
      if (restored != null) {
        VoiceDockController.instance.setRoomLabel(restored.name);
      }
    }
    setState(() {
      final VoiceSnapshot snap = voice.snapshot;
      _activeVoiceChannel = voice.isConnected ? restored : null;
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
            SnackBar(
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
      VoiceDockController.instance.setRoomLabel(ch.name);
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
        SnackBar(
          content: Text(
              'Could not switch audio output. Reconnect the device and try again.'),
          backgroundColor: AppColors.crimson,
        ),
      );
    }
  }



  Future<void> _showVoiceAudioSettings() =>
      showVoiceAudioSettingsDialog(context);

  Future<void> _summonBotToVoice(String channelId) async {
    setState(() => _isBotActionLoading = true);
    final bool ok = await _guildCtrl.summonBotToVoice(channelId);
    if (mounted) {
      setState(() => _isBotActionLoading = false);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(ok
              ? 'Bot joined the voice channel.'
              : 'Could not join the voice channel. Check the channel permissions for the bot.'),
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
              ? 'Bot left the voice channel.'
              : 'Could not remove the bot from the voice channel.'),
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
        onBack: Responsive.isCompact(context)
            ? () => setState(() => _compactChannelOpen = false)
            : null,
      );
    }
    return ChatTextStage(
      channel: channel,
      guild: guild,
      currentUserId: currentUserId,
      username: _auth.user?.username ?? '',
      isOwner: _auth.user?.isOwner == true,
      isLoading: _isLoading,
      loadFailed: _loadFailed,
      isSending: _isSending,
      messages: _messages,
      translations: _translations,
      translatingIds: _translatingIds,
      highlightedMessageId: _highlightedMessageId,
      replyingTo: _replyingTo,
      translateTo: _translateTo,
      translateOut: _translateOut,
      autoTranslate: _autoTranslate,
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
        if (!mounted) return;
        setState(() {
          _translateTo = value;
          _translations.clear();
        });
        LocalStorage.instance.setString('chat_translate_to', value);
        _enqueueAutoTranslations(_messages);
      },
      onTranslateOutChanged: (String value) {
        if (!mounted) return;
        setState(() => _translateOut = value);
        LocalStorage.instance.setString('chat_translate_out', value);
      },
      onAutoTranslateChanged: (bool value) {
        if (!mounted) return;
        setState(() => _autoTranslate = value);
        LocalStorage.instance.setBool('chat_translate_auto', value);
        if (value) _enqueueAutoTranslations(_messages);
      },
      // Slim header is always drawn by the stage; compact adds a back arrow.
      showHeader: true,
      onBack: Responsive.isCompact(context)
          ? () => setState(() => _compactChannelOpen = false)
          : null,
      showLoadOlder: _messages.isNotEmpty,
      onLoadOlder: () {
        unawaited(_loadOlderMessages());
      },
      showJumpToLatest: _showJumpPill,
      jumpUnreadCount: _pendingBelow,
      onJumpToLatest: _scrollToBottom,
    );
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        _buildSegmentBar(context),
        Expanded(child: _buildSegmentBody(context)),
      ],
    );
  }

  Widget _buildSegmentBar(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
      decoration: BoxDecoration(
        color: AppColors.surface,
        border: Border(
          bottom: BorderSide(color: AppColors.border),
        ),
      ),
      child: Row(
        children: [
          Expanded(
            // AppSegmented scales labels down (FittedBox) so the three
            // tabs fit a 360 px phone even at 1.6x text size.
            child: AppSegmented<ChatSegment>(
              options: ChatSegment.values,
              selected: _segment,
              labelBuilder: (ChatSegment segment) {
                switch (segment) {
                  case ChatSegment.servers:
                    return 'Servers';
                  case ChatSegment.messages:
                    return 'Messages';
                  case ChatSegment.assistant:
                    return 'Assistant';
                }
              },
              onChanged: _selectSegment,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildSegmentBody(BuildContext context) {
    switch (_segment) {
      case ChatSegment.messages:
        return const MessagesScreen();
      case ChatSegment.assistant:
        return const AiChatScreen();
      case ChatSegment.servers:
        return _buildServersBody(context);
    }
  }

  Widget _buildServersBody(BuildContext context) {
    final GuildModel? guild = _guildCtrl.currentGuild;
    final ChannelModel? channel = _guildCtrl.currentChannel;
    final String currentUserId = _auth.user?.userId ?? '';

    if (_guildCtrl.guilds.isEmpty &&
        (_guildCtrl.isLoading || !_guildCtrl.hasLoaded)) {
      return const Center(child: CircularProgressIndicator());
    }

    if (_guildCtrl.guilds.isEmpty && _guildCtrl.loadFailed) {
      return AppErrorState(
        title: 'Could not load your servers',
        message: 'Check your connection and try again.',
        onRetry: _guildCtrl.fetchGuilds,
      );
    }

    if (_guildCtrl.guilds.isEmpty) {
      return Center(
        child: Padding(
          padding: AppSpacing.all24,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.forum_outlined,
                  size: 44, color: AppColors.goldLight),
              const SizedBox(height: 12),
              const Text('No servers yet',
                  style: AppTypography.heading16Bold),
              const SizedBox(height: 6),
              const Text(
                'Join a server to read channels and voice, or open your direct messages.',
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 16),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                alignment: WrapAlignment.center,
                children: [
                  FilledButton.icon(
                    icon: const Icon(Icons.explore, size: 18),
                    label: const Text('Discover servers'),
                    onPressed: () => ServerDiscoveryDialog.show(context),
                  ),
                  TextButton.icon(
                    icon: const Icon(Icons.forum, size: 18),
                    label: const Text('Open messages'),
                    onPressed: () => _selectSegment(ChatSegment.messages),
                  ),
                ],
              ),
            ],
          ),
        ),
      );
    }

    final Widget stage = _buildStage(channel, guild, currentUserId);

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
        isDmMode: false,
        dmUnreadCount: _dmCtrl.totalUnread,
        onSelectDms: () {
          // Mobile: the messages segment always lands on the people list.
          _dmCtrl.clearActiveConversation();
          _selectSegment(ChatSegment.messages);
        },
        stage: stage,
        onGoEvents: () => context.go('/events'),
        onSelectGuild: (GuildModel g) async {
          await _guildCtrl.selectGuild(g);
          await _loadMessages();
        },
        onDiscoverServers: () => ServerDiscoveryDialog.show(context),
        onShowServerMenu: () => _showServerMenu(context, guild),
        onSelectChannel: (ChannelModel c) async {
          _guildCtrl.selectChannel(c);
          await _loadMessages();
        },
        onToggleMic: _toggleMicMute,
        onToggleDeafen: _toggleDeafen,
        onLeaveVoice: _leaveVoiceChannel,
        onRefreshChannel: _loadMessages,
        isDmChatOpen: false,
        channelOpen: _compactChannelOpen,
        onOpenConversation: () =>
            setState(() => _compactChannelOpen = true),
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
          isDmMode: false,
          dmUnreadCount: _dmCtrl.totalUnread,
          hideChannelColumn: false,
          onSelectDms: () => _selectSegment(ChatSegment.messages),
          onGoEvents: () => context.go('/events'),
          onSelectGuild: (GuildModel g) async {
            await _guildCtrl.selectGuild(g);
            await _loadMessages();
          },
          onDiscoverServers: () => ServerDiscoveryDialog.show(context),
          onShowServerMenu: () => _showServerMenu(context, guild),
          onSelectTextChannel: (ChannelModel ch) {
            _guildCtrl.selectChannel(ch);
            _loadMessages();
          },
          onSelectVoiceChannel: (ChannelModel ch) {
            _guildCtrl.selectChannel(ch);
            setState(() {});
          },
          onShowVoiceBotStatus: _showVoiceBotStatus,
          onLeaveVoice: _leaveVoiceChannel,
          onToggleMic: _toggleMicMute,
          onToggleDeafen: _toggleDeafen,
          onGoSettings: () => context.go('/settings'),
        ),
        Container(width: 1, color: AppColors.border),
        Expanded(child: stage),
      ],
    );
  }
}
