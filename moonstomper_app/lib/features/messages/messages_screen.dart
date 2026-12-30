import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:image_picker/image_picker.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../widgets/owned_controllers.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/services/voice_call_service.dart';
import '../chat/chat_voice_widgets.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../core/utils/responsive.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_overlay.dart';
import '../../widgets/skeleton_loader.dart';
import 'message_action.dart';
import 'messages_controller.dart';
import 'messages_details_pane.dart';
import 'messages_models.dart';

const List<String> _kQuickEmoji = <String>[
  '👍',
  '❤️',
  '😂',
  '😮',
  '😢',
  '🔥',
  '🎉',
  '👀',
  '😊',
  '😎',
  '🤝',
  '✨',
];

class MessagesScreen extends StatefulWidget {
  const MessagesScreen({super.key});

  @override
  State<MessagesScreen> createState() => _MessagesScreenState();
}

class _MessagesScreenState extends State<MessagesScreen> {
  final MessagesController _ctrl = MessagesController.instance;
  final TextEditingController _composerController = TextEditingController();
  final TextEditingController _convSearchController = TextEditingController();
  final TextEditingController _msgSearchController = TextEditingController();
  final ScrollController _msgScrollController = ScrollController();

  bool _detailsOpen = false;
  bool _showChatSearch = false;
  bool _showEmojiPicker = false;
  bool _showScrollToBottom = false;
  int _pendingBelow = 0;
  bool _loadingOlder = false;
  String? _seenConvId;
  String _seenFirstId = '';
  String _seenLastId = '';
  int _seenCount = 0;
  bool _isVoiceBusy = false;
  String? _voiceBusyConvId;
  List<DirectMessageItem> _searchResults = <DirectMessageItem>[];
  bool _searchComplete = false;
  String? _highlightedId;
  Timer? _searchTimer;

