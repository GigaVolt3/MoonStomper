import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../models/wiki_model.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_text_field.dart';
import '../../widgets/markdown_viewer.dart';
import 'wiki_block_renderer.dart';
import 'wiki_discovery.dart';
import 'wiki_history_dialog.dart';

/// Right side of the wiki: article content, management actions, related pages
/// and discussions.
///
/// PRJ-87 slice 5: widget tree moved verbatim from
/// _WikiScreenState._buildArticleDetail. Data, controllers and callbacks are
/// passed in; every API call stays in the owning State. Auth gates
/// (admin/author manage buttons, comment deletion) are evaluated here with
/// the same AuthController expressions as before.
class WikiArticleDetail extends StatelessWidget {
  const WikiArticleDetail({
    super.key,
    required this.page,
    required this.showBackButton,
    required this.bookmarkedSlugs,
    required this.comments,
    required this.isLoadingComments,
    required this.commentController,
    required this.pages,
    required this.onBack,
    required this.onToggleLike,
    required this.onToggleBookmark,
    required this.onSuggestEdit,
    required this.onVerify,
    required this.onTogglePin,
    required this.onToggleLock,
    required this.onTogglePublish,
    required this.onDeleteGuide,
    required this.onEdit,
    required this.onOpenPage,
    required this.onPostComment,
    required this.onDeleteComment,
    required this.onRefreshWiki,
  });

