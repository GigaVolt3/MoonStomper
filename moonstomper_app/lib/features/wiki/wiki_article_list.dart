import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/utils/formatters.dart';
import '../../models/wiki_model.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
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
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [

        if (canAuthor)
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 4),
            child: Wrap(
              spacing: 8,
              runSpacing: 8,
              alignment: WrapAlignment.start,
              children: [
                AppButton(
                  label: 'Media',
                  icon: Icons.perm_media_outlined,
                  variant: AppButtonVariant.secondary,
                  onPressed: isOffline
                      ? null
                      : () => showDialog(
                          context: context,
                          builder: (_) => const WikiMediaDialog()),
                ),
                AppButton(
                  label: 'Write a guide',
                  icon: Icons.add,
                  variant: AppButtonVariant.primary,
                  onPressed: isOffline ? null : onAuthor,
                ),
                OutlinedButton.icon(
                  style: OutlinedButton.styleFrom(
                    foregroundColor: accent,
                    side: BorderSide(color: borderLight),
                    minimumSize: const Size(0, 48),
                  ),
                  icon: const Icon(Icons.add, size: 16),
                  label: const Text('New category',
                      style: TextStyle(fontSize: 14)),
                  onPressed: onAddCategory,
                ),
              ],
            ),
          ),


        Padding(
          padding: AppSpacing.all16,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              TextField(
                controller: searchController,
                decoration: InputDecoration(
                  hintText: 'Search guides',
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
                alignment: WrapAlignment.start,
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
                          SizedBox(
                            width: double.infinity,
                            child: Wrap(
                              alignment: WrapAlignment.spaceBetween,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              spacing: 8,
                              runSpacing: 4,
                              children: [
                                AppBadge(
                                    label: page.category,
                                    variant: AppBadgeVariant.gold),
                                Text(
                                  Formatters.timeAgo(page.updatedAt),
                                  style: AppTypography.caption11Muted
                                      .copyWith(color: textMuted),
                                ),
                              ],
                            ),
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
