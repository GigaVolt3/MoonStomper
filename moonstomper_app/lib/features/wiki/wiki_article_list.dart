import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../models/wiki_model.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_card.dart';
import 'wiki_media_dialog.dart';
import '../../core/theme/app_typography.dart';
import '../../state/auth_controller.dart';

class WikiArticleList extends StatelessWidget {
  const WikiArticleList({
    super.key,
    required this.pages,
    required this.categories,
    required this.selectedCategory,
    required this.selectedPageSlug,
    required this.searchController,
    required this.isRemoteSearching,
    required this.onSearchChanged,
    required this.onClearSearch,
    required this.onCategorySelected,
    required this.onAddCategory,
    required this.onOpenPage,
    required this.onAuthor,
    this.isOffline = false,
  });

  final List<WikiPageModel> pages;
  final List<WikiCategoryModel> categories;
  final String? selectedCategory;
  final String? selectedPageSlug;
  final TextEditingController searchController;
  final bool isRemoteSearching;
  final ValueChanged<String> onSearchChanged;
  final VoidCallback onClearSearch;
  final ValueChanged<String?> onCategorySelected;
  final VoidCallback onAddCategory;
  final ValueChanged<WikiPageModel> onOpenPage;
  final VoidCallback onAuthor;
  final bool isOffline;

  @override
  Widget build(BuildContext context) {
    final bool isDark = Theme.of(context).brightness == Brightness.dark;
    final bool canAuthor = AuthController.instance.user != null;
    final Color accent = isDark ? AppColors.goldLight : AppColors.goldOnLight;
    final Color authorBg = isDark ? AppColors.gold : AppColors.goldOnLight;
    final Color authorFg = isDark ? Colors.black : Colors.white;
    final Color borderLight =
        isDark ? AppColors.darkBorderLight : AppColors.lightBorderLight;
    final Color textSecondary =
        isDark ? AppColors.textSecondaryDark : AppColors.textSecondaryLight;
    final Color textMuted =
        isDark ? AppColors.textMutedDark : AppColors.textMutedLight;
    final Color likeColor =
        isDark ? AppColors.crimson : AppColors.dangerOnLight;
    final Color textPrimary =
        isDark ? AppColors.textPrimaryDark : AppColors.textPrimaryLight;
    final Color chipSelectedBg = isDark ? AppColors.gold : AppColors.goldOnLight;
    final Color chipSelectedFg = isDark ? Colors.black : Colors.white;
    return Column(
      children: [

        Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 4),
          child: Row(
            children: [
              const Expanded(
                child: Text(
                  'Game Wiki',
                  style: TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w800,
                      letterSpacing: -0.3),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              if (canAuthor) ...[
                const SizedBox(width: 8),
                OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(
                    foregroundColor: accent,
                    side: BorderSide(color: borderLight),
                    padding:
                        AppSpacing.h10v4,
                    minimumSize: const Size(0, 30),
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  ),
                  icon: const Icon(Icons.perm_media_outlined, size: 14),
                  label: const Text('Media',
                      style:
                          TextStyle(fontSize: 11.5, fontWeight: FontWeight.bold)),
                  onPressed: isOffline
                      ? null
                      : () => showDialog(
                          context: context,
                          builder: (_) => const WikiMediaDialog()),
                ),
                const SizedBox(width: 8),
                FilledButton.icon(
                  style: FilledButton.styleFrom(
                    backgroundColor: authorBg,
                    foregroundColor: authorFg,
                    padding:
                        AppSpacing.h10v4,
                    minimumSize: const Size(0, 30),
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  ),
                  icon: const Icon(Icons.add, size: 14),
                  label: const Text('Author',
                      style:
                          TextStyle(fontSize: 11.5, fontWeight: FontWeight.bold)),
                  onPressed: isOffline ? null : onAuthor,
                ),
              ],
            ],
          ),
        ),


        Padding(
          padding: AppSpacing.all16,
          child: Column(
            children: [
              TextField(
                controller: searchController,
                decoration: InputDecoration(
                  hintText: 'Search wiki articles or tags...',
                  prefixIcon: const Icon(Icons.search, size: 20),
                  isDense: true,
                  contentPadding:
                      AppSpacing.h14v10,
                  suffixIcon: searchController.text.isNotEmpty
                      ? IconButton(
                          icon: const Icon(Icons.clear, size: 16),
                          onPressed: onClearSearch,
                        )
                      : isRemoteSearching
                          ? const SizedBox(
                              width: 20,
                              height: 20,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : null,
                ),
                onChanged: onSearchChanged,
              ),
              const SizedBox(height: 10),

              Wrap(
                spacing: 6,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  ChoiceChip(
                    label: Text('All',
                        style: TextStyle(
                            color: selectedCategory == null
                                ? chipSelectedFg
                                : textPrimary)),
                    selected: selectedCategory == null,
                    selectedColor: chipSelectedBg,
                    checkmarkColor: chipSelectedFg,
                    onSelected: (_) => onCategorySelected(null),
                  ),
                  ...categories.map((c) {
                    final bool isSelected = selectedCategory == c.name;
                    return ChoiceChip(
                      label: Text(c.name,
                          style: TextStyle(
                              color: isSelected ? chipSelectedFg : textPrimary)),
                      selected: isSelected,
                      selectedColor: chipSelectedBg,
                      checkmarkColor: chipSelectedFg,
                      onSelected: (_) =>
                          onCategorySelected(isSelected ? null : c.name),
                    );
                  }),
                  if (canAuthor)
                    InkWell(
                      onTap: onAddCategory,
                      borderRadius: BorderRadius.circular(16),
                      child: Container(
                        padding: AppSpacing.h8v4,
                        decoration: BoxDecoration(
                          border: Border.all(color: borderLight),
                          borderRadius: BorderRadius.circular(16),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(Icons.add, size: 12, color: accent),
                            const SizedBox(width: 4),
                            Text('New Cat',
                                style: TextStyle(fontSize: 11, color: accent)),
                          ],
                        ),
                      ),
                    ),
                ],
              ),
            ],
          ),
        ),
        const Divider(height: 1),


