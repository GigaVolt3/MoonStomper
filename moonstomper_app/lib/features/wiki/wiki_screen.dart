import 'dart:async';

import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/utils/formatters.dart';
import '../../core/utils/responsive.dart';
import '../../core/storage/local_storage.dart';
import '../../models/wiki_model.dart';
import '../../state/auth_controller.dart';
import '../../widgets/app_badge.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_card.dart';
import '../../widgets/app_text_field.dart';
import '../../widgets/empty_state.dart';
import '../../widgets/markdown_viewer.dart';
import '../../widgets/skeleton_loader.dart';
import 'wiki_block_editor_dialog.dart';
import 'wiki_block_renderer.dart';
import 'wiki_history_dialog.dart';
import 'wiki_media_dialog.dart';
import 'wiki_discovery.dart';

class WikiScreen extends StatefulWidget {
  const WikiScreen({super.key});

  @override
  State<WikiScreen> createState() => _WikiScreenState();
}

class _WikiScreenState extends State<WikiScreen> {
  final TextEditingController _searchController = TextEditingController();
  final TextEditingController _commentController = TextEditingController();
  final TextEditingController _suggestContentController =
      TextEditingController();
  final TextEditingController _suggestReasonController =
      TextEditingController();
  Timer? _searchDebounce;
  List<WikiPageModel> _remoteSearchResults = <WikiPageModel>[];
  bool _isRemoteSearching = false;
  final Set<String> _bookmarkedSlugs = <String>{};
  List<WikiPageModel> _pages = <WikiPageModel>[];
  List<WikiCategoryModel> _categories = <WikiCategoryModel>[];
  List<WikiCommentModel> _comments = <WikiCommentModel>[];
  String? _selectedCategory;
  WikiPageModel? _selectedPage;

  bool _isLoading = true;
  bool _isLoadingComments = false;
  String? _errorMessage;

  static final List<WikiPageModel> _defaultStarterPages = <WikiPageModel>[
    const WikiPageModel(
      slug: 'combat-mastery-basics',
      title: 'Combat Mastery & Deflection Timing',
      category: 'Combat Guides',
      content: '''# Wuxia Combat Mastery & Deflection Timing

In **Where Winds Meet**, martial combat balances fluid offense with precise defensive parries and posture breaks.

### Key Principles:
1. **Deflection (Parry)**: Tapping your block at the precise instant of an incoming strike causes zero vitality loss and staggers the assailant.
2. **Qi & Posture Gauge**: Enemies boast internal Qi armor. Breaking their posture gauge triggers lethal execution strikes (*Fatality Arts*).
3. **Weapon Swapping**: Transition seamlessly between primary Sword and secondary Spear or Dual Blades mid-combo to cancel animations.

> *Tip: Golden flash visual cues indicate unblockable strikes that must be evaded using Qinggong rather than parried.*''',
      authorName: 'Grandmaster Wuxia',
      views: 1420,
      likes: 388,
      tags: <String>['combat', 'parry', 'stamina', 'wuxia'],
    ),
    const WikiPageModel(
      slug: 'qinggong-rooftop-traversal',
      title: 'Qinggong Rooftop & Water Traversal',
      category: 'Exploration',
      content: '''# Qinggong Rooftop & Water Traversal

Master the art of weightless movement across ancient Bianjing and rugged mountainous terrain.

### Navigation Techniques:
- **Water Skimming**: Sprint across water surfaces without sinking by maintaining forward momentum.
- **Wall Climbing & Ridge Vaulting**: Run vertically up palace walls and push off decorative eaves.
- **Aerial Gliding**: Deploy your wuxia parasol or sash to glide across grand chasms and gorges.

Combine Qinggong sprint with rope darts to ascend sheer cliff faces in seconds.''',
      authorName: 'Wind Walker',
      views: 980,
      likes: 215,
      tags: <String>['qinggong', 'movement', 'traversal'],
    ),
    const WikiPageModel(
      slug: 'five-dynasties-jianghu-sects',
      title: 'Five Dynasties Jianghu Sects',
      category: 'Lore & Sects',
      content: '''# The Great Jianghu Sects

During the turbulent Five Dynasties and Ten Kingdoms era, multiple martial clans vie for dominance and political influence.

### Prominent Sects:
- **Nine Mortal Ways**: Practitioners of versatile blade arts and clandestine espionage.
- **Silver Needle Pavilion**: Renowned for acupuncture darts, rapid poison brews, and combat healing.
- **Iron Mountain Clan**: Heavy broadsword masters utilizing indestructible internal iron body techniques.

Allegiance with specific factions unlocks unique martial art scripture scrolls and sect robes.''',
      authorName: 'Scholar Su',
      views: 750,
      likes: 192,
      tags: <String>['sects', 'lore', 'factions'],
    ),
  ];

