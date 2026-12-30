import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../core/utils/responsive.dart';
import '../../models/chat_message_model.dart';
import '../../models/guild_model.dart';
import '../../widgets/app_error_state.dart';
import '../../widgets/media_view.dart';
import 'chat_logic.dart';
import '../../core/theme/app_typography.dart';

Widget buildMessageText(String text) {
  final RegExp emojiRegExp = RegExp(r'<a?:([a-zA-Z0-9_]+):(\d+)>');
  if (!emojiRegExp.hasMatch(text)) {
    return SelectableText(
      text,
      style: const TextStyle(fontSize: 14, height: 1.4),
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
          padding: AppSpacing.h2,
          child: ClipRRect(
            borderRadius: BorderRadius.circular(3),
            child: Image.network(
              emojiUrl,
              width: 20,
              height: 20,
              fit: BoxFit.contain,
              errorBuilder: (context, error, stackTrace) =>
                  Text(':$name:', style: AppTypography.caption12),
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
      style: TextStyle(
          fontSize: 14, height: 1.4, color: AppColors.text),
      children: spans,
    ),
  );
}

class ChatMessageTile extends StatelessWidget {
  const ChatMessageTile({
    super.key,
    required this.msg,
    required this.currentUserId,
    required this.username,
    required this.isOwner,
    required this.translation,
    required this.isTranslating,
    required this.isHighlighted,
    required this.replyAuthor,
    required this.replyContent,
    required this.onDelete,
    required this.onReply,
    required this.onTranslate,
    required this.onEdit,
    required this.onJumpTo,
    this.translationEnabled = true,
  });

  final ChatMessageModel msg;
  final String currentUserId;
  final String username;
  final bool isOwner;
  final String? translation;
  final bool isTranslating;
  final bool isHighlighted;
  final String replyAuthor;
  final String replyContent;
  final ValueChanged<ChatMessageModel> onDelete;
  final ValueChanged<ChatMessageModel> onReply;
  final ValueChanged<ChatMessageModel> onTranslate;
  final ValueChanged<ChatMessageModel> onEdit;
  final ValueChanged<String> onJumpTo;
  final bool translationEnabled;

  @override
  Widget build(BuildContext context) {
    final Color authorColor = parseRoleColor(msg.roleColorHex);
    final bool isMine = msg.authorId == currentUserId ||
        (currentUserId.isNotEmpty && msg.authorName == username);
    final bool canSwipeDelete = isMine || isOwner;
    return Dismissible(
      key: ValueKey<String>('msg_${msg.effectiveId}'),
      direction: Responsive.isCompact(context)
          ? (canSwipeDelete
              ? DismissDirection.endToStart
              : DismissDirection.startToEnd)
          : DismissDirection.none,
      background: Container(
        alignment: Alignment.centerLeft,
        padding: AppSpacing.h20,
        color: AppColors.discordBlurple.withValues(alpha: 0.25),
        child: Icon(Icons.reply,
            color: AppColors.discordTextActive),
      ),
      secondaryBackground: Container(
        alignment: Alignment.centerRight,
        padding: AppSpacing.h20,
        color: AppColors.crimson.withValues(alpha: 0.25),
        child: Icon(Icons.delete_outline,
            color: AppColors.crimson),
      ),
      confirmDismiss: (DismissDirection direction) async {
        HapticFeedback.lightImpact();
        if (direction == DismissDirection.endToStart &&
            canSwipeDelete) {
          onDelete(msg);
        } else {
          onReply(msg);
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
                onTap: () => onJumpTo(msg.replyTo!),
                borderRadius: BorderRadius.circular(4),
                mouseCursor: SystemMouseCursors.click,
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                      horizontal: 4, vertical: 2),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(Icons.reply,
                          size: 13,
                          color: AppColors.gold),
                      const SizedBox(width: 4),
                      Text(
                        'Replying to @$replyAuthor',
                        style: TextStyle(
                          fontSize: 12,
                          color: AppColors.gold,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      if (replyContent.isNotEmpty) ...[
                        const SizedBox(width: 6),
                        Flexible(
                          child: Text(
                            replyContent,
                            maxLines: 1,
                            overflow:
                                TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 12,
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
                backgroundColor: AppColors.cardHover,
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
                        style: TextStyle(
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
                            fontSize: 14,
                            color: authorColor,
                          ),
                        ),
                        const SizedBox(width: 8),
                        Text(
                          Formatters.timeAgo(
                              msg.timestamp),
                          style: const TextStyle(
                              fontSize: 12,
                              color: AppColors
                                  .textMutedDark),
                        ),
                        if (msg.isPending) ...[
                          const SizedBox(width: 6),
                          const Text(
                            '(sending...)',
                            style: TextStyle(
                                fontSize: 12,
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
                          onPressed: () => onReply(msg),
                        ),
                        if (translationEnabled)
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
                              onTranslate(msg),
                        ),
                        if (isMine || isOwner) ...[
                          IconButton(
                            icon: const Icon(
                                Icons.edit_outlined,
                                size: 15),
                            tooltip: 'Edit message',
                            splashRadius: 16,
                            onPressed: () =>
                                onEdit(msg),
                          ),
                          IconButton(
                            icon: Icon(
                                Icons.delete_outline,
                                size: 15,
                                color: AppColors.error),
                            tooltip: 'Delete message',
                            splashRadius: 16,
                            onPressed: () =>
                                onDelete(msg),
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 2),


                    Builder(
                      builder: (context) {
                        final MessageMedia media =
                            extractMessageMedia(msg);

                        return Column(
                          crossAxisAlignment:
                              CrossAxisAlignment.start,
                          children: [
                            if (media.text.isNotEmpty)
                              buildMessageText(media.text),
                            if (media.mediaUrls.isNotEmpty)
                              Padding(
                                padding:
                                    const EdgeInsets.only(
                                        top: 6),
                                child: Wrap(
                                  spacing: 8,
                                  runSpacing: 8,
                                  children:
                                      media.mediaUrls.map((u) {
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
                        padding: AppSpacing.all6,
                        decoration: BoxDecoration(
                          color: AppColors.cardHover,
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
                            const Text('Translated: ',
                                style: AppTypography.caption11),
                            Expanded(
                              child: SelectableText(
                                translation!,
                                style: const TextStyle(
                                    fontSize: 14,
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
  }
}

class ChatTextStage extends StatefulWidget {
  const ChatTextStage({
    super.key,
    required this.channel,
    required this.guild,
    required this.currentUserId,
    required this.username,
    required this.isOwner,
    required this.isLoading,
    required this.isSending,
    required this.messages,
    required this.translations,
    required this.translatingIds,
    required this.highlightedMessageId,
    required this.replyingTo,
    required this.translateTo,
    required this.translateOut,
    required this.autoTranslate,
    required this.translateLangs,
    required this.scrollController,
    required this.msgController,
    required this.onRefresh,
    required this.onDeleteMessage,
    required this.onReplyMessage,
    required this.onCancelReply,
    required this.onTranslateMessage,
    required this.onEditMessage,
    required this.onJumpToMessage,
    required this.onSendMessage,
    required this.onShowMentionPicker,
    required this.onTranslateToChanged,
    required this.onTranslateOutChanged,
    required this.onAutoTranslateChanged,
    this.showHeader = true,
    this.showJumpToLatest = false,
    this.jumpUnreadCount = 0,
    this.onJumpToLatest,
    this.showLoadOlder = false,
    this.onLoadOlder,
    this.onBack,
    this.loadFailed = false,
  });

  /// The messages could not be loaded: say so instead of "Welcome".
  final bool loadFailed;
  final ChannelModel? channel;
  final GuildModel? guild;
  final String currentUserId;
  final String username;
  final bool isOwner;
  final bool isLoading;
  final bool isSending;
  final List<ChatMessageModel> messages;
  final Map<String, String> translations;
  final Set<String> translatingIds;
  final String? highlightedMessageId;
  final ChatMessageModel? replyingTo;
  final String translateTo;
  final String translateOut;
  final bool autoTranslate;
  final Map<String, String> translateLangs;
  final ScrollController scrollController;
  final TextEditingController msgController;
  final VoidCallback onRefresh;
  final ValueChanged<ChatMessageModel> onDeleteMessage;
  final ValueChanged<ChatMessageModel> onReplyMessage;
  final VoidCallback onCancelReply;
  final ValueChanged<ChatMessageModel> onTranslateMessage;
  final ValueChanged<ChatMessageModel> onEditMessage;
  final ValueChanged<String> onJumpToMessage;
  final VoidCallback onSendMessage;
  final VoidCallback onShowMentionPicker;
  final ValueChanged<String> onTranslateToChanged;
  final ValueChanged<String> onTranslateOutChanged;
  final ValueChanged<bool> onAutoTranslateChanged;
  final bool showHeader;
  final bool showJumpToLatest;
  final int jumpUnreadCount;
  final VoidCallback? onJumpToLatest;
  final bool showLoadOlder;
  final VoidCallback? onLoadOlder;
  final VoidCallback? onBack;

  @override
  State<ChatTextStage> createState() => _ChatTextStageState();
}

class _ChatTextStageState extends State<ChatTextStage> {
  final TextEditingController _searchController = TextEditingController();
  bool _searchOpen = false;
  String _searchQuery = '';

  Map<String, String> get _langOptions => <String, String>{
        '': 'Off',
        if (widget.translateLangs.isEmpty) 'en': 'English',
        ...widget.translateLangs,
      };

  String _effectiveLang(String value) =>
      _langOptions.containsKey(value) ? value : '';

  @override
  void dispose() {
    _searchController.dispose();
    super.dispose();
  }

  Future<void> _openSettings(BuildContext context) async {
    String selectedIn = widget.translateTo;
    String selectedOut = widget.translateOut;
    bool autoTranslate = widget.autoTranslate;
    await showDialog<void>(
      context: context,
      barrierColor: AppColors.canvas.withValues(alpha: 0.65),
      builder: (BuildContext dialogContext) {
        return StatefulBuilder(
          builder: (BuildContext context, StateSetter setDialogState) {
            return Dialog(
              backgroundColor: AppColors.card,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
                side: BorderSide(color: AppColors.border),
              ),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 320),
                child: SingleChildScrollView(
                  padding: AppSpacing.all16,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text(
                        'Channel settings',
                        style: TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w700,
                          color: AppColors.discordTextActive,
                        ),
                      ),
                      const SizedBox(height: 12),
                      _settingDropdown(
                        label: 'Translate to',
                        value: _effectiveLang(selectedIn),
                        items: _langOptions.keys.toList(),
                        labelFor: (String key) => _langOptions[key] ?? 'Off',
                        onChanged: (String value) {
                          selectedIn = value;
                          widget.onTranslateToChanged(value);
                          setDialogState(() {});
                        },
                      ),
                      const SizedBox(height: 10),
                      _settingDropdown(
                        label: 'Send translated to',
                        value: _effectiveLang(selectedOut),
                        items: _langOptions.keys.toList(),
                        labelFor: (String key) => _langOptions[key] ?? 'Off',
                        onChanged: (String value) {
                          selectedOut = value;
                          widget.onTranslateOutChanged(value);
                          setDialogState(() {});
                        },
                      ),
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              'Auto-translate incoming',
                              style: TextStyle(
                                fontSize: 14,
                                color: AppColors.discordTextNormal,
                              ),
                            ),
                          ),
                          Checkbox(
                            value: autoTranslate,
                            onChanged: (bool? value) {
                              autoTranslate = value ?? false;
                              widget.onAutoTranslateChanged(autoTranslate);
                              setDialogState(() {});
                            },
                          ),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Wrap(
                        alignment: WrapAlignment.end,
                        spacing: 4,
                        runSpacing: 4,
                        children: [
                          TextButton(
                            style: TextButton.styleFrom(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 8, vertical: 4),
                              minimumSize: const Size(0, 32),
                              tapTargetSize:
                                  MaterialTapTargetSize.shrinkWrap,
                              textStyle: const TextStyle(fontSize: 14),
                            ),
                            onPressed: () {
                              widget.onRefresh();
                            },
                            child: const Text('Refresh messages'),
                          ),
                          TextButton(
                            style: TextButton.styleFrom(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 8, vertical: 4),
                              minimumSize: const Size(0, 32),
                              tapTargetSize:
                                  MaterialTapTargetSize.shrinkWrap,
                              textStyle: const TextStyle(fontSize: 14),
                            ),
                            onPressed: () =>
                                Navigator.of(dialogContext).pop(),
                            child: const Text('Done'),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ),
            );
          },
        );
      },
    );
  }

  Widget _settingDropdown({
    required String label,
    required String value,
    required List<String> items,
    String Function(String)? labelFor,
    required ValueChanged<String> onChanged,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w600,
            color: AppColors.discordTextMuted,
          ),
        ),
        const SizedBox(height: 2),
        DropdownButton<String>(
          value: value,
          isExpanded: true,
          dropdownColor: AppColors.card,
          underline: const SizedBox.shrink(),
          style: TextStyle(
            fontSize: 14,
            color: AppColors.discordTextActive,
          ),
          items: items
              .map((String entry) => DropdownMenuItem<String>(
                    value: entry,
                    child: Text(
                      labelFor != null ? labelFor(entry) : entry,
                      style: TextStyle(
                        fontSize: 14,
                        color: AppColors.discordTextActive,
                      ),
                    ),
                  ))
              .toList(),
          onChanged: (String? next) {
            if (next != null) onChanged(next);
          },
        ),
      ],
    );
  }

  Widget _buildHeader(BuildContext context) {
    final ChannelModel? channel = widget.channel;
    final bool wide = MediaQuery.sizeOf(context).width >= 720;
    return Container(
      height: 48,
      padding: const EdgeInsets.symmetric(horizontal: 6),
      decoration: BoxDecoration(
        color: AppColors.surface,
        border: Border(bottom: BorderSide(color: AppColors.border)),
      ),
      child: Row(
        children: [
          if (widget.onBack != null)
            IconButton(
              icon: Icon(Icons.arrow_back,
                  size: 20, color: AppColors.discordTextNormal),
              tooltip: 'Back',
              padding: EdgeInsets.zero,
              constraints: const BoxConstraints(minWidth: 36, minHeight: 36),
              onPressed: widget.onBack,
            ),
          if (_searchOpen)
            Expanded(
              child: TextField(
                controller: _searchController,
                autofocus: true,
                style: TextStyle(
                  fontSize: 14,
                  color: AppColors.discordTextActive,
                ),
                decoration: InputDecoration(
                  hintText: 'Search messages',
                  hintStyle: TextStyle(
                    fontSize: 14,
                    color: AppColors.discordTextMuted,
                  ),
                  prefixIcon: Icon(Icons.search,
                      size: 17, color: AppColors.discordTextMuted),
                  prefixIconConstraints:
                      BoxConstraints(minWidth: 30, minHeight: 30),
                  border: InputBorder.none,
                  enabledBorder: InputBorder.none,
                  focusedBorder: InputBorder.none,
                  isDense: true,
                  contentPadding: EdgeInsets.symmetric(vertical: 8),
                ),
                onChanged: (String value) {
                  setState(() => _searchQuery = value.trim().toLowerCase());
                },
              ),
            )
          else ...[
            const SizedBox(width: 6),
            Expanded(
              child: LayoutBuilder(
                builder: (BuildContext context, BoxConstraints constraints) {
                  final bool showChip =
                      channel != null && constraints.maxWidth >= 160;
                  return Row(
                    children: [
                      Flexible(
                        child: Text(
                          channel == null
                              ? 'Select a channel'
                              : '# ${channel.name}',
                          style: TextStyle(
                            fontWeight: FontWeight.w700,
                            fontSize: 16,
                            color: AppColors.discordTextActive,
                          ),
                          overflow: TextOverflow.ellipsis,
                          maxLines: 1,
                        ),
                      ),
                      if (showChip) ...[
                        const SizedBox(width: 8),
                        Container(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 6, vertical: 2),
                          decoration: BoxDecoration(
                            color: AppColors.card,
                            borderRadius: BorderRadius.circular(4),
                            border: Border.all(color: AppColors.border),
                          ),
                          child: Text(
                            'Discord mirror',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                              color: AppColors.discordTextMuted,
                            ),
                          ),
                        ),
                      ],
                    ],
                  );
                },
              ),
            ),
          ],
          IconButton(
            icon: Icon(
              _searchOpen ? Icons.close : Icons.search,
              size: 19,
              color: AppColors.discordTextNormal,
            ),
            tooltip: _searchOpen ? 'Close search' : 'Search messages',
            splashRadius: 16,
            onPressed: () {
              setState(() {
                _searchOpen = !_searchOpen;
                if (!_searchOpen) {
                  _searchController.clear();
                  _searchQuery = '';
                }
              });
            },
          ),
          if (wide)
            IconButton(
              icon: Icon(Icons.refresh,
                  size: 18, color: AppColors.discordTextNormal),
              tooltip: 'Refresh messages',
              splashRadius: 16,
              onPressed: widget.onRefresh,
            ),
          IconButton(
            icon: Icon(Icons.settings_outlined,
                size: 19, color: AppColors.discordTextNormal),
            tooltip: 'Channel settings',
            splashRadius: 16,
            onPressed: () => _openSettings(context),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final List<ChatMessageModel> visibleMessages = _searchQuery.isEmpty
        ? widget.messages
        : widget.messages
            .where((ChatMessageModel m) =>
                m.content.toLowerCase().contains(_searchQuery) ||
                m.authorName.toLowerCase().contains(_searchQuery))
            .toList();
    return Container(
      color: AppColors.surface,
      child: Stack(
        children: [
          Column(
            children: [
              if (widget.showHeader) _buildHeader(context),
              Expanded(
                child: widget.isLoading
                    ? Center(
                        child: CircularProgressIndicator(
                            color: AppColors.discordBlurple))
                    : widget.loadFailed && widget.messages.isEmpty
                    ? AppErrorState(
                        title: 'Messages could not be loaded',
                        message: 'Check your connection and try again.',
                        retryLabel: 'Try again',
                        onRetry: widget.onRefresh,
                      )
                    : widget.messages.isEmpty
                        ? Center(
                            child: SingleChildScrollView(
                              child: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: <Widget>[
                                  Container(
                                    width: 60,
                                    height: 60,
                                    decoration: BoxDecoration(
                                      color: AppColors.discordInput,
                                      shape: BoxShape.circle,
                                    ),
                                    child: Center(
                                      child: Icon(Icons.tag,
                                          size: 32,
                                          color: AppColors.discordTextMuted),
                                    ),
                                  ),
                                  const SizedBox(height: 12),
                                  if (widget.channel == null)
                                    Text(
                                      'Pick a channel to start chatting',
                                      style: TextStyle(
                                        fontSize: 16,
                                        fontWeight: FontWeight.w600,
                                        color: AppColors.discordTextActive,
                                      ),
                                    )
                                  else ...[
                                    Text(
                                      'Welcome to #${widget.channel!.name}.',
                                      style: TextStyle(
                                        fontSize: 20,
                                        fontWeight: FontWeight.w700,
                                        color: AppColors.discordTextActive,
                                      ),
                                    ),
                                    const SizedBox(height: 6),
                                    Text(
                                      'This is the start of the #${widget.channel!.name} channel.',
                                      style: TextStyle(
                                        fontSize: 14,
                                        color: AppColors.discordTextMuted,
                                      ),
                                    ),
                                  ],
                                ],
                              ),
                            ),
                          )
                        : ListView.builder(
                            controller: widget.scrollController,
                            padding: AppSpacing.h12v8,
                            itemCount: visibleMessages.length + 1,
                            itemBuilder: (BuildContext context, int idx) {
                              if (idx == 0) {
                                if (!widget.showLoadOlder) {
                                  return const SizedBox.shrink();
                                }
                                return Center(
                                  child: TextButton(
                                    onPressed: widget.onLoadOlder,
                                    style: TextButton.styleFrom(
                                      foregroundColor:
                                          AppColors.discordTextMuted,
                                      padding: const EdgeInsets.symmetric(
                                          horizontal: 10, vertical: 4),
                                      minimumSize: const Size(0, 28),
                                      tapTargetSize:
                                          MaterialTapTargetSize.shrinkWrap,
                                      textStyle: const TextStyle(
                                        fontSize: 12,
                                        fontWeight: FontWeight.w500,
                                      ),
                                    ),
                                    child: const Text('Load older messages'),
                                  ),
                                );
                              }
                              final ChatMessageModel msg =
                                  visibleMessages[idx - 1];
                              final String? translation =
                                  widget.translations[msg.effectiveId];
                              final bool isTranslating = widget
                                  .translatingIds.contains(msg.effectiveId);
                              final bool isHighlighted =
                                  widget.highlightedMessageId != null &&
                                      (msg.effectiveId ==
                                              widget.highlightedMessageId ||
                                          msg.messageId ==
                                              widget.highlightedMessageId ||
                                          msg.id ==
                                              widget.highlightedMessageId);
                              return ChatMessageTile(
                                msg: msg,
                                currentUserId: widget.currentUserId,
                                username: widget.username,
                                isOwner: widget.isOwner,
                                translation: translation,
                                isTranslating: isTranslating,
                                isHighlighted: isHighlighted,
                                replyAuthor: resolveReplyAuthor(
                                    msg, widget.messages),
                                replyContent: resolveReplyContent(
                                    msg, widget.messages),
                                onDelete: widget.onDeleteMessage,
                                onReply: widget.onReplyMessage,
                                onTranslate: widget.onTranslateMessage,
                                translationEnabled:
                                    widget.translateTo.isNotEmpty,
                                onEdit: widget.onEditMessage,
                                onJumpTo: widget.onJumpToMessage,
                              );
                            },
                          ),
              ),
              if (widget.replyingTo != null)
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                  decoration: BoxDecoration(
                    color: AppColors.card,
                    border: Border(
                        top: BorderSide(color: AppColors.border)),
                  ),
                  child: Row(
                    children: [
                      Icon(Icons.reply,
                          size: 14, color: AppColors.gold),
                      const SizedBox(width: 6),
                      Text(
                        'Replying to @${widget.replyingTo!.authorName}: ',
                        style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: AppColors.gold),
                      ),
                      Expanded(
                        child: Text(
                          widget.replyingTo!.content,
                          style: AppTypography.caption12Secondary,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      IconButton(
                        icon: const Icon(Icons.close, size: 14),
                        tooltip: 'Cancel reply',
                        splashRadius: 14,
                        onPressed: widget.onCancelReply,
                      ),
                    ],
                  ),
                ),
              Container(
                margin: const EdgeInsets.fromLTRB(12, 0, 12, 12),
                padding:
                    const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                decoration: BoxDecoration(
                  color: AppColors.discordInput,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: AppColors.border),
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Expanded(
                      child: TextField(
                        controller: widget.msgController,
                        enabled: widget.channel?.canSend != false,
                        maxLines: 6,
                        minLines: 1,
                        keyboardType: TextInputType.multiline,
                        textInputAction: TextInputAction.newline,
                        style: TextStyle(
                            color: AppColors.discordTextActive, fontSize: 14),
                        decoration: InputDecoration(
                          hintText: widget.channel?.canSend == false
                              ? (Responsive.isCompact(context)
                                  ? 'No send permission'
                                  : 'You do not have permission to send messages here.')
                              : (widget.channel != null
                                  ? 'Message #${widget.channel!.name}'
                                  : 'Select a channel'),
                          hintStyle: TextStyle(
                              color: AppColors.discordTextMuted, fontSize: 14),
                          border: InputBorder.none,
                          enabledBorder: InputBorder.none,
                          focusedBorder: InputBorder.none,
                          isDense: true,
                          contentPadding:
                              const EdgeInsets.symmetric(vertical: 10),
                        ),
                        onSubmitted: (_) => widget.onSendMessage(),
                      ),
                    ),
                    IconButton(
                      icon: Icon(Icons.alternate_email,
                          color: AppColors.discordTextMuted, size: 18),
                      tooltip: 'Mention a member',
                      splashRadius: 18,
                      padding: EdgeInsets.zero,
                      constraints:
                          const BoxConstraints(minWidth: 34, minHeight: 34),
                      onPressed: widget.guild == null
                          ? null
                          : widget.onShowMentionPicker,
                    ),
                    IconButton(
                      icon: widget.isSending
                          ? SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: AppColors.discordBlurple),
                            )
                          : Icon(Icons.send_rounded,
                              color: AppColors.discordBlurple, size: 20),
                      tooltip: 'Send message',
                      padding: EdgeInsets.zero,
                      constraints:
                          const BoxConstraints(minWidth: 36, minHeight: 36),
                      onPressed: widget.channel?.canSend != false
                          ? widget.onSendMessage
                          : null,
                    ),
                  ],
                ),
              ),
            ],
          ),
          if (widget.showJumpToLatest)
            Positioned(
              right: 16,
              bottom: 76,
              child: Material(
                color: AppColors.discordBlurple,
                elevation: 4,
                borderRadius: BorderRadius.circular(999),
                child: InkWell(
                  borderRadius: BorderRadius.circular(999),
                  onTap: widget.onJumpToLatest,
                  child: Padding(
                    padding: AppSpacing.h12v8,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.arrow_downward,
                            size: 16, color: AppColors.discordTextActive),
                        const SizedBox(width: 6),
                        Text(
                          widget.jumpUnreadCount > 0
                              ? '${widget.jumpUnreadCount} new'
                              : 'Latest',
                          style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                              color: AppColors.discordTextActive),
                        ),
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
}
