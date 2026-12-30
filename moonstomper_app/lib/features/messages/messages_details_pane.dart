import '../../core/utils/formatters.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/api/api_client.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/theme/app_typography.dart';
import '../../widgets/app_button.dart';
import '../../widgets/owned_controllers.dart';
import '../../widgets/app_overlay.dart';
import 'message_action.dart';
import 'messages_controller.dart';
import 'messages_models.dart';

class MessagesDetailsPane extends StatelessWidget {
  final MessagesController controller;
  final VoidCallback onClose;
  final ValueChanged<String> onJumpToMessage;
  final VoidCallback onAddMember;
  final ValueChanged<MessageAttachmentItem> onOpenLightbox;

  const MessagesDetailsPane({
    super.key,
    required this.controller,
    required this.onClose,
    required this.onJumpToMessage,
    required this.onAddMember,
    required this.onOpenLightbox,
  });

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color surface =
        isDark ? AppColors.darkSurface : AppColors.lightSurface;
    final Color card = isDark ? AppColors.darkCard : AppColors.lightCard;
    final Color border = isDark ? AppColors.darkBorder : AppColors.lightBorder;
    final Color muted =
        isDark ? AppColors.textMutedDark : AppColors.textMutedLight;
    final Color secondary =
        isDark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;

    final ConversationItem? conv = controller.activeConversation;
    if (conv == null) {
      return Container(
        color: surface,
        alignment: Alignment.center,
        padding: AppSpacing.all16,
        child: Text(
          'Select a conversation to view details.',
          style: TextStyle(color: muted, fontSize: 14),
        ),
      );
    }

    final bool isGroup = conv.isGroup;
    final bool isAdmin = isGroup && controller.myRole == 'admin';
    final bool isBlocked = !isGroup && controller.isBlocked(conv.otherUser?.id);
    final List<MessageAttachmentItem> images = controller.detailsMedia
        .where((MessageAttachmentItem m) => m.isImage)
        .take(12)
        .toList();
    final List<MessageAttachmentItem> files = controller.detailsMedia
        .where((MessageAttachmentItem m) => !m.isImage)
        .take(12)
        .toList();

