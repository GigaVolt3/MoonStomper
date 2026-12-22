import '../../models/wiki_model.dart';
import '../notifications/date_sort.dart';


WikiPageModel? findWikiPageBySlug(List<WikiPageModel> pages, String? slug) {
  if (slug == null || slug.isEmpty) return null;
  for (final WikiPageModel page in pages) {
    if (page.slug == slug) return page;
  }
  return null;
}

/// Which guide to open after loading. On phones nothing opens unless a slug
/// was requested; an unknown requested slug opens nothing (not found).
WikiPageModel? pickInitialWikiPage({
  required List<WikiPageModel> pages,
  required String? initialSlug,
  required bool isPhone,
}) {
  if (pages.isEmpty) return null;
  if (initialSlug != null && initialSlug.isNotEmpty) {
    return findWikiPageBySlug(pages, initialSlug);
  }
  if (isPhone) return null;
  return pages.first;
}

bool isUnknownWikiSlug(List<WikiPageModel> pages, String? slug) {
  if (slug == null || slug.isEmpty) return false;
  return findWikiPageBySlug(pages, slug) == null;
}

List<WikiPageModel> filterWikiPages({
  required List<WikiPageModel> pages,
  required List<WikiPageModel> remoteSearchResults,
  required String? selectedCategory,
  required String query,
}) {
  final List<WikiPageModel> searchSource =
      remoteSearchResults.isNotEmpty ? remoteSearchResults : pages;
  final List<WikiPageModel> filtered = searchSource.where((p) {
    if (selectedCategory != null && p.category != selectedCategory) {
      return false;
    }
    if (query.isNotEmpty) {
      return p.title.toLowerCase().contains(query) ||
          p.category.toLowerCase().contains(query) ||
          p.tags.any((t) => t.toLowerCase().contains(query));
    }
    return true;
  }).toList();
  return sortByDateDesc<WikiPageModel>(
    filtered,
    date: (WikiPageModel p) => p.updatedAt,
    id: (WikiPageModel p) => p.id.isNotEmpty ? p.id : p.slug,
  );
}