  static const List<WikiCategoryModel> _defaultCategories = <WikiCategoryModel>[
    WikiCategoryModel(id: 'combat', name: 'Combat Guides', pageCount: 1),
    WikiCategoryModel(id: 'exploration', name: 'Exploration', pageCount: 1),
    WikiCategoryModel(id: 'lore', name: 'Lore & Sects', pageCount: 1),
  ];

  @override
  void initState() {
    super.initState();
    _loadBookmarks();
    _fetchWikiData();
  }

  @override
  void dispose() {
    _searchDebounce?.cancel();
    _searchController.dispose();
    _commentController.dispose();
    _suggestContentController.dispose();
    _suggestReasonController.dispose();
    super.dispose();
  }

  void _loadBookmarks() {
    final String raw =
        LocalStorage.instance.getString('wiki_bookmarks') ?? '';
    _bookmarkedSlugs
      ..clear()
      ..addAll(raw.split(',').where((String slug) => slug.trim().isNotEmpty));
  }

  void _onSearchChanged(String value) {
    _searchDebounce?.cancel();
    setState(() {});
    final String term = value.trim();
    if (term.length < 2) {
      _remoteSearchResults = <WikiPageModel>[];
      _isRemoteSearching = false;
      return;
    }
    _searchDebounce = Timer(const Duration(milliseconds: 300), () {
      _runRemoteSearch(term);
    });
  }

  Future<void> _runRemoteSearch(String term) async {
    if (!mounted) return;
    setState(() => _isRemoteSearching = true);
    try {
      final dynamic res = await ApiClient.instance.get(
        ApiEndpoints.wikiSearch,
        queryParams: <String, String>{'q': term},
      );
      if (!mounted) return;
      setState(() {
        _remoteSearchResults = WikiDiscovery.parseSearch(res);
        _isRemoteSearching = false;
      });
    } catch (_) {
      if (!mounted) return;

      setState(() {
        _remoteSearchResults = <WikiPageModel>[];
        _isRemoteSearching = false;
      });
    }
  }

  Future<void> _toggleBookmark(WikiPageModel page) async {
    if (page.slug.isEmpty) return;
    final bool wasBookmarked = _bookmarkedSlugs.contains(page.slug);
    setState(() {
      if (wasBookmarked) {
        _bookmarkedSlugs.remove(page.slug);
      } else {
        _bookmarkedSlugs.add(page.slug);
      }
    });
    await LocalStorage.instance.setString(
      'wiki_bookmarks',
      _bookmarkedSlugs.join(','),
    );
  }