  @override
  void initState() {
    super.initState();
    _msgScrollController.addListener(_onScroll);
    _ctrl.addListener(_onCtrlChanged);
    VoiceCallService.instance.revision.addListener(_onVoiceChanged);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final bool wide =
          MediaQuery.sizeOf(context).width >= Responsive.compactBreakpoint;
      _ctrl.initialize(autoSelectFirst: wide);
    });
  }

  void _onVoiceChanged() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _searchTimer?.cancel();
    VoiceCallService.instance.revision.removeListener(_onVoiceChanged);
    _ctrl.disconnectWebSocket(resetStatus: false);
    _ctrl.removeListener(_onCtrlChanged);
    _msgScrollController.removeListener(_onScroll);
    _msgScrollController.dispose();
    _composerController.dispose();
    _convSearchController.dispose();
    _msgSearchController.dispose();
    super.dispose();
  }

  void _onScroll() {
    if (!_msgScrollController.hasClients) return;
    final ScrollPosition pos = _msgScrollController.position;
    final bool farFromBottom = pos.maxScrollExtent - pos.pixels > 160;
    if (farFromBottom != _showScrollToBottom ||
        (!farFromBottom && _pendingBelow != 0)) {
      setState(() {
        _showScrollToBottom = farFromBottom;
        if (!farFromBottom) _pendingBelow = 0;
      });
    }
    if (pos.pixels <= 120) {
      unawaited(_maybeLoadOlder(pos));
    }
  }

  // Discord parity for incoming messages: follow to bottom only when the
  // reader is already at the latest messages; otherwise count them on the
  // jump pill instead of yanking the scroll position. Prepends (load-older)
  // and edits are ignored — detected via first/last message id tracking.
  void _onCtrlChanged() {
    if (!mounted) return;
    final String? convId = _ctrl.activeId;
    final List<DirectMessageItem> msgs = _ctrl.messages;
    if (convId != _seenConvId) {
      _seenConvId = convId;
      _seenCount = msgs.length;
      _seenFirstId = msgs.isEmpty ? '' : msgs.first.id;
      _seenLastId = msgs.isEmpty ? '' : msgs.last.id;
      if (_pendingBelow != 0) setState(() => _pendingBelow = 0);
      return;
    }
    if (msgs.isEmpty) {
      _seenCount = 0;
      _seenFirstId = '';
      _seenLastId = '';
      return;
    }
    final String firstId = msgs.first.id;
    final String lastId = msgs.last.id;
    final bool appended = _seenLastId.isNotEmpty &&
        lastId != _seenLastId &&
        firstId == _seenFirstId;
    final int delta = msgs.length - _seenCount;
    _seenCount = msgs.length;
    _seenFirstId = firstId;
    _seenLastId = lastId;
    if (!appended || delta <= 0) return;
    if (!_showScrollToBottom) {
      _scrollToBottom();
    } else {
      setState(() => _pendingBelow += delta);
    }
  }

  Future<void> _maybeLoadOlder(ScrollPosition pos) async {
    if (_loadingOlder || !_ctrl.hasMore) return;
    final String? cid = _ctrl.activeId;
    if (cid == null || _ctrl.messages.isEmpty) return;
    _loadingOlder = true;
    final double prevPixels = pos.pixels;
    final double prevMax = pos.maxScrollExtent;
    final String before = _ctrl.messages.first.id;
    try {
      await _ctrl.loadMessages(cid, before: before);
    } catch (_) {
    } finally {
      _loadingOlder = false;
    }
    if (!mounted || !_msgScrollController.hasClients) return;
    final double delta =
        _msgScrollController.position.maxScrollExtent - prevMax;
    if (delta > 0) {
      _msgScrollController.jumpTo((prevPixels + delta)
          .clamp(0, _msgScrollController.position.maxScrollExtent));
    }
  }

  void _scrollToBottom({bool animated = true}) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_msgScrollController.hasClients) return;
      final double target = _msgScrollController.position.maxScrollExtent;
      if (animated) {
        _msgScrollController.animateTo(
          target,
          duration: const Duration(milliseconds: 220),
          curve: Curves.easeOut,
        );
      } else {
        _msgScrollController.jumpTo(target);
      }
    });
  }

  Future<void> _pickAndUploadImage() async {
    try {
      final ImagePicker picker = ImagePicker();
      final XFile? picked = await picker.pickMedia();
      if (picked == null) return;
      final Uint8List bytes = await picked.readAsBytes();
      final bool ok = await _ctrl.uploadAttachment(
        bytes: bytes,
        filename: picked.name,
      );
      if (!ok && mounted && _ctrl.error != null) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(_ctrl.error!)),
        );
      }
    } catch (e) {
          debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Could not attach file. Try again.')),
        );
      }
    }
  }

  Future<void> _sendMessage() async {
    final String text = _composerController.text;
    if (text.trim().isEmpty && _ctrl.pendingAttachments.isEmpty) return;
    final String? chatId = _ctrl.activeId;
    _composerController.clear();
    final bool ok = await _ctrl.sendOrEditMessage(text);
    if (ok) {
      if (_pendingBelow != 0) setState(() => _pendingBelow = 0);
      _scrollToBottom();
    } else if (mounted) {
      // Restore the typed text (attachments are restored by the
      // controller) unless the user already typed something new.
      if (_ctrl.activeId == chatId &&
          _composerController.text.isEmpty &&
          text.isNotEmpty) {
        _ctrl.discardFailed(text);
        _composerController.text = text;
        _composerController.selection =
            TextSelection.collapsed(offset: text.length);
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(_ctrl.error ?? 'Message not sent. Try again.'),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color canvas = isDark ? AppColors.darkCanvas : AppColors.lightCanvas;
    final Color surface =
        isDark ? AppColors.darkSurface : AppColors.lightSurface;
    final Color border = isDark ? AppColors.darkBorder : AppColors.lightBorder;

    // Android system back inside an open DM must return to the
    // conversation list, not pop the whole screen/app. The on-screen
    // arrow already calls clearActiveConversation; PopScope gives the
    // system gesture/button the same behavior.
    // It listens to the controller, so it knows when a chat was opened.
    return ListenableBuilder(
      listenable: _ctrl,
      builder: (BuildContext context, Widget? page) => PopScope(
        canPop: _ctrl.activeId == null,
        onPopInvokedWithResult: (bool didPop, Object? result) {
          if (!didPop) _ctrl.clearActiveConversation();
        },
        child: page!,
      ),
      child: AnimatedBuilder(
        animation: _ctrl,
        builder: (BuildContext context, _) {
        if (_ctrl.requiresAppAccount) {
          return Scaffold(
            backgroundColor: canvas,
            body: Center(
              child: Padding(
                padding: AppSpacing.all24,
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 420),
                  child: Container(
                    padding: AppSpacing.all24,
                    decoration: BoxDecoration(
                      color: surface,
                      borderRadius: BorderRadius.circular(18),
                      border: Border.all(color: border),
                    ),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.forum_outlined,
                          size: 44,
                          color: AppColors.goldLight,
                        ),
                        const SizedBox(height: 12),
                        const Text(
                          'Direct messages & groups',
                          style: AppTypography.heading16Bold,
                          textAlign: TextAlign.center,
                        ),
                        const SizedBox(height: 8),
                        const Text(
                          'Sign in with Discord or your MoonStomper account to send Direct Messages and join permanent Group Chats.',
                          textAlign: TextAlign.center,
                          style: TextStyle(fontSize: 14, height: 1.4),
                        ),
                        const SizedBox(height: 16),
                        AppButton(
                          label: 'Refresh session',
                          icon: Icons.refresh,
                          onPressed: _ctrl.initialize,
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          );
        }

        return LayoutBuilder(
          builder: (BuildContext context, BoxConstraints constraints) {
            final double width = constraints.maxWidth;
            // Same breakpoints as every other page (Responsive), so DMs do
            // not flip layout at a width nothing else recognises.
            final bool wideDesktop = width >= Responsive.expandedBreakpoint;
            final bool showSplit = width >= Responsive.compactBreakpoint;

            if (!showSplit) {
              return Scaffold(
                backgroundColor: canvas,
                body: _ctrl.activeId == null
                    ? _buildSidebar(isDark, surface, border)
                    : _buildChatPane(
                        isDark: isDark,
                        canvas: canvas,
                        surface: surface,
                        border: border,
                        showBackButton: true,
                        inlineDetails: false,
                      ),
              );
            }

            return Scaffold(
              backgroundColor: canvas,
              body: Row(
                children: [
                  SizedBox(
                    width: wideDesktop ? 300 : 265,
                    child: _buildSidebar(isDark, surface, border),
                  ),
                  Expanded(
                    child: _buildChatPane(
                      isDark: isDark,
                      canvas: canvas,
                      surface: surface,
                      border: border,
                      showBackButton: false,
                      inlineDetails: wideDesktop,
                    ),
                  ),
                  if (wideDesktop &&
                      _detailsOpen &&
                      _ctrl.activeConversation != null)
                    SizedBox(
                      width: 315,
                      child: MessagesDetailsPane(
                        controller: _ctrl,
                        onClose: () => setState(() => _detailsOpen = false),
                        onJumpToMessage: _jumpToMessage,
                        onAddMember: () => _openAddMemberDialog(),
                        onOpenLightbox: _openLightbox,
                      ),
                    ),
                ],
              ),
            );
          },
        );
        },
      ),
    );
  }

  Widget _buildSidebar(bool isDark, Color surface, Color border) {
    final Color card = isDark ? AppColors.darkCard : AppColors.lightCard;
    final Color muted =
        isDark ? AppColors.textMutedDark : AppColors.textMutedLight;
    final List<ConversationItem> items = _ctrl.filteredConversations;

    return Container(
      decoration: BoxDecoration(
        color: surface,
        border: Border(right: BorderSide(color: border)),
      ),
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 12, 6, 8),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Direct messages',
                        style: AppTypography.heading16Bold,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ),
                ),
                IconButton(
                  onPressed: _openNewDmDialog,
                  icon: const Icon(Icons.person_add_alt_1_outlined, size: 19),
                  padding: const EdgeInsets.all(6),
                  constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                  tooltip: 'New message',
                ),
                IconButton(
                  onPressed: _openNewGroupDialog,
                  icon: const Icon(Icons.group_add_outlined, size: 19),
                  padding: const EdgeInsets.all(6),
                  constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                  tooltip: 'New group',
                ),
                IconButton(
                  onPressed: _openJoinInviteDialog,
                  icon: const Icon(Icons.link, size: 19),
                  padding: const EdgeInsets.all(6),
                  constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                  tooltip: 'Group invite links',
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: TextField(
              controller: _convSearchController,
              onChanged: _ctrl.setSearchQuery,
              decoration: InputDecoration(
                hintText: 'Search conversations',
                prefixIcon: const Icon(Icons.search, size: 18),
                isDense: true,
                contentPadding: const EdgeInsets.symmetric(vertical: 10),
                filled: true,
                fillColor: card,
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                  borderSide: BorderSide(color: border),
                ),
              ),
            ),
          ),
          const SizedBox(height: 8),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Row(
              children: <List<String>>[
                <String>['all', 'All'],
                <String>['dm', 'Direct'],
                <String>['group', 'Groups'],
              ].map((List<String> pair) {
                final bool active = _ctrl.filter == pair[0];
                return Expanded(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 2),
                    child: ChoiceChip(
                      label: FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(pair[1]),
                      ),
                      labelPadding: const EdgeInsets.symmetric(horizontal: 4),
                      selected: active,
                      onSelected: (_) => _ctrl.setFilter(pair[0]),
                      labelStyle: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: active ? AppColors.goldLight : muted,
                      ),
                    ),
                  ),
                );
              }).toList(),
            ),
          ),
          const SizedBox(height: 6),
          Expanded(
            child: _ctrl.isLoadingConversations && items.isEmpty
                ? ListView.builder(
                    padding: AppSpacing.all12,
                    itemCount: 5,
                    itemBuilder: (BuildContext _, int __) => const Padding(
                      padding: EdgeInsets.only(bottom: 10),
                      child: Row(
                        children: [
                          SkeletonLoader(
                              width: 40, height: 40, borderRadius: 20),
                          SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                SkeletonLoader(width: 110, height: 12),
                                SizedBox(height: 6),
                                SkeletonLoader(
                                    width: double.infinity, height: 10),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  )
                : items.isEmpty
                    ? Center(
                        child: Padding(
                          padding: AppSpacing.all20,
                          child: Text(
                            _ctrl.searchQuery.trim().isNotEmpty
                                ? 'No results found.'
                                : 'No conversations yet.\nUse the buttons above to message a person or start a group.',
                            textAlign: TextAlign.center,
                            style: TextStyle(fontSize: 14, color: muted),
                          ),
                        ),
                      )
                    : ListView.builder(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 8, vertical: 4),
                        itemCount: items.length,
                        itemBuilder: (_, int i) {
                          final ConversationItem conv = items[i];
                          final bool selected = conv.id == _ctrl.activeId;
                          final String status = conv.otherUser != null
                              ? _ctrl.presenceOf(conv.otherUser!.id)
                              : 'offline';
                          final String preview =
                              conv.lastMessage?.deleted == true
                                  ? 'Message deleted'
                                  : (conv.lastMessage?.content.isNotEmpty ==
                                          true
                                      ? conv.lastMessage!.content
                                      : 'No messages yet');

                          return Container(
                            margin: const EdgeInsets.only(bottom: 4),
                            decoration: BoxDecoration(
                              color: selected
                                  ? AppColors.cardHover
                                  : Colors.transparent,
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(
                                color: selected
                                    ? AppColors.border
                                    : Colors.transparent,
                              ),
                            ),
                            child: ListTile(
                              dense: true,
                              shape: RoundedRectangleBorder(
                                borderRadius: BorderRadius.circular(12),
                              ),
                              leading: Stack(
                                children: [
                                  _SidebarAvatar(
                                    name: conv.displayTitle,
                                    avatarUrl: conv.isGroup
                                        ? conv.avatar
                                        : conv.otherUser?.avatar,
                                  ),
                                  if (!conv.isGroup && conv.otherUser != null)
                                    Positioned(
                                      right: 0,
                                      bottom: 0,
                                      child: Container(
                                        width: 11,
                                        height: 11,
                                        decoration: BoxDecoration(
                                          shape: BoxShape.circle,
                                          color: status == 'online'
                                              ? AppColors.jade
                                              : status == 'idle'
                                                  ? AppColors.gold
                                                  : muted,
                                          border: Border.all(
                                            color: surface,
                                            width: 1.8,
                                          ),
                                        ),
                                      ),
                                    ),
                                ],
                              ),
                              title: Text(
                                conv.displayTitle,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  fontWeight: FontWeight.w600,
                                  fontSize: 14,
                                ),
                              ),
                              subtitle: Text(
                                preview,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(fontSize: 12, color: muted),
                              ),
                              trailing: conv.unreadCount > 0
                                  ? Container(
                                      padding: const EdgeInsets.symmetric(
                                          horizontal: 7, vertical: 2),
                                      decoration: BoxDecoration(
                                        color: AppColors.violet,
                                        borderRadius:
                                            BorderRadius.circular(999),
                                      ),
                                      child: Text(
                                        conv.unreadCount > 99
                                            ? '99+'
                                            : '${conv.unreadCount}',
                                        style: const TextStyle(
                                          color: Colors.white,
                                          fontSize: 12,
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                    )
                                  : null,
                              onTap: () {
                                _ctrl.selectConversation(conv.id).then((_) {
                                  _scrollToBottom(animated: false);
                                });
                              },
                            ),
                          );
                        },
                      ),
          ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: BoxDecoration(
              border: Border(top: BorderSide(color: border)),
            ),
            child: Row(
              children: [
                Container(
                  width: 8,
                  height: 8,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: _ctrl.wsStatus == 'Live'
                        ? AppColors.jade
                        : AppColors.gold,
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    _ctrl.wsStatus,
                    style: TextStyle(fontSize: 12, color: muted),
                  ),
                ),
                IconButton(
                  onPressed: _ctrl.loadConversations,
                  icon: const Icon(Icons.refresh, size: 17),
                  tooltip: 'Refresh',
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildChatPane({
    required bool isDark,
    required Color canvas,
    required Color surface,
    required Color border,
    required bool showBackButton,
    required bool inlineDetails,
  }) {
    final ConversationItem? conv = _ctrl.activeConversation;
    final Color muted =
        isDark ? AppColors.textMutedDark : AppColors.textMutedLight;

    if (conv == null) {
      return Center(
        child: Padding(
          padding: AppSpacing.all24,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                Icons.forum_outlined,
                size: 52,
                color: AppColors.goldLight,
              ),
              const SizedBox(height: 12),
              const Text(
                'Your conversations live here',
                style: AppTypography.heading18Bold,
              ),
              const SizedBox(height: 6),
              Text(
                'Select a chat on the left or start a new DM or group.',
                style: TextStyle(fontSize: 14, color: muted),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 16),
              AppButton(
                label: 'Start a conversation',
                icon: Icons.chat_bubble_outline,
                onPressed: _openNewDmDialog,
              ),
            ],
          ),
        ),
      );
    }

    final String presenceText = conv.isGroup
        ? '${_ctrl.members.length} members'
        : (() {
            final String s = _ctrl.presenceOf(conv.otherUser?.id);
            return s == 'online'
                ? 'Online'
                : s == 'idle'
                    ? 'Idle'
                    : 'Offline';
          })();

    return Column(
      children: [
        Container(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          decoration: BoxDecoration(
            color: surface,
            border: Border(bottom: BorderSide(color: border)),
          ),
          child: Row(
            children: [
              if (showBackButton)
                IconButton(
                  onPressed: _ctrl.clearActiveConversation,
                  icon: const Icon(Icons.arrow_back),
                  tooltip: 'Back',
                ),
              _SidebarAvatar(
                name: conv.displayTitle,
                avatarUrl:
                    conv.isGroup ? conv.avatar : conv.otherUser?.avatar,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      conv.displayTitle,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: AppTypography.heading15Bold,
                    ),
                    Text(
                      presenceText,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 12,
                        color: presenceText == 'Online'
                            ? AppColors.jade
                            : muted,
                      ),
                    ),
                  ],
                ),
              ),
              IconButton(
                onPressed: _isVoiceBusy ? null : () => _togglePrivateVoice(conv),
                icon: _isVoiceBusy && _voiceBusyConvId == conv.id
                    ? SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(
                          strokeWidth: 2.2,
                          valueColor:
                              AlwaysStoppedAnimation<Color>(AppColors.jade),
                        ),
                      )
                    : Icon(
                        VoiceCallService.instance.isConnected &&
                                VoiceCallService.instance.guildId == 'dm:${conv.id}'
                            ? Icons.call_end
                            : Icons.call_outlined,
                        size: 22,
                        color: VoiceCallService.instance.isConnected &&
                                VoiceCallService.instance.guildId == 'dm:${conv.id}'
                            ? AppColors.crimson
                            : AppColors.jade,
                      ),
                padding: const EdgeInsets.all(6),
                constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
                tooltip: VoiceCallService.instance.isConnected &&
                        VoiceCallService.instance.guildId == 'dm:${conv.id}'
                    ? 'Leave private voice call'
                    : 'Start private voice call',
              ),
              IconButton(
                onPressed: () =>
                    setState(() => _showChatSearch = !_showChatSearch),
                icon: const Icon(Icons.search, size: 20),
                padding: const EdgeInsets.all(6),
                constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                tooltip: 'Search messages',
              ),
              IconButton(
                onPressed: () => _openDetails(inlineDetails),
                icon: const Icon(Icons.info_outline, size: 20),
                padding: const EdgeInsets.all(6),
                constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                tooltip: 'Conversation details',
              ),
            ],
          ),
        ),
        if (VoiceCallService.instance.isConnected)
          _buildPrivateVoiceBar(surface, border, conv)
        else if (_isVoiceBusy && _voiceBusyConvId == conv.id)
          _buildConnectingVoiceBar(surface, border),
        if (_showChatSearch)
          Container(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
            decoration: BoxDecoration(
              color: surface,
              border: Border(bottom: BorderSide(color: border)),
            ),
            child: Column(
              children: [
                TextField(
                  controller: _msgSearchController,
                  decoration: InputDecoration(
                    hintText: 'Search messages in this chat...',
                    prefixIcon: const Icon(Icons.search, size: 18),
                    suffixIcon: IconButton(
                      onPressed: () => setState(() {
                        _showChatSearch = false;
                        _msgSearchController.clear();
                        _searchResults = <DirectMessageItem>[];
                        _searchComplete = false;
                      }),
                      icon: const Icon(Icons.close, size: 18),
                      tooltip: 'Close search',
                    ),
                    isDense: true,
                  ),
                  onChanged: (String val) {
                    _searchTimer?.cancel();
                    if (val.trim().isEmpty) {
                      setState(() {
                        _searchResults = <DirectMessageItem>[];
                        _searchComplete = false;
                      });
                      return;
                    }
                    setState(() => _searchComplete = false);
                    _searchTimer =
                        Timer(const Duration(milliseconds: 280), () async {
                      final List<DirectMessageItem> hits =
                          await _ctrl.searchInChat(val);
                      if (mounted) {
                        setState(() {
                          _searchResults = hits;
                          _searchComplete = true;
                        });
                      }
                    });
                  },
                ),
                if (_searchComplete && _searchResults.isEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    child: Text(
                      'No results found.',
                      style: TextStyle(fontSize: 14, color: muted),
                    ),
                  ),
                if (_searchResults.isNotEmpty)
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxHeight: 160),
                    child: ListView.builder(
                      shrinkWrap: true,
                      itemCount: _searchResults.length,
                      itemBuilder: (_, int i) {
                        final DirectMessageItem hit = _searchResults[i];
                        return ListTile(
                          dense: true,
                          title: Text(hit.sender?.displayName ?? 'Member'),
                          subtitle: Text(
                            hit.content,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                          onTap: () => _jumpToMessage(hit.id),
                        );
                      },
                    ),
                  ),
              ],
            ),
          ),
        Expanded(
          child: Stack(
            children: [
              _buildMessageList(isDark, surface, border, muted),
              if (_showScrollToBottom)
                Positioned(
                  right: 16,
                  bottom: 16,
                  child: Material(
                    color: AppColors.violet,
                    elevation: 4,
                    borderRadius: BorderRadius.circular(999),
                    child: InkWell(
                      borderRadius: BorderRadius.circular(999),
                      onTap: () {
                        if (_pendingBelow != 0) {
                          setState(() => _pendingBelow = 0);
                        }
                        _scrollToBottom();
                      },
                      child: Padding(
                        padding: AppSpacing.h12v8,
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Icon(Icons.arrow_downward,
                                size: 16, color: Colors.white),
                            const SizedBox(width: 6),
                            Text(
                              _pendingBelow > 0
                                  ? '$_pendingBelow new'
                                  : 'Latest',
                              style: const TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w700,
                                color: Colors.white,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ),
        if (_ctrl.typingNames.isNotEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
            child: Align(
              alignment: Alignment.centerLeft,
              child: Text(
                '${_ctrl.typingNames.join(', ')} ${_ctrl.typingNames.length == 1 ? 'is' : 'are'} typing...',
                style: TextStyle(
                  fontSize: 12,
                  fontStyle: FontStyle.italic,
                  color: muted,
                ),
              ),
            ),
          ),
        _buildComposer(isDark, surface, border, muted),
      ],
    );
  }

  Widget _buildMessageList(
      bool isDark, Color surface, Color border, Color muted) {
    if (_ctrl.isLoadingMessages && _ctrl.messages.isEmpty) {
      return ListView.builder(
        padding: AppSpacing.all16,
        itemCount: 4,
        itemBuilder: (_, int i) => Align(
          alignment: i.isOdd ? Alignment.centerRight : Alignment.centerLeft,
          child: const Padding(
            padding: EdgeInsets.only(bottom: 12),
            child: SkeletonLoader(width: 220, height: 42, borderRadius: 14),
          ),
        ),
      );
    }

    if (_ctrl.messages.isEmpty) {
      return Center(
        child: Text(
          'No messages yet. Say hello!',
          style: TextStyle(fontSize: 14, color: muted),
        ),
      );
    }

    return ListView.builder(
      controller: _msgScrollController,
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      itemCount: _ctrl.messages.length + (_ctrl.hasMore ? 1 : 0),
      itemBuilder: (BuildContext context, int index) {
        if (_ctrl.hasMore && index == 0) {
          return Center(
            child: TextButton(
              onPressed: () {
                final String oldestId = _ctrl.messages.first.id;
                _ctrl.loadMessages(_ctrl.activeId!, before: oldestId);
              },
              child: const Text('Load older messages'),
            ),
          );
        }
        final int msgIndex = _ctrl.hasMore ? index - 1 : index;
        final DirectMessageItem msg = _ctrl.messages[msgIndex];
        final bool showDay = msgIndex == 0 ||
            !_sameDay(
              _ctrl.messages[msgIndex - 1].createdAt,
              msg.createdAt,
            );

        return Column(
          children: [
            if (showDay)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 10),
                child: Text(
                  _formatDay(msg.createdAt),
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: muted,
                  ),
                ),
              ),
            _buildMessageBubble(msg, isDark, surface, border, muted),
          ],
        );
      },
    );
  }

  Widget _buildMessageBubble(
    DirectMessageItem msg,
    bool isDark,
    Color surface,
    Color border,
    Color muted,
  ) {
    final bool mine = msg.mine;
    final Color bubbleBg = msg.failed
        ? AppColors.crimsonGlow
        : mine
            ? AppColors.violetGlow
            : (isDark ? AppColors.darkCard : AppColors.lightCard);
    final Color bubbleBorder = _highlightedId == msg.id
        ? AppColors.goldLight
        : mine
            ? AppColors.violet.withValues(alpha: 0.45)
            : border;

    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 520),
        child: Container(
          margin: const EdgeInsets.only(bottom: 10),
          child: InkWell(
            onLongPress: () => _showMessageActions(msg),
            borderRadius: BorderRadius.circular(14),
            child: Opacity(
              opacity: msg.pending ? 0.72 : 1.0,
              child: Container(
                padding:
                    const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                decoration: BoxDecoration(
                  color: bubbleBg,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: bubbleBorder),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (!mine) ...[
                          Flexible(
                            child: Text(
                              msg.sender?.displayName ?? 'Member',
                              style: TextStyle(
                                fontWeight: FontWeight.w700,
                                fontSize: 12,
                                color: AppColors.goldLight,
                              ),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          const SizedBox(width: 8),
                        ],
                        Text(
                          _formatTime(msg.createdAt),
                          style: TextStyle(fontSize: 12, color: muted),
                        ),
                        if (msg.editedAt != null) ...[
                          const SizedBox(width: 6),
                          Text(
                            '(edited)',
                            style: TextStyle(fontSize: 12, color: muted),
                          ),
                        ],
                        if (msg.pinned) ...[
                          const SizedBox(width: 6),
                          Icon(Icons.push_pin,
                              size: 12, color: AppColors.goldLight),
                        ],
                        const SizedBox(width: 4),
                        InkWell(
                          onTap: () => _showMessageActions(msg),
                          child: Icon(Icons.more_horiz, size: 15, color: muted),
                        ),
                      ],
                    ),
                    if (msg.forwardedFrom != null &&
                        msg.forwardedFrom!.isNotEmpty) ...[
                      const SizedBox(height: 3),
                      Text(
                        'Forwarded from ${msg.forwardedFrom}',
                        style: TextStyle(
                          fontSize: 12,
                          fontStyle: FontStyle.italic,
                          color: muted,
                        ),
                      ),
                    ],
                    if (msg.replyTo != null) ...[
                      const SizedBox(height: 5),
                      Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 8, vertical: 5),
                        decoration: BoxDecoration(
                          color: surface.withValues(alpha: 0.6),
                          borderRadius: BorderRadius.circular(8),
                          border: Border(
                            left: BorderSide(
                                color: AppColors.goldLight, width: 2.5),
                          ),
                        ),
                        child: Text(
                          '${msg.replyTo!.sender?.displayName ?? 'Message'}: ${msg.replyTo!.deleted ? 'Deleted' : msg.replyTo!.content}',
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontSize: 12, color: muted),
                        ),
                      ),
                    ],
                    if (msg.deletedAt != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: Text(
                          'This message was deleted.',
                          style: TextStyle(
                            fontStyle: FontStyle.italic,
                            color: muted,
                            fontSize: 14,
                          ),
                        ),
                      )
                    else if (msg.content.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: SelectableText(
                          msg.content,
                          style: const TextStyle(fontSize: 14, height: 1.4),
                        ),
                      ),
                    if (msg.attachments.isNotEmpty) ...[
                      const SizedBox(height: 6),
                      ...msg.attachments.map((MessageAttachmentItem att) {
                        final String url =
                            '${ApiClient.instance.baseUrl}${att.url}';
                        if (att.isImage) {
                          return Padding(
                            padding: const EdgeInsets.only(bottom: 4),
                            child: InkWell(
                              onTap: () => _openLightbox(att),
                              child: ClipRRect(
                                borderRadius: BorderRadius.circular(10),
                                child: ConstrainedBox(
                                  constraints: const BoxConstraints(
                                    maxWidth: 260,
                                    maxHeight: 210,
                                  ),
                                  child: Image.network(
                                    url,
                                    headers: ApiClient.instance.authHeaders,
                                    fit: BoxFit.cover,
                                    errorBuilder: (BuildContext _, Object __,
                                            StackTrace? ___) =>
                                        Container(
                                      padding: AppSpacing.all12,
                                      color: surface,
                                      child: Text(att.filename),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          );
                        }
                        return InkWell(
                          onTap: () async {
                            final Uri? uri = Uri.tryParse(url);
                            if (uri != null) {
                              await launchUrl(uri,
                                  mode: LaunchMode.externalApplication);
                            }
                          },
                          child: Container(
                            margin: const EdgeInsets.only(bottom: 4),
                            padding: const EdgeInsets.symmetric(
                                horizontal: 10, vertical: 7),
                            decoration: BoxDecoration(
                              color: surface,
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(color: border),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Icon(
                                  att.isAudio
                                      ? Icons.audiotrack
                                      : att.isVideo
                                          ? Icons.videocam
                                          : Icons.attach_file,
                                  size: 16,
                                ),
                                const SizedBox(width: 6),
                                Flexible(
                                  child: Text(
                                    att.filename,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(fontSize: 14),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        );
                      }),
                    ],
                    if (msg.reactions.isNotEmpty) ...[
                      const SizedBox(height: 6),
                      Wrap(
                        spacing: 5,
                        runSpacing: 4,
                        children: msg.reactions.map((MessageReactionItem r) {
                          return InkWell(
                            onTap: () => _run(
                                () => _ctrl.toggleReaction(msg.id, r.emoji)),
                            borderRadius: BorderRadius.circular(999),
                            child: Container(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 7, vertical: 2),
                              decoration: BoxDecoration(
                                color: r.mine ? AppColors.violetGlow : surface,
                                borderRadius: BorderRadius.circular(999),
                                border: Border.all(
                                  color: r.mine ? AppColors.violet : border,
                                ),
                              ),
                              child: Text(
                                '${r.emoji} ${r.count}',
                                style: const TextStyle(fontSize: 12),
                              ),
                            ),
                          );
                        }).toList(),
                      ),
                    ],
                    if (mine) ...[
                      const SizedBox(height: 4),
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          if (!msg.failed && !msg.pending) ...[
                            Icon(
                              msg.seenBy.isNotEmpty ||
                                      msg.deliveredTo.isNotEmpty
                                  ? Icons.done_all
                                  : Icons.done,
                              size: 16,
                              color: msg.seenBy.isNotEmpty
                                  ? AppColors.jade
                                  : muted,
                            ),
                            const SizedBox(width: 4),
                          ],
                          Text(
                            msg.failed
                                ? 'Failed to send'
                                : msg.pending
                                    ? 'Sending...'
                                    : msg.seenBy.isNotEmpty
                                        ? 'Seen'
                                        : msg.deliveredTo.isNotEmpty
                                            ? 'Delivered'
                                            : 'Sent',
                            style: TextStyle(
                              fontSize: 12,
                              color: msg.seenBy.isNotEmpty
                                  ? AppColors.jade
                                  : msg.failed
                                      ? AppColors.crimson
                                      : muted,
                            ),
                          ),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildComposer(
      bool isDark, Color surface, Color border, Color muted) {
    final Color card = isDark ? AppColors.darkCard : AppColors.lightCard;
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
      decoration: BoxDecoration(
        color: surface,
        border: Border(top: BorderSide(color: border)),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (_ctrl.replyTo != null || _ctrl.editing != null)
            Container(
              margin: const EdgeInsets.only(bottom: 8),
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              decoration: BoxDecoration(
                color: card,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: border),
              ),
              child: Row(
                children: [
                  Icon(
                    _ctrl.editing != null ? Icons.edit : Icons.reply,
                    size: 16,
                    color: AppColors.goldLight,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      _ctrl.editing != null
                          ? 'Editing: ${_ctrl.editing!.content}'
                          : 'Replying to ${_ctrl.replyTo!.sender?.displayName ?? 'message'}: ${_ctrl.replyTo!.content}',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 12),
                    ),
                  ),
                  IconButton(
                    onPressed: () {
                      if (_ctrl.editing != null) _composerController.clear();
                      _ctrl.clearComposerContext();
                    },
                    icon: const Icon(Icons.close, size: 16),
                    visualDensity: VisualDensity.compact,
                    tooltip: 'Cancel reply/edit',
                  ),
                ],
              ),
            ),
          if (_ctrl.pendingAttachments.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Wrap(
                spacing: 6,
                runSpacing: 6,
                children: List<Widget>.generate(_ctrl.pendingAttachments.length,
                    (int i) {
                  final MessageAttachmentItem att = _ctrl.pendingAttachments[i];
                  return Chip(
                    label: Text(att.filename,
                        style: const TextStyle(fontSize: 12)),
                    onDeleted: () => _ctrl.removePendingAttachment(i),
                  );
                }),
              ),
            ),
          if (_ctrl.isUploading)
            const Padding(
              padding: EdgeInsets.only(bottom: 6),
              child: LinearProgressIndicator(),
            ),
          if (_showEmojiPicker)
            Container(
              margin: const EdgeInsets.only(bottom: 8),
              padding: AppSpacing.all8,
              decoration: BoxDecoration(
                color: card,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: border),
              ),
              child: Wrap(
                spacing: 6,
                runSpacing: 6,
                children: _kQuickEmoji.map((String emoji) {
                  return InkWell(
                    onTap: () {
                      _composerController.text += emoji;
                      setState(() => _showEmojiPicker = false);
                    },
                    child: Padding(
                      padding: const EdgeInsets.all(6),
                      child: Text(emoji, style: const TextStyle(fontSize: 20)),
                    ),
                  );
                }).toList(),
              ),
            ),
          Row(
            children: [
              IconButton(
                onPressed: _ctrl.isUploading ? null : _pickAndUploadImage,
                icon: const Icon(Icons.attach_file, size: 20),
                tooltip: 'Attach image/media (max 25 MB)',
              ),
              Expanded(
                child: Focus(
                  // Multiline TextField: Enter inserts a newline and
                  // onSubmitted never fires on desktop keyboards. Send on
                  // plain Enter; Shift+Enter keeps the newline.
                  onKeyEvent: (FocusNode node, KeyEvent event) {
                    if (event is KeyDownEvent &&
                        event.logicalKey == LogicalKeyboardKey.enter &&
                        !HardwareKeyboard.instance.isShiftPressed) {
                      _sendMessage();
                      return KeyEventResult.handled;
                    }
                    return KeyEventResult.ignored;
                  },
                  child: TextField(
                    controller: _composerController,
                    minLines: 1,
                    maxLines: 4,
                    textInputAction: TextInputAction.send,
                    onChanged: (_) => _ctrl.noteTyping(),
                    onSubmitted: (_) => _sendMessage(),
                  decoration: InputDecoration(
                    hintText: 'Write a message...',
                    hintMaxLines: 1,
                    isDense: true,
                    filled: true,
                    fillColor: card,
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(14),
                      borderSide: BorderSide(color: border),
                    ),
                  ),
                  ),
                ),
              ),
              IconButton(
                onPressed: () =>
                    setState(() => _showEmojiPicker = !_showEmojiPicker),
                icon: const Icon(Icons.emoji_emotions_outlined, size: 20),
                tooltip: 'Emoji',
              ),
              IconButton(
                onPressed: _ctrl.isSending ? null : _sendMessage,
                icon: Icon(Icons.send, color: AppColors.goldLight),
                tooltip: 'Send',
              ),
            ],
          ),
        ],
      ),
    );
  }

  void _openDetails(bool inlineDetails) {
    _ctrl.loadDetailsExtras();
    if (inlineDetails) {
      setState(() => _detailsOpen = !_detailsOpen);
      return;
    }
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (BuildContext sheetCtx) => SizedBox(
        height: MediaQuery.of(sheetCtx).size.height * 0.85,
        child: AnimatedBuilder(
          animation: _ctrl,
          builder: (BuildContext _, Widget? __) => MessagesDetailsPane(
            controller: _ctrl,
            onClose: () => Navigator.pop(sheetCtx),
            onJumpToMessage: (String id) {
              Navigator.pop(sheetCtx);
              _jumpToMessage(id);
            },
            onAddMember: () => _openAddMemberDialog(),
            onOpenLightbox: _openLightbox,
          ),
        ),
      ),
    );
  }

  void _jumpToMessage(String id) {
    setState(() => _highlightedId = id);
    Timer(const Duration(seconds: 2), () {
      if (mounted && _highlightedId == id) {
        setState(() => _highlightedId = null);
      }
    });
  }

  void _openLightbox(MessageAttachmentItem item) {
    final String url = '${ApiClient.instance.baseUrl}${item.url}';
    showDialog<void>(
      context: context,
      builder: (BuildContext ctx) => Dialog(
        backgroundColor: AppColors.canvas,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Align(
              alignment: Alignment.topRight,
              child: IconButton(
                onPressed: () => Navigator.pop(ctx),
                icon: Icon(Icons.close, color: AppColors.text),
                tooltip: 'Close',
              ),
            ),
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 500),
              child: Image.network(
                url,
                headers: ApiClient.instance.authHeaders,
                fit: BoxFit.contain,
              ),
            ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
  }

  void _showMessageActions(DirectMessageItem msg) {
    showModalBottomSheet<void>(
      context: context,
      builder: (BuildContext ctx) => SafeArea(
        child: Wrap(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 6),
              child: Wrap(
                spacing: 8,
                children: _kQuickEmoji.take(8).map((String emoji) {
                  return ActionChip(
                    label: Text(emoji, style: const TextStyle(fontSize: 18)),
                    onPressed: () {
                      Navigator.pop(ctx);
                      _run(() => _ctrl.toggleReaction(msg.id, emoji));
                    },
                  );
                }).toList(),
              ),
            ),
            ListTile(
              leading: const Icon(Icons.reply),
              title: const Text('Reply'),
              onTap: () {
                Navigator.pop(ctx);
                _ctrl.setReplyTo(msg);
              },
            ),
            ListTile(
              leading: const Icon(Icons.forward),
              title: const Text('Forward'),
              onTap: () {
                Navigator.pop(ctx);
                _openForwardDialog(msg);
              },
            ),
            ListTile(
              leading: const Icon(Icons.push_pin_outlined),
              title: Text(msg.pinned ? 'Unpin' : 'Pin'),
              onTap: () {
                Navigator.pop(ctx);
                _run(() => _ctrl.togglePin(msg));
              },
            ),
            ListTile(
              leading: const Icon(Icons.copy),
              title: const Text('Copy text'),
              onTap: () {
                Navigator.pop(ctx);
                Clipboard.setData(ClipboardData(text: msg.content));
              },
            ),
            if (msg.mine && msg.deletedAt == null)
              ListTile(
                leading: const Icon(Icons.edit),
                title: const Text('Edit'),
                onTap: () {
                  Navigator.pop(ctx);
                  _composerController.text = msg.content;
                  _ctrl.setEditing(msg);
                },
              ),
            ListTile(
              leading: const Icon(Icons.delete_outline),
              title: const Text('Delete for me'),
              onTap: () async {
                Navigator.pop(ctx);
                final bool ok = await showDestructiveConfirm(
                  context,
                  title: 'Delete message?',
                  message: 'This message will be removed for you only.',
                  confirmLabel: 'Delete',
                );
                if (ok) await _run(() => _ctrl.deleteMessage(msg.id, 'me'));
              },
            ),
            if (msg.mine)
              ListTile(
                leading:
                    Icon(Icons.delete_forever, color: AppColors.crimson),
                title: Text(
                  'Delete for everyone',
                  style: TextStyle(color: AppColors.crimson),
                ),
                onTap: () async {
                  Navigator.pop(ctx);
                  final bool ok = await showDestructiveConfirm(
                    context,
                    title: 'Delete message?',
                    message:
                        'This message will be deleted for everyone.',
                    confirmLabel: 'Delete',
                  );
                  if (ok) {
                    await _run(() => _ctrl.deleteMessage(msg.id, 'everyone'));
                  }
                },
              ),
          ],
        ),
      ),
    );
  }

  Future<void> _openForwardDialog(DirectMessageItem msg) async {
    final Set<String> targets = <String>{};
    await showDialog<void>(
      context: context,
      builder: (BuildContext ctx) => StatefulBuilder(
        builder: (_, void Function(void Function()) setLocal) => AlertDialog(
          title: const Text('Forward message'),
          content: SizedBox(
            width: 340,
            height: 260,
            child: ListView(
              children: _ctrl.conversations.map((ConversationItem c) {
                return CheckboxListTile(
                  value: targets.contains(c.id),
                  title: Text(c.displayTitle),
                  onChanged: (bool? checked) {
                    setLocal(() {
                      if (checked == true) {
                        targets.add(c.id);
                      } else {
                        targets.remove(c.id);
                      }
                    });
                  },
                );
              }).toList(),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancel'),
            ),
            ElevatedButton(
              onPressed: targets.isEmpty
                  ? null
                  : () async {
                      Navigator.pop(ctx);
                      await _run(() =>
                          _ctrl.forwardMessage(msg.id, targets.toList()));
                    },
              child: const Text('Forward'),
            ),
          ],
        ),
      ),
    );
  }

  int _userSearch = 0;

  /// Null when the search failed (the person is told) or when a newer search
  /// has started: a slow answer for "a" must not replace the one for "anna".
  Future<List<AppUserBrief>?> _findUsers(String query) async {
    final int mine = ++_userSearch;
    List<AppUserBrief>? found;
    await _run(() async => found = await _ctrl.searchUsers(query),
        failure: 'People could not be loaded. Try again.');
    return mine == _userSearch ? found : null;
  }

  Future<bool> _run(Future<void> Function() action, {String? failure}) =>
      failure == null
          ? runMessageAction(context, action)
          : runMessageAction(context, action, failure: failure);

  Future<void> _openNewDmDialog() async {
    List<AppUserBrief> users =
        await _findUsers('') ?? const <AppUserBrief>[];
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (BuildContext ctx) => StatefulBuilder(
        builder: (_, void Function(void Function()) setLocal) => AlertDialog(
          title: const Text('New direct message'),
          content: SizedBox(
            width: 360,
            height: 320,
            child: Column(
              children: [
                TextField(
                  decoration: const InputDecoration(
                    hintText: 'Search username or Discord ID...',
                    prefixIcon: Icon(Icons.search),
                  ),
                  onChanged: (String q) async {
                    final List<AppUserBrief>? found =
                        await _findUsers(q);
                    if (found == null || !ctx.mounted) return;
                    setLocal(() => users = found);
                  },
                ),
                const SizedBox(height: 8),
                Expanded(
                  child: users.isEmpty
                      ? const Center(child: Text('No users found.'))
                      : ListView.builder(
                          itemCount: users.length,
                          itemBuilder: (_, int i) {
                            final AppUserBrief u = users[i];
                            return ListTile(
                              title: Text(u.displayName),
                              subtitle: Text('@${u.username}'),
                              onTap: () async {
                                Navigator.pop(ctx);
                                await _run(
                                    () => _ctrl.startDirectMessage(u.id));
                              },
                            );
                          },
                        ),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Close'),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _openNewGroupDialog() async {
    final TextEditingController nameCtrl = TextEditingController();
    final TextEditingController avatarCtrl = TextEditingController();
    final Set<String> selected = <String>{};
    List<AppUserBrief> users =
        await _findUsers('') ?? const <AppUserBrief>[];
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (BuildContext ctx) => OwnedControllers(
        controllers: <TextEditingController>[nameCtrl, avatarCtrl],
        child: StatefulBuilder(
        builder: (_, void Function(void Function()) setLocal) => AlertDialog(
          title: const Text('New group chat'),
          content: SizedBox(
            width: 380,
            height: 390,
            // One scroll area, so the fields fit small phones and large text.
            child: SingleChildScrollView(
              child: Column(
              children: [
                TextField(
                  controller: nameCtrl,
                  onChanged: (_) => setLocal(() {}),
                  decoration: const InputDecoration(
                    labelText: 'Group name',
                    helperMaxLines: 4,
                    helperText:
                        'Add members now or enter a name to generate a shareable invite link.',
                  ),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: avatarCtrl,
                  decoration: const InputDecoration(
                    labelText: 'Group avatar URL (optional)',
                  ),
                ),
                const SizedBox(height: 8),
                TextField(
                  decoration: const InputDecoration(
                    hintText: 'Search people to add...',
                    prefixIcon: Icon(Icons.search),
                  ),
                  onChanged: (String q) async {
                    final List<AppUserBrief>? found =
                        await _findUsers(q);
                    if (found == null || !ctx.mounted) return;
                    setLocal(() => users = found);
                  },
                ),
                const SizedBox(height: 6),
                for (final AppUserBrief u in users)
                  CheckboxListTile(
                    value: selected.contains(u.id),
                    title: Text(u.displayName),
                    subtitle: Text('@${u.username}'),
                    onChanged: (bool? checked) {
                      setLocal(() {
                        if (checked == true) {
                          selected.add(u.id);
                        } else {
                          selected.remove(u.id);
                        }
                      });
                    },
                  ),
              ],
              ),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancel'),
            ),
            ElevatedButton(
              onPressed: (selected.isEmpty && nameCtrl.text.trim().isEmpty)
                  ? null
                  : () async {
                      final String name = nameCtrl.text;
                      final String avatar = avatarCtrl.text;
                      Navigator.pop(ctx);
                      await _run(() => _ctrl.createGroup(
                            name: name,
                            avatar: avatar,
                            memberIds: selected.toList(),
                            allowEmpty: selected.isEmpty,
                          ));
                    },
              child: const Text('Create'),
            ),
          ],
        ),
      ),
      ),
    );
  }

  Future<void> _openAddMemberDialog() async {
    List<AppUserBrief> users =
        await _findUsers('') ?? const <AppUserBrief>[];
    if (!mounted) return;
    final Set<String> existing =
        _ctrl.members.map((AppUserBrief m) => m.id).toSet();
    await showDialog<void>(
      context: context,
      builder: (BuildContext ctx) => StatefulBuilder(
        builder: (_, void Function(void Function()) setLocal) {
          final List<AppUserBrief> choices = users
              .where((AppUserBrief u) => !existing.contains(u.id))
              .toList();
          return AlertDialog(
            title: const Text('Add member'),
            content: SizedBox(
              width: 340,
              height: 300,
              child: Column(
                children: [
                  TextField(
                    decoration: const InputDecoration(
                      hintText: 'Search users...',
                      prefixIcon: Icon(Icons.search),
                    ),
                    onChanged: (String q) async {
                      final List<AppUserBrief>? found =
                          await _findUsers(q);
                      if (found == null || !ctx.mounted) return;
                      setLocal(() => users = found);
                    },
                  ),
                  const SizedBox(height: 8),
                  Expanded(
                    child: ListView.builder(
                      itemCount: choices.length,
                      itemBuilder: (_, int i) {
                        final AppUserBrief u = choices[i];
                        return ListTile(
                          title: Text(u.displayName),
                          subtitle: Text('@${u.username}'),
                          onTap: () async {
                            Navigator.pop(ctx);
                            await _run(() => _ctrl.addMember(u.id));
                          },
                        );
                      },
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  Future<void> _notifyPrivateCallStarted(String conversationId) async {
    try {
      await ApiClient.instance.post(
        ApiEndpoints.messagesCall(conversationId),
        body: <String, dynamic>{},
      );
    } catch (_) {
      // Ring notification is best-effort; the call room is already joined.
    }
  }

  Future<void> _togglePrivateVoice(ConversationItem conv) async {
    if (_isVoiceBusy) return;
    final VoiceCallService voice = VoiceCallService.instance;
    final String scopeGuild = 'dm:${conv.id}';
    if (voice.isConnected && voice.guildId == scopeGuild) {
      await voice.leave();
      if (mounted) setState(() {});
      return;
    }
    if (!VoiceCallService.testMode) {
      final PermissionStatus status = await Permission.microphone.request();
      await Permission.notification.request();
      if (!status.isGranted) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content:
                  Text('Microphone permission is required for P2P voice calls.'),
              backgroundColor: AppColors.crimson,
            ),
          );
        }
        return;
      }
    }
    setState(() {
      _isVoiceBusy = true;
      _voiceBusyConvId = conv.id;
    });
    try {
      if (voice.isConnected) {
        await voice.leave();
      }
      final AuthController auth = AuthController.instance;
      await voice.join(
        guildId: scopeGuild,
        channelId: conv.id,
        username: auth.user?.username ?? 'Wanderer',
        userId: auth.user?.userId,
      );
      unawaited(_notifyPrivateCallStarted(conv.id));
    } catch (e) {
      if (mounted) {
        final String raw = e.toString();
        final String friendly =
            (raw.contains('403') ||
                raw.toLowerCase().contains('no access') ||
                raw.toLowerCase().contains('permission denied'))
            ? 'You do not have access to this voice call.'
            : 'Could not start the voice call. Please try again.';
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(friendly),
            backgroundColor: AppColors.crimson,
          ),
        );
      }
    } finally {
      if (mounted) {
        setState(() {
          _isVoiceBusy = false;
          _voiceBusyConvId = null;
        });
      }
    }
  }

  Widget _buildConnectingVoiceBar(Color surface, Color border) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: AppColors.jadeGlow,
        border: Border(bottom: BorderSide(color: border)),
      ),
      child: Row(
        children: <Widget>[
          SizedBox(
            width: 18,
            height: 18,
            child: CircularProgressIndicator(
              strokeWidth: 2.2,
              valueColor: AlwaysStoppedAnimation<Color>(AppColors.jade),
            ),
          ),
          SizedBox(width: 10),
          Text(
            'Connecting private voice…',
            style: TextStyle(
              fontSize: 14,
              fontWeight: FontWeight.w600,
              color: AppColors.jade,
            ),
          ),
        ],
      ),
    );
  }

  // Remote audio only renders while the origin renderers are mounted in
  // the tree (same offstage pattern as the guild voice stage); without
  // mounted views a DM call connects but stays silent.
  Widget _voiceAudioViews(VoiceCallService voice) {
    return Offstage(
      child: SizedBox(
        width: 1,
        height: 1,
        child: Stack(
          children: voice.renderers.entries
              .map((MapEntry<String, RTCVideoRenderer> e) =>
                  RTCVideoView(e.value))
              .toList(growable: false),
        ),
      ),
    );
  }

  Widget _buildPrivateVoiceBar(
      Color surface, Color border, ConversationItem conv) {
    final VoiceCallService voice = VoiceCallService.instance;
    BoxDecoration barDecoration() => BoxDecoration(
          color: AppColors.jadeGlow,
          border: Border(bottom: BorderSide(color: border)),
        );
    // Connected to a different private conversation: say so instead of
    // showing this conversation's call controls against the wrong chat.
    if (voice.guildId != 'dm:${conv.id}') {
      return Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
        decoration: barDecoration(),
        child: Row(
          children: <Widget>[
            _voiceAudioViews(voice),
            Icon(Icons.sensors, size: 16, color: AppColors.jade),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                'In a private voice call in another conversation',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: AppColors.jade,
                ),
                overflow: TextOverflow.ellipsis,
              ),
            ),
            IconButton(
              onPressed: () => showVoiceAudioSettingsDialog(context),
              icon: const Icon(Icons.tune, size: 20),
              color: AppColors.jade,
              constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
              tooltip: 'Audio devices & voice processing',
            ),
            IconButton(
              onPressed: () async {
                await voice.leave();
                if (mounted) setState(() {});
              },
              icon: const Icon(Icons.call_end, size: 20),
              color: AppColors.crimson,
              constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
              tooltip: 'Leave voice call',
            ),
          ],
        ),
      );
    }
    final VoiceSnapshot snap = voice.snapshot;
    final bool muted = voice.isMuted;
    final bool deafened = voice.isDeafened;
    final List<String> names = snap.participants
        .map((p) => p.username)
        .where((String n) => n.isNotEmpty)
        .toList();
    final String label =
        names.isEmpty ? 'Private voice · in call' : 'Private voice · ${names.join(', ')}';
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
      decoration: barDecoration(),
      child: Row(
        children: <Widget>[
          _voiceAudioViews(voice),
          Icon(
            Icons.sensors,
            size: 18,
            color: snap.localSpeaking ? AppColors.jade : AppColors.gold,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              label,
              style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w700,
                color: AppColors.jade,
              ),
              overflow: TextOverflow.ellipsis,
            ),
          ),
          IconButton(
            onPressed: () => showVoiceAudioSettingsDialog(context),
            icon: const Icon(Icons.tune, size: 20),
            color: AppColors.jade,
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            tooltip: 'Audio devices & voice processing',
          ),
          IconButton(
            onPressed: () async {
              await voice.setMuted(!muted);
              if (mounted) setState(() {});
            },
            icon: Icon(muted ? Icons.mic_off : Icons.mic, size: 20),
            color: muted ? AppColors.crimson : AppColors.jade,
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            tooltip: muted ? 'Unmute' : 'Mute',
          ),
          IconButton(
            onPressed: () async {
              await voice.setDeafened(!deafened);
              if (mounted) setState(() {});
            },
            icon: Icon(deafened ? Icons.headset_off : Icons.headset, size: 20),
            color: deafened ? AppColors.crimson : AppColors.text,
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            tooltip: deafened ? 'Undeafen' : 'Deafen',
          ),
          IconButton(
            onPressed: () async {
              await voice.leave();
              if (mounted) setState(() {});
            },
            icon: const Icon(Icons.call_end, size: 20),
            style: IconButton.styleFrom(
              backgroundColor: AppColors.dangerFill,
              foregroundColor: Colors.white,
              shape: const CircleBorder(),
            ),
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            tooltip: 'Leave voice call',
          ),
        ],
      ),
    );
  }

  Future<void> _openJoinInviteDialog() async {
    final TextEditingController codeCtrl = TextEditingController();
    final TextEditingController groupNameCtrl = TextEditingController();
    final ConversationItem? active = _ctrl.activeConversation;
    final bool hasActiveGroup = active != null && active.isGroup;
    String? activeInviteCode = hasActiveGroup ? active.inviteCode : null;
    bool creating = false;

    await showDialog<void>(
      context: context,
      builder: (BuildContext ctx) => OwnedControllers(
        controllers: <TextEditingController>[codeCtrl, groupNameCtrl],
        child: StatefulBuilder(
        builder: (BuildContext context, void Function(void Function()) setLocal) {
          final String? activeLink =
              (activeInviteCode != null && activeInviteCode!.isNotEmpty)
                  ? '${ApiClient.instance.baseUrl}/messages?invite=$activeInviteCode'
                  : null;
          return AlertDialog(
            title: const Text('Group invite links'),
            content: SingleChildScrollView(
              child: SizedBox(
                width: 340,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Text(
                      'Join with invite code or link',
                      style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                    ),
                    const SizedBox(height: 6),
                    TextField(
                      controller: codeCtrl,
                      decoration: const InputDecoration(
                        labelText: 'Invite code or link',
                        hintText: 'Paste invite code',
                        isDense: true,
                      ),
                    ),
                    const SizedBox(height: 8),
                    Align(
                      alignment: Alignment.centerRight,
                      child: ElevatedButton(
                        onPressed: () async {
                          final String raw = codeCtrl.text.trim();
                          final String code = raw.contains('invite=')
                              ? raw.split('invite=').last.split('&').first
                              : raw;
                          Navigator.pop(ctx);
                          if (code.isNotEmpty) {
                            await _ctrl.joinInvite(code);
                          }
                        },
                        child: const Text('Join'),
                      ),
                    ),
                    const Divider(height: 22),
                    if (hasActiveGroup) ...[
                      Text(
                        'Share link for ${active.displayTitle}',
                        style: const TextStyle(
                            fontSize: 12, fontWeight: FontWeight.w700),
                      ),
                      const SizedBox(height: 6),
                      if (activeLink != null) ...[
                        SelectableText(
                          activeLink,
                          style: const TextStyle(fontSize: 12),
                        ),
                        const SizedBox(height: 8),
                      ],
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          if (activeLink != null)
                            OutlinedButton.icon(
                              onPressed: () {
                                Clipboard.setData(
                                    ClipboardData(text: activeLink));
                                ScaffoldMessenger.of(this.context).showSnackBar(
                                  const SnackBar(
                                      content: Text('Invite link copied.')),
                                );
                              },
                              icon: const Icon(Icons.copy, size: 14),
                              label: const Text('Copy link'),
                            ),
                          if (_ctrl.myRole == 'admin')
                            OutlinedButton.icon(
                              onPressed: () async {
                                final String? code = await _ctrl.rotateInvite();
                                if (code != null) {
                                  setLocal(() => activeInviteCode = code);
                                }
                              },
                              icon: const Icon(Icons.refresh, size: 14),
                              label: Text(
                                  activeLink == null ? 'Create Link' : 'New Link'),
                            ),
                        ],
                      ),
                      const Divider(height: 22),
                    ],
                    const Text(
                      'Create new group invite link',
                      style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700),
                    ),
                    const SizedBox(height: 6),
                    TextField(
                      controller: groupNameCtrl,
                      decoration: const InputDecoration(
                        labelText: 'Group name (optional)',
                        hintText: 'Party squad',
                        isDense: true,
                      ),
                    ),
                    const SizedBox(height: 10),
                    ElevatedButton.icon(
                      onPressed: creating
                          ? null
                          : () async {
                              setLocal(() => creating = true);
                              final String groupName =
                                  groupNameCtrl.text.trim().isNotEmpty
                                      ? groupNameCtrl.text.trim()
                                      : 'Invite Group';
                              try {
                                final ConversationItem? created =
                                    await _ctrl.createGroup(
                                  name: groupName,
                                  memberIds: const <String>[],
                                  allowEmpty: true,
                                );
                                if (ctx.mounted) Navigator.pop(ctx);
                                final String? code = created?.inviteCode;
                                if (code != null && code.isNotEmpty) {
                                  final String url =
                                      '${ApiClient.instance.baseUrl}/messages?invite=$code';
                                  await Clipboard.setData(
                                      ClipboardData(text: url));
                                  if (mounted) {
                                    ScaffoldMessenger.of(this.context)
                                        .showSnackBar(
                                      const SnackBar(
                                        content: Text(
                                            'Group created & invite link copied!'),
                                      ),
                                    );
                                  }
                                }
                              } catch (e) {
                                setLocal(() => creating = false);
                                if (mounted) {
                                  ScaffoldMessenger.of(this.context)
                                      .showSnackBar(
                                    SnackBar(content: Text('Failed. Try again.')),
                                  );
                                }
                              }
                            },
                      icon: const Icon(Icons.add_link, size: 16),
                      label: Text(
                          creating ? 'Creating...' : 'Create & Copy Invite Link'),
                    ),
                  ],
                ),
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('Close'),
              ),
            ],
          );
        },
      ),
      ),
    );
  }

  bool _sameDay(int a, int b) {
    final DateTime da = DateTime.fromMillisecondsSinceEpoch(a);
    final DateTime db = DateTime.fromMillisecondsSinceEpoch(b);
    return da.year == db.year && da.month == db.month && da.day == db.day;
  }

  String _formatDay(int ts) {
    final DateTime d = DateTime.fromMillisecondsSinceEpoch(ts);
    final DateTime now = DateTime.now();
    if (_sameDay(ts, now.millisecondsSinceEpoch)) return 'Today';
    final DateTime yesterday = now.subtract(const Duration(days: 1));
    if (d.year == yesterday.year &&
        d.month == yesterday.month &&
        d.day == yesterday.day) {
      return 'Yesterday';
    }
    return '${d.day}/${d.month}/${d.year}';
  }

  String _formatTime(int ts) {
    final DateTime d = DateTime.fromMillisecondsSinceEpoch(ts);
    final String h = d.hour.toString().padLeft(2, '0');
    final String m = d.minute.toString().padLeft(2, '0');
    return '$h:$m';
  }
}

class _SidebarAvatar extends StatelessWidget {
  final String name;
  final String? avatarUrl;

  const _SidebarAvatar({required this.name, this.avatarUrl});

  @override
  Widget build(BuildContext context) {
    final String initials = name.trim().isEmpty
        ? '?'
        : name
            .trim()
            .split(RegExp(r'\s+'))
            .take(2)
            .map((String s) => s[0].toUpperCase())
            .join();
    final bool hasImage =
        avatarUrl != null && avatarUrl!.startsWith('http');

    return CircleAvatar(
      radius: 19,
      backgroundColor: AppColors.violetGlow,
      backgroundImage: hasImage ? NetworkImage(avatarUrl!) : null,
      child: hasImage
          ? null
          : Text(
              initials,
              style: TextStyle(
                fontWeight: FontWeight.w700,
                fontSize: 14,
                color: AppColors.goldLight,
              ),
            ),
    );
  }
}
