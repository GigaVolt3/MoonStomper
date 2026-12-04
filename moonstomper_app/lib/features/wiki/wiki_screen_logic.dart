import '../../models/wiki_model.dart';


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