        Expanded(
          child: pages.isEmpty
              ? Center(
                  child: Text(
                    'No articles found matching filters.',
                    style: AppTypography.body13Secondary
                        .copyWith(color: textSecondary),
                  ),
                )
              : ListView.separated(
                  padding: AppSpacing.all12,
                  itemCount: pages.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 6),
                  itemBuilder: (context, idx) {
                    final WikiPageModel page = pages[idx];
                    final bool isSelected = selectedPageSlug == page.slug;

                    return AppCard(
                      padding: AppSpacing.all12,
                      borderColor: isSelected
                          ? (isDark ? AppColors.gold : AppColors.goldOnLight)
                          : null,
                      onTap: () => onOpenPage(page),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              AppBadge(
                                  label: page.category,
                                  variant: AppBadgeVariant.gold),
                              const Spacer(),
                              Text(
                                Formatters.timeAgo(page.updatedAt),
                                style: AppTypography.caption11Muted
                                    .copyWith(color: textMuted),
                              ),
                            ],
                          ),
                          const SizedBox(height: 8),
                          Text(
                            page.title,
                            style: AppTypography.label14SemiBold,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                          ),
                          const SizedBox(height: 6),
                          Row(
                            children: [
                              Icon(Icons.visibility_outlined,
                                  size: 13, color: textMuted),
                              const SizedBox(width: 4),
                              Text('${page.views}',
                                  style: AppTypography.caption11Muted
                                      .copyWith(color: textMuted)),
                              const SizedBox(width: 12),
                              Icon(Icons.favorite_outline,
                                  size: 13, color: likeColor),
                              const SizedBox(width: 4),
                              Text('${page.likes}',
                                  style: AppTypography.caption11Muted
                                      .copyWith(color: textMuted)),
                            ],
                          ),
                        ],
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }
}
