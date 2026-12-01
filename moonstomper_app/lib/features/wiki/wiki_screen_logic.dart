import '../../models/wiki_model.dart';

// Search and filter helpers for the wiki screen.
//
// PRJ-87 slice 5: pure derivation moved verbatim from the build method of
// _WikiScreenState. Matching rules are unchanged.

/// Applies the active remote results, category filter and search query.
List<WikiPageModel> filterWikiPages({
  required List<WikiPageModel> pages,
  required List<WikiPageModel> remoteSearchResults,
  required String? selectedCategory,
  required String query,
}) {
  final List<WikiPageModel> searchSource =
      remoteSearchResults.isNotEmpty ? remoteSearchResults : pages;
  return searchSource.where((p) {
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
}