    return Container(
      decoration: BoxDecoration(
        color: surface,
        border: Border(left: BorderSide(color: border)),
      ),
      child: Column(
        children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: BoxDecoration(
              border: Border(bottom: BorderSide(color: border)),
            ),
            child: Row(
              children: [
                const Expanded(
                  child: Text('Details', style: AppTypography.heading15Bold),
                ),
                IconButton(
                  onPressed: onClose,
                  icon: const Icon(Icons.close, size: 18),
                  tooltip: 'Close details',
                ),
              ],
            ),
          ),
          Expanded(
            child: ListView(
              padding: AppSpacing.all16,
              children: [
                Column(
                  children: [
                    _AvatarBadge(
                      name: conv.displayTitle,
                      avatarUrl:
                          isGroup ? conv.avatar : conv.otherUser?.avatar,
                      size: 62,
                    ),
                    const SizedBox(height: 10),
                    Text(
                      conv.displayTitle,
                      style: AppTypography.heading16Bold,
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: 4),
                    Text(
                      isGroup
                          ? '${controller.members.length} members'
                          : (conv.otherUser != null
                              ? '@${conv.otherUser!.username}'
                              : 'Direct message'),
                      style: TextStyle(fontSize: 14, color: secondary),
                    ),
                    if (isAdmin) ...[
                      const SizedBox(height: 10),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        alignment: WrapAlignment.center,
                        children: [
                          OutlinedButton.icon(
                            onPressed: () =>
                                _promptRenameGroup(context, conv.displayTitle),
                            icon: const Icon(Icons.edit_outlined, size: 14),
                            label: const Text('Rename'),
                          ),
                          OutlinedButton.icon(
                            onPressed: () =>
                                _promptGroupAvatar(context, conv.avatar ?? ''),
                            icon: const Icon(Icons.image_outlined, size: 14),
                            label: const Text('Avatar'),
                          ),
                        ],
                      ),
                    ],
                  ],
                ),
                const SizedBox(height: 18),
                _SectionHeader(
                  title: isGroup ? 'Members' : 'Participant',
                  count: controller.members.length,
                ),
                const SizedBox(height: 8),
                ...controller.members.map((AppUserBrief member) {
                  final bool isMe = member.id == controller.currentUserId;
                  return Container(
                    margin: const EdgeInsets.only(bottom: 6),
                    padding:
                        const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                    decoration: BoxDecoration(
                      color: card,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: border),
                    ),
                    child: Row(
                      children: [
                        _AvatarBadge(
                          name: member.displayName,
                          avatarUrl: member.avatar,
                          size: 32,
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                '${member.displayName}${isMe ? ' (you)' : ''}',
                                style: const TextStyle(
                                  fontWeight: FontWeight.w600,
                                  fontSize: 14,
                                ),
                                overflow: TextOverflow.ellipsis,
                              ),
                              Text(
                                '@${member.username}',
                                style: TextStyle(fontSize: 12, color: muted),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ],
                          ),
                        ),
                        if (member.role == 'admin')
                          Container(
                            padding: const EdgeInsets.symmetric(
                                horizontal: 7, vertical: 2),
                            decoration: BoxDecoration(
                              color: AppColors.violetGlow,
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(
                              'Admin',
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w700,
                                color: AppColors.violet,
                              ),
                            ),
                          ),
                        if (isAdmin && !isMe)
                          PopupMenuButton<String>(
                            icon: const Icon(Icons.more_vert, size: 16),
                            onSelected: (String action) async {
                              if (action == 'promote') {
                                await runMessageAction(
                                    context,
                                    () => controller.setMemberRole(
                                        member.id, 'admin'));
                              } else if (action == 'demote') {
                                await runMessageAction(
                                    context,
                                    () => controller.setMemberRole(
                                        member.id, 'member'));
                              } else if (action == 'remove') {
                                final bool ok = await showDestructiveConfirm(
                                  context,
                                  title: 'Remove member?',
                                  message:
                                      '${member.displayName} will be removed from this group.',
                                  confirmLabel: 'Remove',
                                );
                                if (ok && context.mounted) {
                                  await runMessageAction(
                                      context,
                                      () =>
                                          controller.removeMember(member.id));
                                }
                              }
                            },
                            itemBuilder: (_) => <PopupMenuEntry<String>>[
                              if (member.role != 'admin')
                                const PopupMenuItem<String>(
                                  value: 'promote',
                                  child: Text('Make admin'),
                                )
                              else
                                const PopupMenuItem<String>(
                                  value: 'demote',
                                  child: Text('Remove admin'),
                                ),
                              const PopupMenuItem<String>(
                                value: 'remove',
                                child: Text('Remove member'),
                              ),
                            ],
                          ),
                      ],
                    ),
                  );
                }),
                if (isAdmin) ...[
                  const SizedBox(height: 6),
                  OutlinedButton.icon(
                    onPressed: onAddMember,
                    icon: const Icon(Icons.person_add_outlined, size: 16),
                    label: const Text('Add member'),
                  ),
                ],
                if (!isGroup && conv.otherUser != null) ...[
                  const SizedBox(height: 12),
                  SizedBox(
                    width: double.infinity,
                    child: OutlinedButton.icon(
                      onPressed: () async {
                        final String otherId = conv.otherUser!.id;
                        if (isBlocked) {
                          final bool ok = await controller.unblockUser(otherId);
                          if (!ok && context.mounted) {
                            ScaffoldMessenger.of(context).showSnackBar(
                              SnackBar(content: Text(
                                  controller.error ?? 'Could not unblock this person.')),
                            );
                          }
                          return;
                        }
                        final bool confirmed = await showDestructiveConfirm(
                          context,
                          title: 'Block ${conv.otherUser!.displayName}?',
                          message:
                              "They won't be able to message, call, or add you, and you won't find each other in search.",
                          confirmLabel: 'Block',
                        );
                        if (!confirmed) return;
                        final bool ok = await controller.blockUser(otherId);
                        if (!ok && context.mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(content: Text(
                                controller.error ?? 'Could not block this person.')),
                          );
                        }
                      },
                      icon: Icon(
                        isBlocked
                            ? Icons.person_add_alt_1_outlined
                            : Icons.block,
                        size: 16,
                      ),
                      label: Text(isBlocked ? 'Unblock' : 'Block'),
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    isBlocked
                        ? "You can't message or call each other while blocked."
                        : 'Blocked people cannot message, call or find you.',
                    style: TextStyle(fontSize: 12, color: muted),
                  ),
                ],
                if (isGroup) ...[
                  const SizedBox(height: 18),
                  const _SectionHeader(title: 'Group invite'),
                  const SizedBox(height: 8),
                  if (conv.inviteCode != null && conv.inviteCode!.isNotEmpty)
                    Container(
                      padding: AppSpacing.all12,
                      decoration: BoxDecoration(
                        color: card,
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: border),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          SelectableText(
                            '${ApiClient.instance.baseUrl}/messages?invite=${conv.inviteCode}',
                            style: const TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          const SizedBox(height: 8),
                          Wrap(
                            spacing: 8,
                            runSpacing: 8,
                            children: [
                              OutlinedButton.icon(
                                onPressed: () {
                                  Clipboard.setData(ClipboardData(
                                    text:
                                        '${ApiClient.instance.baseUrl}/messages?invite=${conv.inviteCode}',
                                  ));
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    const SnackBar(
                                      content: Text('Invite link copied.'),
                                    ),
                                  );
                                },
                                icon: const Icon(Icons.copy, size: 14),
                                label: const Text('Copy link'),
                              ),
                              if (isAdmin)
                                OutlinedButton.icon(
                                  onPressed: () =>
                                      runMessageAction(context, controller.rotateInvite),
                                  icon: const Icon(Icons.refresh, size: 14),
                                  label: const Text('New link'),
                                ),
                            ],
                          ),
                        ],
                      ),
                    )
                  else if (isAdmin)
                    OutlinedButton.icon(
                      onPressed: () =>
                                      runMessageAction(context, controller.rotateInvite),
                      icon: const Icon(Icons.link, size: 16),
                      label: const Text('Create invite link'),
                    )
                  else
                    Text(
                      'Only group admins can share invite links.',
                      style: TextStyle(fontSize: 12, color: muted),
                    ),
                ],
                const SizedBox(height: 18),
                _SectionHeader(
                  title: 'Pinned messages',
                  count: controller.detailsPins.length,
                ),
                const SizedBox(height: 8),
                if (controller.detailsPins.isEmpty)
                  Text(
                    'No pinned messages yet.',
                    style: TextStyle(fontSize: 12, color: muted),
                  )
                else
                  ...controller.detailsPins.map((DirectMessageItem pin) {
                    return InkWell(
                      onTap: () => onJumpToMessage(pin.id),
                      borderRadius: BorderRadius.circular(10),
                      child: Container(
                        width: double.infinity,
                        margin: const EdgeInsets.only(bottom: 6),
                        padding: AppSpacing.all12,
                        decoration: BoxDecoration(
                          color: card,
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: border),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              pin.sender?.displayName ?? 'Member',
                              style: TextStyle(
                                fontWeight: FontWeight.w700,
                                fontSize: 12,
                                color: AppColors.goldLight,
                              ),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              pin.content.isNotEmpty
                                  ? pin.content
                                  : 'Attachment',
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 14),
                            ),
                          ],
                        ),
                      ),
                    );
                  }),
                const SizedBox(height: 18),
                _SectionHeader(
                  title: 'Shared media & files',
                  count: controller.detailsMedia.length,
                ),
                const SizedBox(height: 8),
                if (controller.detailsMedia.isEmpty)
                  Text(
                    'No shared media or files yet.',
                    style: TextStyle(fontSize: 12, color: muted),
                  ),
                if (images.isNotEmpty)
                  GridView.builder(
                    shrinkWrap: true,
                    physics: const NeverScrollableScrollPhysics(),
                    gridDelegate:
                        const SliverGridDelegateWithFixedCrossAxisCount(
                      crossAxisCount: 3,
                      crossAxisSpacing: 6,
                      mainAxisSpacing: 6,
                    ),
                    itemCount: images.length,
                    itemBuilder: (_, int i) {
                      final MessageAttachmentItem item = images[i];
                      final String fullUrl =
                          '${ApiClient.instance.baseUrl}${item.url}';
                      return InkWell(
                        onTap: () => onOpenLightbox(item),
                        borderRadius: BorderRadius.circular(8),
                        child: ClipRRect(
                          borderRadius: BorderRadius.circular(8),
                          child: Image.network(
                            fullUrl,
                            headers: ApiClient.instance.authHeaders,
                            fit: BoxFit.cover,
                            errorBuilder: (BuildContext _, Object __,
                                    StackTrace? ___) =>
                                Container(
                              color: card,
                              child: const Icon(Icons.broken_image_outlined),
                            ),
                          ),
                        ),
                      );
                    },
                  ),
                if (files.isNotEmpty) ...[
                  const SizedBox(height: 8),
                  ...files.map((MessageAttachmentItem file) {
                    final String fullUrl =
                        '${ApiClient.instance.baseUrl}${file.url}';
                    return Container(
                      margin: const EdgeInsets.only(bottom: 6),
                      decoration: BoxDecoration(
                        color: card,
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(color: border),
                      ),
                      child: ListTile(
                        dense: true,
                        leading: const Icon(Icons.insert_drive_file_outlined,
                            size: 18),
                        title: Text(
                          file.filename,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 14),
                        ),
                        subtitle: Text(
                          '${(file.sizeBytes / 1024).toStringAsFixed(1)} KB',
                          style: TextStyle(fontSize: 12, color: muted),
                        ),
                        onTap: () async {
                          final Uri? uri = Uri.tryParse(fullUrl);
                          if (uri != null) {
                            await launchUrl(uri,
                                mode: LaunchMode.externalApplication);
                          }
                        },
                      ),
                    );
                  }),
                ],
                if (isGroup) ...[
                  const SizedBox(height: 20),
                  AppButton(
                    label: 'Leave group',
                    icon: Icons.logout,
                    variant: AppButtonVariant.danger,
                    onPressed: () async {
                      final bool confirmed = await showDestructiveConfirm(
                        context,
                        title: 'Leave group?',
                        message:
                            'You will stop receiving messages from this group.',
                        confirmLabel: 'Leave',
                      );
                      if (confirmed) {
                        try {
                          await controller.leaveGroup();
                          onClose();
                        } catch (e) {
                          if (context.mounted) {
                            _showGroupError(
                              context,
                              e,
                              'Could not leave the group. Try again.',
                            );
                          }
                        }
                      }
                    },
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }

  void _showGroupError(BuildContext context, Object error, String fallback) {
    final String message =
        error is ApiException ? error.message : fallback;
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _promptRenameGroup(BuildContext context, String current) async {
    final TextEditingController input = TextEditingController(text: current);
    final String? next = await showDialog<String>(
      context: context,
      builder: (BuildContext ctx) => OwnedControllers(
        controllers: <TextEditingController>[input],
        child: AlertDialog(
          title: const Text('Rename group'),
          content: TextField(
            controller: input,
            maxLength: 64,
            decoration: const InputDecoration(labelText: 'Group name'),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancel'),
            ),
            ElevatedButton(
              onPressed: () => Navigator.pop(ctx, input.text.trim()),
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );
    if (next != null && next.isNotEmpty && next != current) {
      try {
        await controller.updateGroup(name: next);
      } catch (e) {
        if (context.mounted) {
          _showGroupError(
            context,
            e,
            'Could not rename the group. Try again.',
          );
        }
      }
    }
  }

  Future<void> _promptGroupAvatar(BuildContext context, String current) async {
    final TextEditingController input = TextEditingController(text: current);
    final String? next = await showDialog<String>(
      context: context,
      builder: (BuildContext ctx) => OwnedControllers(
        controllers: <TextEditingController>[input],
        child: AlertDialog(
          title: const Text('Group avatar URL'),
          content: TextField(
            controller: input,
            maxLength: 500,
            decoration: const InputDecoration(
              labelText: 'Image URL (https://...)',
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancel'),
            ),
            ElevatedButton(
              onPressed: () => Navigator.pop(ctx, input.text.trim()),
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );
    if (next != null && next != current) {
      try {
        await controller.updateGroup(avatar: next);
      } catch (e) {
        if (context.mounted) {
          _showGroupError(
            context,
            e,
            'Could not update the group avatar. Try again.',
          );
        }
      }
    }
  }
}

class _SectionHeader extends StatelessWidget {
  final String title;
  final int? count;

  const _SectionHeader({required this.title, this.count});

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Text(
          Formatters.sentence(title),
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w700,
            letterSpacing: 0.8,
            color: AppColors.textMuted,
          ),
        ),
        if (count != null) ...[
          const SizedBox(width: 6),
          Text(
            '$count',
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: AppColors.goldLight,
            ),
          ),
        ],
      ],
    );
  }
}

class _AvatarBadge extends StatelessWidget {
  final String name;
  final String? avatarUrl;
  final double size;

  const _AvatarBadge({
    required this.name,
    this.avatarUrl,
    this.size = 38,
  });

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

    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: AppColors.violetGlow,
        border: Border.all(
          color: AppColors.violet.withValues(alpha: 0.4),
        ),
      ),
      clipBehavior: Clip.antiAlias,
      child: hasImage
          ? Image.network(
              avatarUrl!,
              fit: BoxFit.cover,
              errorBuilder: (BuildContext _, Object __, StackTrace? ___) =>
                  Center(
                child: Text(
                  initials,
                  style: TextStyle(
                    fontWeight: FontWeight.w700,
                    fontSize: size * 0.36,
                    color: AppColors.goldLight,
                  ),
                ),
              ),
            )
          : Center(
              child: Text(
                initials,
                style: TextStyle(
                  fontWeight: FontWeight.w700,
                  fontSize: size * 0.36,
                  color: AppColors.goldLight,
                ),
              ),
            ),
    );
  }
}
