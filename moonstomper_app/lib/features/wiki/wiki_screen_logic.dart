import '../../models/wiki_model.dart';
import '../notifications/date_sort.dart';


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