  final WikiPageModel page;
  final bool showBackButton;
  final Set<String> bookmarkedSlugs;
  final List<WikiCommentModel> comments;
  final bool isLoadingComments;
  final TextEditingController commentController;
  final List<WikiPageModel> pages;
  final VoidCallback onBack;
  final ValueChanged<WikiPageModel> onToggleLike;
  final ValueChanged<WikiPageModel> onToggleBookmark;
  final ValueChanged<WikiPageModel> onSuggestEdit;
  final ValueChanged<WikiPageModel> onVerify;
  final ValueChanged<WikiPageModel> onTogglePin;
  final ValueChanged<WikiPageModel> onToggleLock;
  final ValueChanged<WikiPageModel> onTogglePublish;
  final ValueChanged<WikiPageModel> onDeleteGuide;
  final ValueChanged<WikiPageModel> onEdit;
  final ValueChanged<WikiPageModel> onOpenPage;
  final VoidCallback onPostComment;
  final ValueChanged<String> onDeleteComment;
  final Future<void> Function() onRefreshWiki;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(28),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 820),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (showBackButton) ...[
                IconButton(
                  icon: const Icon(Icons.arrow_back),
                  onPressed: onBack,
                ),
                const SizedBox(height: 10),
              ],
              Wrap(
                spacing: 6,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  AppBadge(
                      label: page.category.toUpperCase(),
                      variant: AppBadgeVariant.gold),
                  if (page.status == 'draft') ...[
                    const AppBadge(
                        label: 'DRAFT', variant: AppBadgeVariant.muted),
                  ],
                  if (page.isPinned) ...[
                    const AppBadge(
                        label: 'PINNED', variant: AppBadgeVariant.gold),
                  ],
                  if (page.lastVerifiedAt != null) ...[
                    const AppBadge(
                        label: 'VERIFIED', variant: AppBadgeVariant.jade),
                  ],
                  if (page.needsUpdate) ...[
                    const AppBadge(
                        label: 'NEEDS UPDATE',
                        variant: AppBadgeVariant.crimson),
                  ],
                  if (page.locked) ...[
                    const AppBadge(
                        label: 'LOCKED', variant: AppBadgeVariant.azure),
                  ],
                  if (page.pageType.isNotEmpty &&
                      page.pageType != 'standard' &&
                      page.pageType != 'guide') ...[
                    AppBadge(
                        label: page.pageType.replaceAll('-', ' ').toUpperCase(),
                        variant: AppBadgeVariant.gold),
                  ],
                  if (page.version > 0) ...[
                    AppBadge(
                        label: 'v${page.version}',
                        variant: AppBadgeVariant.azure),
                  ],
                  TextButton.icon(
                    icon: const Icon(Icons.history,
                        size: 16, color: AppColors.azure),
                    label: Text('History (v${page.version})',
                        style: const TextStyle(
                            color: AppColors.azure, fontSize: 12)),
                    onPressed: () {
                      showDialog(
                        context: context,
                        builder: (_) => WikiHistoryDialog(
                          pageId: page.id.isNotEmpty ? page.id : page.slug,
                          pageTitle: page.title,
                          currentVersion: page.version,
                          onRollback: onRefreshWiki,
                        ),
                      );
                    },
                  ),
                  if (!page.locked ||
                      (AuthController.instance.user?.isAdmin ?? false))
                    TextButton.icon(
                      icon: const Icon(Icons.edit_note,
                          size: 18, color: AppColors.goldLight),
                      label: const Text('Edit Guide',
                          style: TextStyle(
                              color: AppColors.goldLight,
                              fontSize: 12.5,
                              fontWeight: FontWeight.bold)),
                      onPressed: () => onEdit(page),
                    ),
                  TextButton.icon(
                    icon: const Icon(Icons.favorite,
                        size: 16, color: AppColors.crimson),
                    label: Text('${page.likes} Likes',
                        style: const TextStyle(
                            color: AppColors.crimson, fontSize: 12)),
                    onPressed: () => onToggleLike(page),
                  ),
                  IconButton(
                    icon: Icon(
                      bookmarkedSlugs.contains(page.slug)
                          ? Icons.bookmark
                          : Icons.bookmark_border,
                      size: 17,
                      color: AppColors.goldLight,
                    ),
                    tooltip: bookmarkedSlugs.contains(page.slug)
                        ? 'Remove bookmark'
                        : 'Bookmark article',
                    onPressed: () => onToggleBookmark(page),
                  ),
                  if (AuthController.instance.user != null)
                    TextButton.icon(
                      icon: const Icon(Icons.rate_review,
                          size: 16, color: AppColors.azure),
                      label: const Text('Suggest Edit',
                          style: TextStyle(color: AppColors.azure, fontSize: 12)),
                      onPressed: () => onSuggestEdit(page),
                    ),
                ],
              ),
              Builder(
                builder: (context) {
                  final bool isAdmin =
                      AuthController.instance.user?.isAdmin ?? false;
                  final bool isAuthor = AuthController.instance.user != null &&
                      AuthController.instance.user!.userId.isNotEmpty &&
                      AuthController.instance.user!.userId == page.createdBy;
                  final bool canManage = isAdmin || isAuthor;

                  if (!canManage) return const SizedBox.shrink();

                  return Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        if (isAdmin)
                          AppButton(
                            label: 'Verify Guide',
                            icon: Icons.verified,
                            variant: AppButtonVariant.primary,
                            onPressed: () => onVerify(page),
                          ),
                        if (isAdmin)
                          AppButton(
                            label: page.isPinned ? 'Unpin' : 'Pin Guide',
                            icon: Icons.push_pin,
                            variant: AppButtonVariant.secondary,
                            onPressed: () => onTogglePin(page),
                          ),
                        if (isAdmin)
                          AppButton(
                            label: page.locked ? 'Unlock' : 'Lock Guide',
                            icon: Icons.lock,
                            variant: AppButtonVariant.secondary,
                            onPressed: () => onToggleLock(page),
                          ),
                        AppButton(
                          label: page.status == 'published'
                              ? 'Unpublish (Draft)'
                              : 'Publish',
                          icon: page.status == 'published'
                              ? Icons.unpublished_outlined
                              : Icons.public,
                          variant: AppButtonVariant.secondary,
                          onPressed: () => onTogglePublish(page),
                        ),
                        AppButton(
                          label: 'Delete Guide',
                          icon: Icons.delete_outline,
                          variant: AppButtonVariant.danger,
                          onPressed: () => onDeleteGuide(page),
                        ),
                      ],
                    ),
                  );
                },
              ),
              const SizedBox(height: 12),
              Text(
                page.title,
                style: const TextStyle(
                    fontSize: 26,
                    fontWeight: FontWeight.w700,
                    letterSpacing: -0.4),
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 6,
                runSpacing: 4,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  const Icon(Icons.person_outline,
                      size: 14, color: AppColors.textSecondaryDark),
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 200),
                    child: Text(
                      page.authorName,
                      style: const TextStyle(
                          fontSize: 13, color: AppColors.textSecondaryDark),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  const SizedBox(width: 8),
                  const Icon(Icons.calendar_today,
                      size: 14, color: AppColors.textSecondaryDark),
                  Text(
                    'Updated ${Formatters.timeAgo(page.updatedAt)}',
                    style: const TextStyle(
                        fontSize: 13, color: AppColors.textSecondaryDark),
                  ),
                ],
              ),
              const SizedBox(height: 20),
              const Divider(),
              const SizedBox(height: 20),


              if (page.contentBlocks.isNotEmpty)
                WikiBlockRenderer(blocks: page.contentBlocks)
              else
                MarkdownViewer(
                  markdown: page.content.isNotEmpty
                      ? page.content
                      : 'This article is currently an overview guide. Review mechanics, weapon rotations, and boss phase counters in-game.',
                ),

              if (page.tags.isNotEmpty) ...[
                const SizedBox(height: 32),
                const Text('Tags & Keywords:',
                    style:
                        TextStyle(fontWeight: FontWeight.w600, fontSize: 13)),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: page.tags
                      .map((t) => Chip(
                          label: Text(t, style: const TextStyle(fontSize: 11))))
                      .toList(),
                ),
              ],


              Builder(
                builder: (BuildContext context) {
                  final List<WikiPageModel> related =
                      WikiDiscovery.relatedPages(page, pages);
                  if (related.isEmpty) return const SizedBox.shrink();
                  return Padding(
                    padding: const EdgeInsets.only(top: 28),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        const Text('Related Pages',
                            style: TextStyle(
                                fontSize: 16, fontWeight: FontWeight.bold)),
                        const SizedBox(height: 10),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: related.map((WikiPageModel item) {
                            return SizedBox(
                              width: 220,
                              child: AppCard(
                                onTap: () => onOpenPage(item),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: <Widget>[
                                    Text(
                                      item.title,
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: const TextStyle(
                                          fontWeight: FontWeight.w600,
                                          fontSize: 13),
                                    ),
                                    const SizedBox(height: 4),
                                    Text(
                                      item.category,
                                      style: Theme.of(context)
                                          .textTheme
                                          .bodySmall,
                                    ),
                                  ],
                                ),
                              ),
                            );
                          }).toList(),
                        ),
                      ],
                    ),
                  );
                },
              ),


              const SizedBox(height: 36),
              const Divider(),
              const SizedBox(height: 20),
              Wrap(
                spacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  const Icon(Icons.forum_outlined,
                      size: 20, color: AppColors.gold),
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 360),
                    child: Text(
                      'Discussions & Scholar Notes (${comments.length})',
                      style: const TextStyle(
                          fontSize: 18, fontWeight: FontWeight.bold),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 14),
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    AppTextField(
                      label: 'Comment',
                      controller: commentController,
                      hint:
                          'Share combat advice, build synergies, or corrections...',
                      maxLines: 3,
                    ),
                    const SizedBox(height: 10),
                    Align(
                      alignment: Alignment.centerRight,
                      child: AppButton(
                        label: 'Post Note',
                        icon: Icons.send,
                        onPressed: onPostComment,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              if (isLoadingComments)
                const Center(
                    child: Padding(
                        padding: AppSpacing.all16,
                        child: CircularProgressIndicator(strokeWidth: 2)))
              else if (comments.isEmpty)
                const Padding(
                  padding: AppSpacing.all24,
                  child: Center(
                    child: Text(
                        'No notes yet. Be the first wanderer to comment on this guide!',
                        style: TextStyle(
                            color: AppColors.textSecondaryDark, fontSize: 13)),
                  ),
                )
              else
                ...comments.map((c) => Padding(
                      padding: AppSpacing.bottom10,
                      child: AppCard(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                CircleAvatar(
                                  radius: 12,
                                  backgroundColor: AppColors.darkSurface,
                                  child: Text(
                                    c.username.isNotEmpty
                                        ? c.username[0].toUpperCase()
                                        : 'W',
                                    style: const TextStyle(fontSize: 11),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Text(c.username,
                                    style: const TextStyle(
                                        fontWeight: FontWeight.bold,
                                        fontSize: 13)),
                                const Spacer(),
                                Text(Formatters.timeAgo(c.createdAt),
                                    style: const TextStyle(
                                        fontSize: 11,
                                        color: AppColors.textMutedDark)),
                                if (c.userId ==
                                        AuthController.instance.user?.userId ||
                                    (AuthController.instance.user?.isAdmin ??
                                        false)) ...[
                                  const SizedBox(width: 6),
                                  IconButton(
                                    icon: const Icon(Icons.delete_outline,
                                        size: 16, color: AppColors.crimson),
                                    onPressed: () => onDeleteComment(c.id),
                                  ),
                                ],
                              ],
                            ),
                            const SizedBox(height: 8),
                            MarkdownViewer(
                              markdown: c.content,
                              baseStyle: const TextStyle(
                                  fontSize: 13,
                                  height: 1.4,
                                  color: AppColors.textPrimaryDark),
                            ),
                          ],
                        ),
                      ),
                    )),
            ],
          ),
        ),
      ),
    );
  }
}
