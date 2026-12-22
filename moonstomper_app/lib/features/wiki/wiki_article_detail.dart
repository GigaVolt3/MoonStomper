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
import '../../core/theme/app_typography.dart';

String wikiLikeLabel(int likes) =>
    likes == 1 ? '1 like' : '$likes likes';

String _sentenceLabel(String value) {
  final String t = value.replaceAll('-', ' ').trim();
  if (t.isEmpty) return t;
  return t[0].toUpperCase() + t.substring(1).toLowerCase();
}

String _historyExcerpt(WikiPageModel page) {
  for (final dynamic block in page.contentBlocks) {
    final Map<String, dynamic> data =
        (block.data as Map).cast<String, dynamic>();
    for (final String key in <String>['text', 'name', 'title', 'label', 'content']) {
      final String value =
          (data[key] ?? '').toString().replaceAll(RegExp(r'\s+'), ' ').trim();
      if (value.isNotEmpty) return value;
    }
  }
  return page.content.replaceAll(RegExp(r'\s+'), ' ').trim();
}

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
    this.isOffline = false,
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
  final bool isOffline;

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final Color textPrimary =
        isDark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
    final Color textSecondary =
        isDark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;
    final Color textMuted =
        isDark ? AppColors.textMutedDark : AppColors.textMutedLight;
    final Color accent = isDark ? AppColors.goldLight : AppColors.goldOnLight;
    final Color info = isDark ? AppColors.azure : AppColors.infoOnLight;
    final Color likeColor =
        isDark ? AppColors.crimson : AppColors.dangerOnLight;
    return SingleChildScrollView(
      padding: EdgeInsets.all(
          MediaQuery.sizeOf(context).width < 600 ? 16 : 24),
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 820),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (showBackButton) ...[
                Align(
                  alignment: Alignment.centerLeft,
                  child: IconButton(
                    icon: const Icon(Icons.arrow_back),
                    padding: EdgeInsets.zero,
                    constraints:
                        const BoxConstraints(minWidth: 48, minHeight: 48),
                    visualDensity: VisualDensity.compact,
                    onPressed: onBack,
                  ),
                ),
                const SizedBox(height: 2),
              ],
              Wrap(
                spacing: 6,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  AppBadge(
                      label: page.category, variant: AppBadgeVariant.gold),
                  if (page.status == 'draft')
                    const AppBadge(
                        label: 'Draft', variant: AppBadgeVariant.muted),
                  if (page.isPinned)
                    const AppBadge(
                        label: 'Pinned', variant: AppBadgeVariant.gold),
                  if (page.lastVerifiedAt != null)
                    const AppBadge(
                        label: 'Verified', variant: AppBadgeVariant.jade),
                  if (page.needsUpdate)
                    const AppBadge(
                        label: 'Needs update',
                        variant: AppBadgeVariant.crimson),
                  if (page.locked)
                    const AppBadge(
                        label: 'Locked', variant: AppBadgeVariant.azure),
                  if (page.pageType.isNotEmpty &&
                      page.pageType != 'standard' &&
                      page.pageType != 'guide')
                    AppBadge(
                        label: _sentenceLabel(page.pageType),
                        variant: AppBadgeVariant.gold),
                  if (page.version > 0)
                    AppBadge(
                        label: 'v${page.version}',
                        variant: AppBadgeVariant.azure),
                ],
              ),
              const SizedBox(height: 8),
              Builder(
                builder: (context) {
                  final bool isAdmin =
                      AuthController.instance.user?.isAdmin ?? false;
                  final bool signedIn =
                      AuthController.instance.user != null;
                  final bool isAuthor = signedIn &&
                      AuthController.instance.user!.userId.isNotEmpty &&
                      AuthController.instance.user!.userId == page.createdBy;
                  final bool canManage = isAdmin || isAuthor;
                  final bool canEditDirectly = signedIn &&
                      (!page.locked || isAdmin);

                  void openHistory() {
                    showDialog(
                      context: context,
                      builder: (_) => WikiHistoryDialog(
                        pageId: page.id.isNotEmpty ? page.id : page.slug,
                        pageTitle: page.title,
                        currentVersion: page.version,
                        currentExcerpt: _historyExcerpt(page),
                        onRollback: onRefreshWiki,
                      ),
                    );
                  }

                  return Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    alignment: WrapAlignment.start,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      TextButton.icon(
                        style: TextButton.styleFrom(
                            minimumSize: const Size(0, 48)),
                        icon: Icon(Icons.favorite, size: 16, color: likeColor),
                        label: Text(wikiLikeLabel(page.likes),
                            style: AppTypography.caption12Crimson
                                .copyWith(color: likeColor)),
                        onPressed: isOffline ? null : () => onToggleLike(page),
                      ),
                      IconButton(
                        icon: Icon(
                          bookmarkedSlugs.contains(page.slug)
                              ? Icons.bookmark
                              : Icons.bookmark_border,
                          color: accent,
                        ),
                        tooltip: bookmarkedSlugs.contains(page.slug)
                            ? 'Remove bookmark'
                            : 'Bookmark article',
                        onPressed: () => onToggleBookmark(page),
                      ),
                      if (canEditDirectly)
                        TextButton.icon(
                          style: TextButton.styleFrom(
                              minimumSize: const Size(0, 48)),
                          icon: Icon(Icons.edit_note, size: 18, color: accent),
                          label: Text('Edit',
                              style: TextStyle(
                                  color: accent,
                                  fontSize: 14,
                                  fontWeight: FontWeight.bold)),
                          onPressed: isOffline ? null : () => onEdit(page),
                        )
                      else if (signedIn)
                        TextButton.icon(
                          style: TextButton.styleFrom(
                              minimumSize: const Size(0, 48)),
                          icon: Icon(Icons.rate_review, size: 16, color: info),
                          label: Text('Suggest an edit',
                              style: TextStyle(color: info, fontSize: 14)),
                          onPressed:
                              isOffline ? null : () => onSuggestEdit(page),
                        ),
                      PopupMenuButton<String>(
                        tooltip: 'More',
                        onSelected: (String value) {
                          switch (value) {
                            case 'history':
                              openHistory();
                              break;
                            case 'verify':
                              onVerify(page);
                              break;
                            case 'pin':
                              onTogglePin(page);
                              break;
                            case 'lock':
                              onToggleLock(page);
                              break;
                            case 'publish':
                              onTogglePublish(page);
                              break;
                            case 'delete':
                              onDeleteGuide(page);
                              break;
                          }
                        },
                        itemBuilder: (BuildContext menuContext) =>
                            <PopupMenuEntry<String>>[
                          PopupMenuItem<String>(
                            value: 'history',
                            child: Text('History (v${page.version})'),
                          ),
                          if (isAdmin)
                            PopupMenuItem<String>(
                              value: 'verify',
                              enabled: !isOffline,
                              child: const Text('Verify'),
                            ),
                          if (isAdmin)
                            PopupMenuItem<String>(
                              value: 'pin',
                              enabled: !isOffline,
                              child: Text(page.isPinned ? 'Unpin' : 'Pin'),
                            ),
                          if (isAdmin)
                            PopupMenuItem<String>(
                              value: 'lock',
                              enabled: !isOffline,
                              child:
                                  Text(page.locked ? 'Unlock' : 'Lock'),
                            ),
                          if (canManage)
                            PopupMenuItem<String>(
                              value: 'publish',
                              enabled: !isOffline,
                              child: Text(page.status == 'published'
                                  ? 'Unpublish'
                                  : 'Publish'),
                            ),
                          if (canManage)
                            PopupMenuItem<String>(
                              value: 'delete',
                              enabled: !isOffline,
                              child: const Text('Delete'),
                            ),
                        ],
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(minHeight: 48),
                          child: Padding(
                            padding:
                                const EdgeInsets.symmetric(horizontal: 8),
                            child: Center(
                              widthFactor: 1,
                              child: const Row(
                                mainAxisSize: MainAxisSize.min,
                                crossAxisAlignment: CrossAxisAlignment.center,
                                children: <Widget>[
                                  Icon(Icons.more_horiz),
                                  SizedBox(width: 4),
                                  Text('More'),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                    ],
                  );
                },
              ),
              const SizedBox(height: 12),
              Text(
                page.title,
                style: const TextStyle(
                    fontSize: 24,
                    fontWeight: FontWeight.w700,
                    letterSpacing: -0.4),
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 6,
                runSpacing: 4,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Icon(Icons.person_outline,
                      size: 14, color: textSecondary),
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 200),
                    child: Text(
                      page.authorName,
                      style: AppTypography.body13Secondary
                          .copyWith(color: textSecondary),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Icon(Icons.calendar_today,
                      size: 14, color: textSecondary),
                  Text(
                    'Updated ${Formatters.timeAgo(page.updatedAt)}',
                    style: AppTypography.body13Secondary
                        .copyWith(color: textSecondary),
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
                const Text('Tags',
                    style:
                        AppTypography.label13SemiBold),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: page.tags
                      .map((t) => Chip(
                          label: Text(t, style: AppTypography.caption11)))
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
                        const Text('Related pages',
                            style: AppTypography.heading16Bold),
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
                                      style: AppTypography.label13SemiBold,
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
                  Icon(Icons.forum_outlined,
                      size: 20, color: AppColors.gold),
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 360),
                    child: Text(
                      'Comments (${comments.length})',
                      style: AppTypography.heading18Bold,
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
                          'Write a comment...',
                      maxLines: 3,
                    ),
                    const SizedBox(height: 10),
                    Align(
                      alignment: Alignment.centerRight,
                      child: AppButton(
                        label: 'Post comment',
                        icon: Icons.send,
                        onPressed: isOffline ? null : onPostComment,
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
                Padding(
                  padding: AppSpacing.all24,
                  child: Center(
                    child: Text(
                        'No comments yet. Be the first to comment.',
                        style: AppTypography.body13Secondary
                            .copyWith(color: textSecondary)),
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
                                  backgroundColor: isDark
                                      ? AppColors.darkSurface
                                      : AppColors.lightCardHover,
                                  child: Text(
                                    c.username.isNotEmpty
                                        ? c.username[0].toUpperCase()
                                        : 'W',
                                    style: AppTypography.caption11,
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: Text(
                                    c.username,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: const TextStyle(
                                        fontWeight: FontWeight.bold,
                                        fontSize: 14),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Text(Formatters.timeAgo(c.createdAt),
                                    style: AppTypography.caption11Muted
                                        .copyWith(color: textMuted)),
                                if (c.userId ==
                                        AuthController.instance.user?.userId ||
                                    (AuthController.instance.user?.isAdmin ??
                                        false)) ...[
                                  const SizedBox(width: 2),
                                  IconButton(
                                    icon: Icon(Icons.delete_outline,
                                        size: 16, color: likeColor),
                                    padding: EdgeInsets.zero,
                                    constraints: const BoxConstraints(
                                        minWidth: 32, minHeight: 32),
                                    visualDensity: VisualDensity.compact,
                                    onPressed:
                                        isOffline ? null : () => onDeleteComment(c.id),
                                  ),
                                ],
                              ],
                            ),
                            const SizedBox(height: 8),
                            MarkdownViewer(
                              markdown: c.content,
                              baseStyle: TextStyle(
                                  fontSize: 14,
                                  height: 1.4,
                                  color: textPrimary),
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
