import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../core/utils/responsive.dart';
import '../../models/chat_message_model.dart';
import '../../models/guild_model.dart';
import '../../widgets/media_view.dart';
import 'chat_logic.dart';
import '../../core/theme/app_typography.dart';

Widget buildMessageText(String text) {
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
      style: const TextStyle(
          fontSize: 13.5, height: 1.4, color: AppColors.textPrimaryDark),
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
        child: const Icon(Icons.reply,
            color: AppColors.discordTextActive),
      ),
      secondaryBackground: Container(
        alignment: Alignment.centerRight,
        padding: AppSpacing.h20,
        color: AppColors.crimson.withValues(alpha: 0.25),
        child: const Icon(Icons.delete_outline,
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
                      const Icon(Icons.reply,
                          size: 13,
                          color: AppColors.gold),
                      const SizedBox(width: 4),
                      Text(
                        'Replying to @$replyAuthor',
                        style: const TextStyle(
                          fontSize: 11,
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
                            tooltip: 'Edit Message',
                            splashRadius: 16,
                            onPressed: () =>
                                onEdit(msg),
                          ),
                          IconButton(
                            icon: const Icon(
                                Icons.delete_outline,
                                size: 15,
                                color: AppColors.error),
                            tooltip: 'Delete Message',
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
                            const Text('Translated: ',
                                style: AppTypography.caption11),
                            Expanded(
                              child: SelectableText(
                                translation!,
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
  }
}

class ChatTextStage extends StatelessWidget {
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
  });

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

  Widget _langChip({
    required String prefix,
    required String value,
    required String tooltip,
    required ValueChanged<String> onChanged,
  }) {
    final Map<String, String> langs = <String, String>{
      '': 'Off',
      if (translateLangs.isEmpty) 'en': 'English',
      ...translateLangs,
    };
    final String effective = langs.containsKey(value) ? value : '';
    return PopupMenuButton<String>(
      tooltip: tooltip,
      initialValue: effective,
      onSelected: onChanged,
      itemBuilder: (BuildContext context) => langs.entries
          .map((MapEntry<String, String> entry) => PopupMenuItem<String>(
                value: entry.key,
                child: Text(entry.value),
              ))
          .toList(),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            const Icon(Icons.language,
                size: 13, color: AppColors.discordTextMuted),
            const SizedBox(width: 3),
            Text('$prefix: ${langs[effective]}',
                style: const TextStyle(
                    fontSize: 12, color: AppColors.discordTextMuted)),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final bool showWideHeaderExtras = MediaQuery.sizeOf(context).width >= 900;
    return Container(
      color: AppColors.discordChat,
      child: Stack(
        children: [
          Column(
        children: [
          if (showHeader)
          Container(
            height: 48,
            padding: AppSpacing.h16,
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
                    channel != null ? channel!.name : 'select-a-channel',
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
                        AppSpacing.h10v4,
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
                  onPressed: onRefresh,
                ),
              ],
            ),
          ),

          Expanded(
            child: isLoading
                ? const Center(
                    child: CircularProgressIndicator(
                        color: AppColors.discordBlurple))
                : messages.isEmpty
                    ? Center(
                        child: SingleChildScrollView(
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: <Widget>[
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
                                'Welcome to #${channel?.name ?? 'general'}.',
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
                        ),
                      )
                    : ListView.builder(
                        controller: scrollController,
                        padding: AppSpacing.h16v12,
                        itemCount: messages.length,
                        itemBuilder: (context, idx) {
                          final ChatMessageModel msg = messages[idx];
                          final String? translation =
                              translations[msg.effectiveId];
                          final bool isTranslating =
                              translatingIds.contains(msg.effectiveId);
                          final bool isHighlighted =
                              highlightedMessageId != null &&
                                  (msg.effectiveId == highlightedMessageId ||
                                      msg.messageId == highlightedMessageId ||
                                      msg.id == highlightedMessageId);
                          return ChatMessageTile(
                            msg: msg,
                            currentUserId: currentUserId,
                            username: username,
                            isOwner: isOwner,
                            translation: translation,
                            isTranslating: isTranslating,
                            isHighlighted: isHighlighted,
                            replyAuthor: resolveReplyAuthor(msg, messages),
                            replyContent: resolveReplyContent(msg, messages),
                            onDelete: onDeleteMessage,
                            onReply: onReplyMessage,
                            onTranslate: onTranslateMessage,
                            translationEnabled: translateTo.isNotEmpty,
                            onEdit: onEditMessage,
                            onJumpTo: onJumpToMessage,
                          );
                        },
                      ),
          ),

          if (replyingTo != null) ...[
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
              color: AppColors.darkCardHover,
              child: Row(
                children: [
                  const Icon(Icons.reply, size: 14, color: AppColors.gold),
                  const SizedBox(width: 6),
                  Text(
                    'Replying to @${replyingTo!.authorName}: ',
                    style: const TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: AppColors.gold),
                  ),
                  Expanded(
                    child: Text(
                      replyingTo!.content,
                      style: AppTypography.caption12Secondary,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  IconButton(
                    icon: const Icon(Icons.close, size: 14),
                    tooltip: 'Cancel reply',
                    splashRadius: 14,
                    onPressed: onCancelReply,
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
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Wrap(
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 2,
                  children: [
                    _langChip(
                      prefix: 'In',
                      value: translateTo,
                      tooltip: 'Translate incoming messages to',
                      onChanged: onTranslateToChanged,
                    ),
                    _langChip(
                      prefix: 'Out',
                      value: translateOut,
                      tooltip: 'Send my messages translated to',
                      onChanged: onTranslateOutChanged,
                    ),
                    Tooltip(
                      message: 'Auto-translate incoming messages',
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Checkbox(
                            value: autoTranslate,
                            visualDensity: VisualDensity.compact,
                            materialTapTargetSize:
                                MaterialTapTargetSize.shrinkWrap,
                            onChanged: (bool? v) =>
                                onAutoTranslateChanged(v ?? false),
                          ),
                          const Text('Auto',
                              style: TextStyle(
                                  fontSize: 12,
                                  color:
                                      AppColors.discordTextMuted)),
                        ],
                      ),
                    ),
                  ],
                ),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                    controller: msgController,
                    enabled: channel?.canSend != false,
                    style: const TextStyle(
                        color: AppColors.discordTextActive, fontSize: 14),
                    decoration: InputDecoration(
                      hintText: channel?.canSend == false
                          ? (Responsive.isCompact(context)
                              ? 'No send permission'
                              : 'You do not have permission to send messages here.')
                          : (channel != null
                              ? 'Message #${channel!.name}'
                              : 'Select a channel'),
                      hintStyle: const TextStyle(
                          color: AppColors.discordTextMuted, fontSize: 14),
                      border: InputBorder.none,
                      enabledBorder: InputBorder.none,
                      focusedBorder: InputBorder.none,
                      isDense: true,
                      contentPadding: AppSpacing.v12,
                    ),
                    onSubmitted: (_) => onSendMessage(),
                  ),
                ),
                const SizedBox(width: 8),

                IconButton(
                  icon: const Icon(Icons.alternate_email,
                      color: AppColors.discordTextMuted, size: 18),
                  tooltip: 'Mention a member',
                  splashRadius: 18,
                  onPressed: guild == null ? null : onShowMentionPicker,
                ),

                IconButton(
                  icon: isSending
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(
                              strokeWidth: 2, color: AppColors.discordBlurple),
                        )
                      : const Icon(Icons.send_rounded,
                          color: AppColors.discordBlurple, size: 20),
                  onPressed: channel?.canSend != false ? onSendMessage : null,
                ),
                  ],
                ),
              ],
            ),
          ),
        ],
          ),
          if (showJumpToLatest)
            Positioned(
              right: 16,
              bottom: 76,
              child: Material(
                color: AppColors.discordBlurple,
                elevation: 4,
                borderRadius: BorderRadius.circular(999),
                child: InkWell(
                  borderRadius: BorderRadius.circular(999),
                  onTap: onJumpToLatest,
                  child: Padding(
                    padding: AppSpacing.h12v8,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(Icons.arrow_downward, size: 16, color: Colors.white),
                        const SizedBox(width: 6),
                        Text(
                          jumpUnreadCount > 0 ? '$jumpUnreadCount new' : 'Latest',
                          style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: Colors.white),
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
