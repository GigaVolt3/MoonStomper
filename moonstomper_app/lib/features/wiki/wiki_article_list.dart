import 'package:flutter/material.dart';
import '../../core/theme/app_colors.dart';
import '../../core/utils/formatters.dart';
import '../../models/wiki_model.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_card.dart';
import 'wiki_media_dialog.dart';

/// Left column of the wiki: header actions, search, category chips and the
/// article list.
///
/// PRJ-87 slice 5: widget tree moved verbatim from
/// _WikiScreenState._buildArticleList. The search controller and all
/// callbacks are passed in; the debounce timer and its cancel stay in the
/// owning State.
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

  @override
  Widget build(BuildContext context) {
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
              const SizedBox(width: 8),
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                  foregroundColor: AppColors.goldLight,
                  side: const BorderSide(color: AppColors.darkBorderLight),
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  minimumSize: const Size(0, 30),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                icon: const Icon(Icons.perm_media_outlined, size: 14),
                label: const Text('Media',
                    style:
                        TextStyle(fontSize: 11.5, fontWeight: FontWeight.bold)),
                onPressed: () => showDialog(
                    context: context, builder: (_) => const WikiMediaDialog()),
              ),
              const SizedBox(width: 8),
              FilledButton.icon(
                style: FilledButton.styleFrom(
                  backgroundColor: AppColors.gold,
                  foregroundColor: Colors.black,
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  minimumSize: const Size(0, 30),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                icon: const Icon(Icons.add, size: 14),
                label: const Text('Author',
                    style:
                        TextStyle(fontSize: 11.5, fontWeight: FontWeight.bold)),
                onPressed: onAuthor,
              ),
            ],
          ),
        ),


        Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            children: [
              TextField(
                controller: searchController,
                decoration: InputDecoration(
                  hintText: 'Search wiki articles or tags...',
                  prefixIcon: const Icon(Icons.search, size: 20),
                  isDense: true,
                  contentPadding:
                      const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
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

              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: [
                    ChoiceChip(
                      label: const Text('All'),
                      selected: selectedCategory == null,
                      onSelected: (_) => onCategorySelected(null),
                    ),
                    const SizedBox(width: 6),
                    ...categories.map((c) {
                      final bool isSelected = selectedCategory == c.name;
                      return Padding(
                        padding: const EdgeInsets.only(right: 6),
                        child: ChoiceChip(
                          label: Text(c.name),
                          selected: isSelected,
                          onSelected: (_) =>
                              onCategorySelected(isSelected ? null : c.name),
                        ),
                      );
                    }),
                    InkWell(
                      onTap: onAddCategory,
                      borderRadius: BorderRadius.circular(16),
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 8, vertical: 4),
                        decoration: BoxDecoration(
                          border: Border.all(color: AppColors.darkBorderLight),
                          borderRadius: BorderRadius.circular(16),
                        ),
                        child: const Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(Icons.add,
                                size: 12, color: AppColors.goldLight),
                            SizedBox(width: 4),
                            Text('New Cat',
                                style: TextStyle(
                                    fontSize: 11, color: AppColors.goldLight)),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        const Divider(height: 1),


        Expanded(
          child: pages.isEmpty
              ? const Center(
                  child: Text(
                    'No articles found matching filters.',
                    style: TextStyle(
                        color: AppColors.textSecondaryDark, fontSize: 13),
                  ),
                )
              : ListView.separated(
                  padding: const EdgeInsets.all(12),
                  itemCount: pages.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 6),
                  itemBuilder: (context, idx) {
                    final WikiPageModel page = pages[idx];
                    final bool isSelected = selectedPageSlug == page.slug;

                    return AppCard(
                      padding: const EdgeInsets.all(12),
                      borderColor: isSelected ? AppColors.gold : null,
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
                                style: const TextStyle(
                                    fontSize: 11,
                                    color: AppColors.textMutedDark),
                              ),
                            ],
                          ),
                          const SizedBox(height: 8),
                          Text(
                            page.title,
                            style: const TextStyle(
                                fontWeight: FontWeight.w600, fontSize: 14),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                          ),
                          const SizedBox(height: 6),
                          Row(
                            children: [
                              const Icon(Icons.visibility_outlined,
                                  size: 13, color: AppColors.textMutedDark),
                              const SizedBox(width: 4),
                              Text('${page.views}',
                                  style: const TextStyle(
                                      fontSize: 11,
                                      color: AppColors.textMutedDark)),
                              const SizedBox(width: 12),
                              const Icon(Icons.favorite_outline,
                                  size: 13, color: AppColors.crimson),
                              const SizedBox(width: 4),
                              Text('${page.likes}',
                                  style: const TextStyle(
                                      fontSize: 11,
                                      color: AppColors.textMutedDark)),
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
