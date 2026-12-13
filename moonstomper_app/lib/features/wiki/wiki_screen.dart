import 'dart:async';

import 'package:flutter/material.dart';
import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_spacing.dart';
import '../../core/storage/local_storage.dart';
import '../../core/utils/responsive.dart';
import '../../models/wiki_model.dart';
import '../../widgets/app_button.dart';
import '../../widgets/app_text_field.dart';
import '../../widgets/empty_state.dart';
import '../../widgets/skeleton_loader.dart';
import 'wiki_article_detail.dart';
import 'wiki_article_list.dart';
import 'wiki_block_editor_dialog.dart';
import 'wiki_defaults.dart';
import 'wiki_discovery.dart';
import 'wiki_screen_logic.dart';
import '../../core/theme/app_typography.dart';

class WikiScreen extends StatefulWidget {
  /// SH5: a global-search hit opens `/wiki?page=<slug>`; the shell passes the
  /// slug here so the article opens instead of the first page in the list.
  final String? initialSlug;

  const WikiScreen({super.key, this.initialSlug});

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

  @override
  void initState() {
    super.initState();
    _loadBookmarks();
    _fetchWikiData();
  }

  @override
  void didUpdateWidget(covariant WikiScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    final String? slug = widget.initialSlug;
    if (slug == null || slug.isEmpty || slug == oldWidget.initialSlug) return;
    _selectPageBySlug(slug);
  }

  // Opens [slug] when the router hands one in (global search hit). Falls
  // back to a stub page so the slug endpoint still loads it before the
  // page list has arrived.
  void _selectPageBySlug(String slug) {
    for (final WikiPageModel page in _pages) {
      if (page.slug == slug) {
        _openPage(page);
        return;
      }
    }
    _openPage(WikiPageModel(slug: slug, title: slug, category: ''));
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
          debugPrint(e.toString());
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Failed to submit suggestion. Try again.'),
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
            _pages = List<WikiPageModel>.from(wikiDefaultStarterPages);
          }
          if (_categories.isEmpty) {
            _categories = List<WikiCategoryModel>.from(wikiDefaultCategories);
          }

          if (_pages.isNotEmpty && _selectedPage == null) {
            final String? requested = widget.initialSlug;
            if (requested != null && requested.isNotEmpty) {
              for (final WikiPageModel page in _pages) {
                if (page.slug == requested) {
                  _selectedPage = page;
                  break;
                }
              }
            }
            _selectedPage ??= _pages.first;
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
            _pages = List<WikiPageModel>.from(wikiDefaultStarterPages);
          }
          if (_categories.isEmpty) {
            _categories = List<WikiCategoryModel>.from(wikiDefaultCategories);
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
          const SnackBar(content: Text('Comment posted.')),
        );
      }
    } catch (e) {
          debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to post comment. Try again.')),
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
            const SnackBar(content: Text('Guide marked as up to date.')));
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
          debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to update guide status. Try again.')),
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
            Text('Delete Guide', style: AppTypography.bold),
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
          debugPrint(e.toString());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to delete guide. Try again.')),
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
              style: AppTypography.heading16Bold),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (catError != null) ...[
                Text(catError!,
                    style: AppTypography.caption12Crimson),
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

  Widget _buildArticleListWidget(List<WikiPageModel> filteredPages) {
    return WikiArticleList(
      pages: filteredPages,
      categories: _categories,
      selectedCategory: _selectedCategory,
      selectedPageSlug: _selectedPage?.slug,
      searchController: _searchController,
      isRemoteSearching: _isRemoteSearching,
      onSearchChanged: _onSearchChanged,
      onClearSearch: () {
        _searchController.clear();
        _searchDebounce?.cancel();
        _remoteSearchResults = <WikiPageModel>[];
        setState(() {});
      },
      onCategorySelected: (name) =>
          setState(() => _selectedCategory = name),
      onAddCategory: () => _showAddCategoryDialog(
          (newCat) => setState(() => _selectedCategory = newCat)),
      onOpenPage: _openPage,
      onAuthor: () => _showArticleEditorDialog(),
    );
  }

  Widget _buildArticleDetailWidget(WikiPageModel page,
      {required bool showBackButton}) {
    return WikiArticleDetail(
      page: page,
      showBackButton: showBackButton,
      bookmarkedSlugs: _bookmarkedSlugs,
      comments: _comments,
      isLoadingComments: _isLoadingComments,
      commentController: _commentController,
      pages: _pages,
      onBack: () => setState(() => _selectedPage = null),
      onToggleLike: _toggleLike,
      onToggleBookmark: _toggleBookmark,
      onSuggestEdit: _suggestEdit,
      onVerify: _verifyGuide,
      onTogglePin: _togglePin,
      onToggleLock: _toggleLock,
      onTogglePublish: _togglePublishStatus,
      onDeleteGuide: _confirmDeleteGuide,
      onEdit: (page) => _showArticleEditorDialog(editPage: page),
      onOpenPage: _openPage,
      onPostComment: _postComment,
      onDeleteComment: _deleteComment,
      onRefreshWiki: _fetchWikiData,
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
    final List<WikiPageModel> filteredPages = filterWikiPages(
      pages: _pages,
      remoteSearchResults: _remoteSearchResults,
      selectedCategory: _selectedCategory,
      query: query,
    );

    Widget content;
    if (isCompact) {

      if (_selectedPage != null) {
        content = _buildArticleDetailWidget(_selectedPage!,
            showBackButton: true);
      } else {
        content = _buildArticleListWidget(filteredPages);
      }
    } else {

      content = Row(
        children: [

          SizedBox(
            width: 360,
            child: _buildArticleListWidget(filteredPages),
          ),
          const VerticalDivider(width: 1),


          Expanded(
            child: _selectedPage != null
                ? _buildArticleDetailWidget(_selectedPage!,
                    showBackButton: false)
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
                    padding: AppSpacing.h6v2,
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
}