  Future<void> _suggestEdit(WikiPageModel page) async {
    final String pageId = page.id.isNotEmpty ? page.id : page.slug;
    if (pageId.isEmpty) return;
    _suggestContentController.text = page.content;
    _suggestReasonController.clear();
    final bool? submitted = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Suggest an edit: ${page.title}'),
        content: SizedBox(
          width: 420,
          height: 420,
          child: Column(
            children: <Widget>[
              TextField(
                controller: _suggestReasonController,
                decoration: const InputDecoration(
                  labelText: 'Reason for suggestion',
                  hintText: 'What should be corrected or added?',
                ),
                maxLines: 2,
              ),
              const SizedBox(height: 12),
              Expanded(
                child: TextField(
                  controller: _suggestContentController,
                  decoration: const InputDecoration(
                    labelText: 'Suggested content',
                  ),
                  maxLines: null,
                  expands: true,
                ),
              ),
            ],
          ),
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Send'),
          ),
        ],
      ),
    );
    if (submitted != true || !mounted) return;
    final String reason = _suggestReasonController.text.trim();
    final String content = _suggestContentController.text.trim();
    if (reason.isEmpty || content.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Reason and content are required.')),
      );
      return;
    }
    try {
      await ApiClient.instance.post(
        ApiEndpoints.wikiEditPage(pageId),
        body: <String, dynamic>{
          'new_content': content,
          'reason': reason,
          'sources': '',
        },
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Edit suggestion submitted.')),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Failed to submit suggestion: $e'),
          backgroundColor: AppColors.crimson,
        ),
      );
    }
  }

  Future<void> _fetchWikiData() async {
    setState(() {
      _isLoading = true;
      _errorMessage = null;
    });

    try {
      final dynamic pagesRes =
          await ApiClient.instance.get(ApiEndpoints.wikiPages);
      final dynamic catsRes =
          await ApiClient.instance.get(ApiEndpoints.wikiCategories);

      if (mounted) {
        setState(() {
          if (pagesRes is List<dynamic>) {
            _pages = pagesRes
                .map((p) => WikiPageModel.fromJson(p as Map<String, dynamic>))
                .toList();
          } else if (pagesRes != null && pagesRes['pages'] is List<dynamic>) {
            _pages = (pagesRes['pages'] as List<dynamic>)
                .map((p) => WikiPageModel.fromJson(p as Map<String, dynamic>))
                .toList();
          }

          if (catsRes is List<dynamic>) {
            _categories = catsRes
                .map((c) =>
                    WikiCategoryModel.fromJson(c as Map<String, dynamic>))
                .toList();
          } else if (catsRes != null &&
              catsRes['categories'] is List<dynamic>) {
            _categories = (catsRes['categories'] as List<dynamic>)
                .map((c) =>
                    WikiCategoryModel.fromJson(c as Map<String, dynamic>))
                .toList();
          }

          if (_pages.isEmpty) {
            _pages = List<WikiPageModel>.from(_defaultStarterPages);
          }
          if (_categories.isEmpty) {
            _categories = List<WikiCategoryModel>.from(_defaultCategories);
          }

          if (_pages.isNotEmpty && _selectedPage == null) {
            _selectedPage = _pages.first;
          }
          _isLoading = false;
        });

        if (_pages.isNotEmpty && _selectedPage != null) {
          _openPage(_selectedPage!);
        }
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _errorMessage = e.toString();
          if (_pages.isEmpty) {
            _pages = List<WikiPageModel>.from(_defaultStarterPages);
          }
          if (_categories.isEmpty) {
            _categories = List<WikiCategoryModel>.from(_defaultCategories);
          }
          if (_selectedPage == null && _pages.isNotEmpty) {
            _selectedPage = _pages.first;
          }
          _isLoading = false;
        });

        if (_pages.isNotEmpty && _selectedPage != null) {
          _openPage(_selectedPage!);
        }
      }
    }
  }

  Future<void> _openPage(WikiPageModel page) async {
    setState(() {
      _selectedPage = page;
      _comments = <WikiCommentModel>[];
    });

    try {
      final dynamic res =
          await ApiClient.instance.get(ApiEndpoints.wikiPage(page.slug));
      if (res != null && mounted) {
        setState(() {
          _selectedPage = WikiPageModel.fromJson(
              res is Map<String, dynamic> ? res : <String, dynamic>{});
        });
      }
    } catch (_) {}

    await _fetchComments(page.slug);
  }

  Future<void> _fetchComments(String pageSlug) async {
    setState(() => _isLoadingComments = true);
    try {
      final dynamic res =
          await ApiClient.instance.get(ApiEndpoints.wikiComments(pageSlug));
      if (res is List<dynamic> && mounted) {
        setState(() {
          _comments = res
              .whereType<Map<String, dynamic>>()
              .map((c) => WikiCommentModel.fromJson(c))
              .toList();
          _isLoadingComments = false;
        });
        return;
      }
    } catch (_) {}
    if (mounted) {
      setState(() => _isLoadingComments = false);
    }
  }

  Future<void> _postComment() async {
    if (_selectedPage == null) return;
    final String text = _commentController.text.trim();
    if (text.isEmpty) return;

    try {
      await ApiClient.instance.post(
        ApiEndpoints.wikiComments(_selectedPage!.slug),
        body: <String, dynamic>{'content': text},
      );
      _commentController.clear();
      await _fetchComments(_selectedPage!.slug);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Comment published!')),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to post comment: $e')),
        );
      }
    }
  }

  Future<void> _deleteComment(String commentId) async {
    if (_selectedPage == null) return;
    try {
      await ApiClient.instance
          .delete(ApiEndpoints.wikiDeleteComment(commentId));
      await _fetchComments(_selectedPage!.slug);
    } catch (_) {}
  }

  Future<void> _verifyGuide(WikiPageModel page) async {
    try {
      await ApiClient.instance.post(ApiEndpoints.wikiPageVerify(page.slug),
          body: <String, dynamic>{});
      await _openPage(page);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Guide verified as up to date!')));
      }
    } catch (_) {}
  }

  Future<void> _toggleLock(WikiPageModel page) async {
    try {
      await ApiClient.instance.post(
        ApiEndpoints.wikiPageLock(page.slug),
        body: <String, dynamic>{'locked': !page.locked},
      );
      await _openPage(page);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
            content: Text(page.locked ? 'Guide unlocked' : 'Guide locked')));
      }
    } catch (_) {}
  }

  Future<void> _togglePin(WikiPageModel page) async {
    try {
      await ApiClient.instance.post(
        ApiEndpoints.wikiPagePin(page.slug),
        body: <String, dynamic>{'pinned': !page.isPinned},
      );
      await _openPage(page);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
            content: Text(page.isPinned ? 'Guide unpinned' : 'Guide pinned')));
      }
    } catch (_) {}
  }

  Future<void> _toggleLike(WikiPageModel page) async {
    try {
      await ApiClient.instance.post(
        ApiEndpoints.wikiReactions(page.slug),
        body: <String, String>{'reaction': 'like'},
      );
      await _openPage(page);
    } catch (_) {}
  }

  Future<void> _togglePublishStatus(WikiPageModel page) async {
    final String targetId = page.id.isNotEmpty ? page.id : page.slug;
    final String nextStatus =
        page.status == 'published' ? 'draft' : 'published';
    try {
      await ApiClient.instance.post(
        ApiEndpoints.wikiPageStatus(targetId),
        body: <String, dynamic>{'status': nextStatus},
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content:
                  Text('Guide status changed to ${nextStatus.toUpperCase()}')),
        );
      }
      await _fetchWikiData();
      if (_selectedPage?.slug == page.slug) {
        await _openPage(page);
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to update guide status: $e')),
        );
      }
    }
  }

  Future<void> _confirmDeleteGuide(WikiPageModel page) async {
    final bool? confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: AppColors.darkBackground,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: const BorderSide(color: AppColors.crimson),
        ),
        title: const Row(
          children: [
            Icon(Icons.warning_amber_rounded, color: AppColors.crimson),
            SizedBox(width: 8),
            Text('Delete Guide', style: TextStyle(fontWeight: FontWeight.bold)),
          ],
        ),
        content: Text(
            'Are you sure you want to permanently delete "${page.title}"?\nThis action cannot be undone.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: AppColors.crimson),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Delete'),
          ),
        ],
      ),
    );

    if (confirm != true) return;

    final String targetId = page.id.isNotEmpty ? page.id : page.slug;
    try {
      await ApiClient.instance.delete(ApiEndpoints.wikiDeletePage(targetId));
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Guide "${page.title}" deleted')),
        );
      }
      setState(() {
        if (_selectedPage?.slug == page.slug) {
          _selectedPage = null;
        }
      });
      await _fetchWikiData();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to delete guide: $e')),
        );
      }
    }
  }

  Future<void> _showAddCategoryDialog(Function(String) onCreated) async {
    final TextEditingController catCtrl = TextEditingController();
    final TextEditingController descCtrl = TextEditingController();
    bool isSubmitting = false;
    String? catError;

    await showDialog(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (context, setSubState) => AlertDialog(
          backgroundColor: AppColors.darkBackground,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
            side: const BorderSide(color: AppColors.darkBorder),
          ),
          title: const Text('Create New Wiki Category',
              style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (catError != null) ...[
                Text(catError!,
                    style: const TextStyle(
                        color: AppColors.crimson, fontSize: 12)),
                const SizedBox(height: 8),
              ],
              AppTextField(
                label: 'Category Name *',
                hint: 'e.g. Boss Strategies, Weapon Builds',
                controller: catCtrl,
              ),
              const SizedBox(height: 12),
              AppTextField(
                label: 'Description',
                hint: 'Optional summary of the category',
                controller: descCtrl,
              ),
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('Cancel'),
            ),
            AppButton(
              label: isSubmitting ? 'Creating...' : 'Create',
              isLoading: isSubmitting,
              onPressed: () async {
                final String name = catCtrl.text.trim();
                if (name.isEmpty) {
                  setSubState(() => catError = 'Name is required');
                  return;
                }
                setSubState(() {
                  isSubmitting = true;
                  catError = null;
                });
                try {
                  await ApiClient.instance.post(
                    ApiEndpoints.wikiCreateCategory,
                    body: <String, dynamic>{
                      'name': name,
                      'description': descCtrl.text.trim(),
                    },
                  );
                  if (context.mounted) Navigator.pop(ctx);
                  await _fetchWikiData();
                  onCreated(name);
                } catch (e) {
                  setSubState(() {
                    catError = 'Error: $e';
                    isSubmitting = false;
                  });
                }
              },
            ),
          ],
        ),
      ),
    );
  }

  void _showArticleEditorDialog({WikiPageModel? editPage}) {
    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => WikiBlockEditorDialog(
        editPage: editPage,
        categories: _categories,
        onSaved: _fetchWikiData,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_isLoading) {
      return const Center(
        child: Padding(
          padding: EdgeInsets.all(32.0),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              SkeletonLoader(width: double.infinity, height: 28),
              SizedBox(height: 16),
              SkeletonLoader(width: double.infinity, height: 16),
              SizedBox(height: 12),
              SkeletonLoader(width: double.infinity, height: 16),
            ],
          ),
        ),
      );
    }

    if (_errorMessage != null && _pages.isEmpty) {
      return Center(
        child: EmptyState(
          icon: Icons.error_outline,
          title: 'Unable to Load Wiki',
          message: _errorMessage!,
          actionLabel: 'Retry',
          onAction: _fetchWikiData,
        ),
      );
    }

    final bool isCompact = Responsive.isCompact(context);

    final String query = _searchController.text.toLowerCase();
    final List<WikiPageModel> searchSource =
        _remoteSearchResults.isNotEmpty ? _remoteSearchResults : _pages;
    final List<WikiPageModel> filteredPages = searchSource.where((p) {
      if (_selectedCategory != null && p.category != _selectedCategory) {
        return false;
      }
      if (query.isNotEmpty) {
        return p.title.toLowerCase().contains(query) ||
            p.category.toLowerCase().contains(query) ||
            p.tags.any((t) => t.toLowerCase().contains(query));
      }
      return true;
    }).toList();

    Widget content;
    if (isCompact) {

      if (_selectedPage != null) {
        content = _buildArticleDetail(_selectedPage!, showBackButton: true);
      } else {
        content = _buildArticleList(filteredPages);
      }
    } else {

      content = Row(
        children: [

          SizedBox(
            width: 360,
            child: _buildArticleList(filteredPages),
          ),
          const VerticalDivider(width: 1),


          Expanded(
            child: _selectedPage != null
                ? _buildArticleDetail(_selectedPage!, showBackButton: false)
                : const EmptyState(
                    icon: Icons.menu_book,
                    title: 'Select a Wiki Article',
                    message:
                        'Browse Where Winds Meet lore, combat guides, and weapon tiers.',
                  ),
          ),
        ],
      );
    }

    if (_errorMessage != null) {
      return Column(
        children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
            color: AppColors.gold.withValues(alpha: 0.12),
            child: Row(
              children: [
                const Icon(Icons.cloud_off,
                    size: 15, color: AppColors.goldLight),
                const SizedBox(width: 8),
                const Expanded(
                  child: Text(
                    'Offline / Cached mode. Displaying local wuxia guides.',
                    style: TextStyle(fontSize: 12, color: AppColors.goldLight),
                  ),
                ),
                InkWell(
                  onTap: _fetchWikiData,
                  child: const Padding(
                    padding: EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                    child: Text(
                      'Sync',
                      style: TextStyle(
                          fontSize: 12,
                          color: AppColors.gold,
                          fontWeight: FontWeight.bold),
                    ),
                  ),
                ),
              ],
            ),
          ),
          Expanded(child: content),
        ],
      );
    }

    return content;
  }

  Widget _buildArticleList(List<WikiPageModel> pages) {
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
                onPressed: () => _showArticleEditorDialog(),
              ),
            ],
          ),
        ),


        Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            children: [
              TextField(
                controller: _searchController,
                decoration: InputDecoration(
                  hintText: 'Search wiki articles or tags...',
                  prefixIcon: const Icon(Icons.search, size: 20),
                  isDense: true,
                  contentPadding:
                      const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  suffixIcon: _searchController.text.isNotEmpty
                      ? IconButton(
                          icon: const Icon(Icons.clear, size: 16),
                          onPressed: () {
                            _searchController.clear();
                            _searchDebounce?.cancel();
                            _remoteSearchResults = <WikiPageModel>[];
                            setState(() {});
                          },
                        )
                      : _isRemoteSearching
                          ? const SizedBox(
                              width: 20,
                              height: 20,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : null,
                ),
                onChanged: _onSearchChanged,
              ),
              const SizedBox(height: 10),

              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: [
                    ChoiceChip(
                      label: const Text('All'),
                      selected: _selectedCategory == null,
                      onSelected: (_) =>
                          setState(() => _selectedCategory = null),
                    ),
                    const SizedBox(width: 6),
                    ..._categories.map((c) {
                      final bool isSelected = _selectedCategory == c.name;
                      return Padding(
                        padding: const EdgeInsets.only(right: 6),
                        child: ChoiceChip(
                          label: Text(c.name),
                          selected: isSelected,
                          onSelected: (_) => setState(() =>
                              _selectedCategory = isSelected ? null : c.name),
                        ),
                      );
                    }),
                    InkWell(
                      onTap: () => _showAddCategoryDialog((newCat) =>
                          setState(() => _selectedCategory = newCat)),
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
                    final bool isSelected = _selectedPage?.slug == page.slug;

                    return AppCard(
                      padding: const EdgeInsets.all(12),
                      borderColor: isSelected ? AppColors.gold : null,
                      onTap: () => _openPage(page),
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

  Widget _buildArticleDetail(WikiPageModel page,
      {required bool showBackButton}) {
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
                  onPressed: () => setState(() => _selectedPage = null),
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
                          onRollback: _fetchWikiData,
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
                      onPressed: () => _showArticleEditorDialog(editPage: page),
                    ),
                  TextButton.icon(
                    icon: const Icon(Icons.favorite,
                        size: 16, color: AppColors.crimson),
                    label: Text('${page.likes} Likes',
                        style: const TextStyle(
                            color: AppColors.crimson, fontSize: 12)),
                    onPressed: () => _toggleLike(page),
                  ),
                  IconButton(
                    icon: Icon(
                      _bookmarkedSlugs.contains(page.slug)
                          ? Icons.bookmark
                          : Icons.bookmark_border,
                      size: 17,
                      color: AppColors.goldLight,
                    ),
                    tooltip: _bookmarkedSlugs.contains(page.slug)
                        ? 'Remove bookmark'
                        : 'Bookmark article',
                    onPressed: () => _toggleBookmark(page),
                  ),
                  if (AuthController.instance.user != null)
                    TextButton.icon(
                      icon: const Icon(Icons.rate_review,
                          size: 16, color: AppColors.azure),
                      label: const Text('Suggest Edit',
                          style: TextStyle(color: AppColors.azure, fontSize: 12)),
                      onPressed: () => _suggestEdit(page),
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
                            onPressed: () => _verifyGuide(page),
                          ),
                        if (isAdmin)
                          AppButton(
                            label: page.isPinned ? 'Unpin' : 'Pin Guide',
                            icon: Icons.push_pin,
                            variant: AppButtonVariant.secondary,
                            onPressed: () => _togglePin(page),
                          ),
                        if (isAdmin)
                          AppButton(
                            label: page.locked ? 'Unlock' : 'Lock Guide',
                            icon: Icons.lock,
                            variant: AppButtonVariant.secondary,
                            onPressed: () => _toggleLock(page),
                          ),
                        AppButton(
                          label: page.status == 'published'
                              ? 'Unpublish (Draft)'
                              : 'Publish',
                          icon: page.status == 'published'
                              ? Icons.unpublished_outlined
                              : Icons.public,
                          variant: AppButtonVariant.secondary,
                          onPressed: () => _togglePublishStatus(page),
                        ),
                        AppButton(
                          label: 'Delete Guide',
                          icon: Icons.delete_outline,
                          variant: AppButtonVariant.danger,
                          onPressed: () => _confirmDeleteGuide(page),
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
                      WikiDiscovery.relatedPages(page, _pages);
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
                                onTap: () => setState(() => _selectedPage = item),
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
                      'Discussions & Scholar Notes (${_comments.length})',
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
                      controller: _commentController,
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
                        onPressed: _postComment,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              if (_isLoadingComments)
                const Center(
                    child: Padding(
                        padding: EdgeInsets.all(16),
                        child: CircularProgressIndicator(strokeWidth: 2)))
              else if (_comments.isEmpty)
                const Padding(
                  padding: EdgeInsets.all(24),
                  child: Center(
                    child: Text(
                        'No notes yet. Be the first wanderer to comment on this guide!',
                        style: TextStyle(
                            color: AppColors.textSecondaryDark, fontSize: 13)),
                  ),
                )
              else
                ..._comments.map((c) => Padding(
                      padding: const EdgeInsets.only(bottom: 10),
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
                                    onPressed: () => _deleteComment(c.id),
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
