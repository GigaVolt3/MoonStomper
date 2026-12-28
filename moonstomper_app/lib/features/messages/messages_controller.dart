import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart' show AppLifecycleState, WidgetsBinding, WidgetsBindingObserver;
import 'package:web_socket_channel/io.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';
import '../../state/auth_controller.dart';
import 'messages_models.dart';

class MessagesController extends ChangeNotifier with WidgetsBindingObserver {
  static MessagesController? _instance;
  static MessagesController get instance => _instance ??= MessagesController._();

  MessagesController._();

  final List<ConversationItem> _conversations = <ConversationItem>[];
  final List<DirectMessageItem> _messages = <DirectMessageItem>[];
  final List<AppUserBrief> _members = <AppUserBrief>[];
  final List<MessageAttachmentItem> _detailsMedia = <MessageAttachmentItem>[];
  final List<DirectMessageItem> _detailsPins = <DirectMessageItem>[];
  final List<MessageAttachmentItem> _pendingAttachments =
      <MessageAttachmentItem>[];
  final Map<String, String> _presence = <String, String>{};
  final Map<String, String> _typingUsers = <String, String>{};
  final Map<String, Timer> _typingTimers = <String, Timer>{};
  final Set<String> _blockedIds = <String>{};

  String _filter = 'all';
  String _searchQuery = '';
  String? _activeId;
  ConversationItem? _activeConversation;
  String _myRole = 'member';
  bool _hasMore = false;
  bool _isLoadingConversations = false;
  bool _isLoadingMessages = false;
  bool _isUploading = false;
  bool _isSending = false;
  bool _requiresAppAccount = false;
  String? _error;
  String _wsStatus = 'Connecting...';
  DirectMessageItem? _replyTo;
  DirectMessageItem? _editing;

  WebSocketChannel? _ws;
  StreamSubscription<dynamic>? _wsSub;
  Timer? _wsReconnectTimer;
  Timer? _wsPingTimer;
  Timer? _typingStopTimer;
  int _wsAttempts = 0;
  int _wsEpoch = 0;
  bool _wsRefused = false;
  bool _wsLive = false;
  bool _observingLifecycle = false;
  int _epoch = 0;
  DateTime _lastTypingSent = DateTime.fromMillisecondsSinceEpoch(0);

  List<ConversationItem> get conversations => _conversations;
  List<DirectMessageItem> get messages => _messages;
  List<AppUserBrief> get members => _members;
  List<MessageAttachmentItem> get detailsMedia => _detailsMedia;
  List<DirectMessageItem> get detailsPins => _detailsPins;
  List<MessageAttachmentItem> get pendingAttachments => _pendingAttachments;
  Map<String, String> get presence => _presence;
  List<String> get typingNames => _typingUsers.values.take(3).toList();

  String get filter => _filter;
  String get searchQuery => _searchQuery;
  String? get activeId => _activeId;
  ConversationItem? get activeConversation => _activeConversation;
  String get myRole => _myRole;
  bool get hasMore => _hasMore;
  bool get isLoadingConversations => _isLoadingConversations;
  bool get isLoadingMessages => _isLoadingMessages;
  bool get isUploading => _isUploading;
  bool get isSending => _isSending;
  bool get requiresAppAccount => _requiresAppAccount;
  String? get error => _error;
  String get wsStatus => _wsStatus;
  DirectMessageItem? get replyTo => _replyTo;
  DirectMessageItem? get editing => _editing;

  int get totalUnread => _conversations.fold<int>(
      0, (int acc, ConversationItem item) => acc + item.unreadCount);

  String? get currentUserId => AuthController.instance.user?.userId;

  bool isBlocked(String? userId) =>
      userId != null && _blockedIds.contains(userId.toString());

  List<ConversationItem> get filteredConversations {
    final String q = _searchQuery.trim().toLowerCase();
    return _conversations.where((ConversationItem c) {
      if (_filter == 'dm' && c.type != 'dm') return false;
      if (_filter == 'group' && c.type != 'group') return false;
      if (q.isEmpty) return true;
      final String title = c.displayTitle.toLowerCase();
      final String username = c.otherUser?.username.toLowerCase() ?? '';
      final String preview = c.lastMessage?.content.toLowerCase() ?? '';
      return title.contains(q) || username.contains(q) || preview.contains(q);
    }).toList();
  }

  String presenceOf(String? userId) {
    if (userId == null || userId.isEmpty) return 'offline';
    return _presence[userId] ?? 'offline';
  }

  void setFilter(String value) {
    _filter = value;
    notifyListeners();
  }

  void setSearchQuery(String value) {
    _searchQuery = value;
    notifyListeners();
  }

  void setReplyTo(DirectMessageItem? msg) {
    _editing = null;
    _replyTo = msg;
    notifyListeners();
  }

  void setEditing(DirectMessageItem? msg) {
    _replyTo = null;
    _editing = msg;
    notifyListeners();
  }

  void clearComposerContext() {
    _replyTo = null;
    _editing = null;
    notifyListeners();
  }

  void removePendingAttachment(int index) {
    if (index >= 0 && index < _pendingAttachments.length) {
      _pendingAttachments.removeAt(index);
      notifyListeners();
    }
  }

  Future<void> initialize({bool autoSelectFirst = false}) async {
    _error = null;
    _requiresAppAccount = false;
    _ensureLifecycleObserver();
    final String? token = ApiClient.instance.authToken;
    if (token == null || token.isEmpty) {
      _requiresAppAccount = true;
      notifyListeners();
      return;
    }
    await loadConversations();
    await loadBlocks();
    if (!_requiresAppAccount && _error == null) {
      connectWebSocket();
      // Desktop split view may pre-open the most recent DM. On compact
      // (phone) layouts the DM entry must land on the people/conversation
      // list instead of jumping straight into a chat (which also hides
      // the server rail) — callers pass autoSelectFirst only when wide.
      if (autoSelectFirst &&
          _activeId == null &&
          _conversations.isNotEmpty) {
        await selectConversation(_conversations.first.id);
      }
    }
  }

  Future<void> loadConversations() async {
    final int epoch = _epoch;
    _isLoadingConversations = true;
    notifyListeners();
    try {
      final dynamic res = await ApiClient.instance
          .get(ApiEndpoints.messagesConversations, useCache: false);
      if (epoch != _epoch) return;
      if (res is Map<String, dynamic>) {
        final List<dynamic> list =
            (res['conversations'] as List<dynamic>?) ?? const <dynamic>[];
        _conversations
          ..clear()
          ..addAll(list
              .whereType<Map<String, dynamic>>()
              .map(ConversationItem.fromJson));
        _sortConversations();
      }
      _error = null;
      _requiresAppAccount = false;
    } on ApiException catch (e) {
      if (e.statusCode == 401 || e.statusCode == 403) {
        _requiresAppAccount = true;
      }
      _error = e.message;
    } catch (e) {
      _error = e.toString();
    } finally {
      if (epoch == _epoch) {
        _isLoadingConversations = false;
        notifyListeners();
      }
    }
  }

  Future<void> loadBlocks() async {
    try {
      final dynamic res = await ApiClient.instance
          .get(ApiEndpoints.messagesBlocks, useCache: false);
      if (res is Map<String, dynamic>) {
        final List<dynamic> list =
            (res['blocks'] as List<dynamic>?) ?? const <dynamic>[];
        _blockedIds
          ..clear()
          ..addAll(list.whereType<Map<String, dynamic>>().map(
              (Map<String, dynamic> item) =>
                  (item['userId'] ?? item['id'] ?? '').toString()).where(
              (String id) => id.isNotEmpty));
        notifyListeners();
      }
    } catch (_) {}
  }

  Future<bool> blockUser(String userId) async {
    try {
      await ApiClient.instance.post(
        ApiEndpoints.messagesBlock(userId),
        body: const <String, dynamic>{},
      );
      _blockedIds.add(userId);
      notifyListeners();
      return true;
    } catch (e) {
      _error = e is ApiException ? e.message : e.toString();
      notifyListeners();
      return false;
    }
  }

  Future<bool> unblockUser(String userId) async {
    try {
      await ApiClient.instance.delete(
        ApiEndpoints.messagesBlock(userId),
        body: const <String, dynamic>{},
      );
      _blockedIds.remove(userId);
      notifyListeners();
      return true;
    } catch (e) {
      _error = e is ApiException ? e.message : e.toString();
      notifyListeners();
      return false;
    }
  }

  void _sortConversations() {
    _conversations.sort((ConversationItem a, ConversationItem b) {
      final int at = a.lastMessage?.createdAt ?? a.updatedAt;
      final int bt = b.lastMessage?.createdAt ?? b.updatedAt;
      return bt.compareTo(at);
    });
  }

  String? _failedSendKey;
  String? _failedSendId;

  void _upsertConversation(ConversationItem conv) {
    final int idx =
        _conversations.indexWhere((ConversationItem c) => c.id == conv.id);
    if (idx >= 0) {
      _conversations[idx] = conv;
    } else {
      _conversations.add(conv);
    }
    _sortConversations();
    notifyListeners();
  }

  Future<void> selectConversation(String conversationId) async {
    if (conversationId.isEmpty) return;
    if (_activeId != conversationId) {
      _typingUsers.clear();
      _replyTo = null;
      _editing = null;
      _messages.clear();
    }
    _activeId = conversationId;
    final int idx =
        _conversations.indexWhere((ConversationItem c) => c.id == conversationId);
    if (idx >= 0) {
      _activeConversation = _conversations[idx];
    }
    _isLoadingMessages = true;
    notifyListeners();

    try {
      await Future.wait(<Future<void>>[
        loadConversationDetails(conversationId),
        loadMessages(conversationId),
      ]);
      if (_activeId != conversationId) return;
      await markRead();
    } catch (e) {
      if (_activeId != conversationId) return;
      _error = e is ApiException ? e.message : e.toString();
    } finally {
      if (_activeId == conversationId) {
        _isLoadingMessages = false;
        notifyListeners();
      }
    }
  }

  /// Forgets the signed-in person's conversations and closes their live link.
  void reset() {
    _epoch++;
    disconnectWebSocket();
    for (final Timer timer in _typingTimers.values) {
      timer.cancel();
    }
    _typingTimers.clear();
    _typingUsers.clear();
    _presence.clear();
    _conversations.clear();
    _detailsMedia.clear();
    _detailsPins.clear();
    _pendingAttachments.clear();
    _blockedIds.clear();
    _failedSendKey = null;
    _failedSendId = null;
    _isSending = false;
    _isUploading = false;
    _filter = 'all';
    _searchQuery = '';
    _myRole = 'member';
    _hasMore = false;
    _isLoadingConversations = false;
    _isLoadingMessages = false;
    _requiresAppAccount = false;
    _error = null;
    clearActiveConversation();
  }

  void clearActiveConversation() {
    _activeId = null;
    _activeConversation = null;
    _messages.clear();
    _members.clear();
    _replyTo = null;
    _editing = null;
    notifyListeners();
  }

  Future<void> loadConversationDetails(String conversationId) async {
    final dynamic res = await ApiClient.instance
        .get(ApiEndpoints.messagesConversation(conversationId), useCache: false);
    if (conversationId != _activeId) return;
    if (res is Map<String, dynamic>) {
      if (res['conversation'] is Map<String, dynamic>) {
        _activeConversation = ConversationItem.fromJson(
            res['conversation'] as Map<String, dynamic>);
        _upsertConversation(_activeConversation!);
      }
      final List<dynamic> memList =
          (res['members'] as List<dynamic>?) ?? const <dynamic>[];
      _members
        ..clear()
        ..addAll(memList
            .whereType<Map<String, dynamic>>()
            .map(AppUserBrief.fromJson));
      _myRole = res['myRole']?.toString() ?? 'member';
      notifyListeners();
    }
  }

  Future<void> loadDetailsExtras() async {
    final String? id = _activeId;
    if (id == null) return;
    try {
      final List<dynamic> results = await Future.wait<dynamic>(<Future<dynamic>>[
        ApiClient.instance.get(ApiEndpoints.messagesMedia(id), useCache: false),
        ApiClient.instance.get(ApiEndpoints.messagesPins(id), useCache: false),
      ]);
      if (_activeId != id) return;
      final dynamic mediaRes = results[0];
      final dynamic pinsRes = results[1];
      if (mediaRes is Map<String, dynamic>) {
        final List<dynamic> raw =
            (mediaRes['media'] as List<dynamic>?) ?? const <dynamic>[];
        _detailsMedia
          ..clear()
          ..addAll(raw
              .whereType<Map<String, dynamic>>()
              .map(MessageAttachmentItem.fromJson));
      }
      if (pinsRes is Map<String, dynamic>) {
        final List<dynamic> raw =
            (pinsRes['messages'] as List<dynamic>?) ?? const <dynamic>[];
        _detailsPins
          ..clear()
          ..addAll(raw
              .whereType<Map<String, dynamic>>()
              .map(DirectMessageItem.fromJson));
      }
      notifyListeners();
    } catch (_) {}
  }

  Future<void> loadMessages(String conversationId, {String? before}) async {
    final Map<String, String> query = <String, String>{
      'limit': '50',
      if (before != null && before.isNotEmpty) 'before': before,
    };
    final dynamic res = await ApiClient.instance.get(
      ApiEndpoints.messagesList(conversationId),
      useCache: false,
      queryParams: query,
    );
    // The person opened another chat while this one was loading.
    if (conversationId != _activeId) return;
    if (res is Map<String, dynamic>) {
      final List<DirectMessageItem> incoming =
          ((res['messages'] as List<dynamic>?) ?? const <dynamic>[])
              .whereType<Map<String, dynamic>>()
              .map(DirectMessageItem.fromJson)
              .toList();
      if (before == null) {
        // De-duplicate by id and keep optimistic (temp/pending/failed)
        // messages the server list does not know yet.
        final Map<String, DirectMessageItem> byId =
            <String, DirectMessageItem>{
          for (final DirectMessageItem m in incoming) m.id: m,
        };
        final List<DirectMessageItem> keepPending = _messages
            .where((DirectMessageItem m) =>
                m.pending ||
                m.failed ||
                m.id.startsWith('tmp-') ||
                !byId.containsKey(m.id))
            .where((DirectMessageItem m) =>
                m.numericId <= 0 && m.conversationId == conversationId)
            .toList();
        _messages
          ..clear()
          ..addAll(byId.values)
          ..addAll(keepPending);
      } else {
        final Map<String, DirectMessageItem> map = <String, DirectMessageItem>{
          for (final DirectMessageItem m in _messages) m.id: m,
        };
        for (final DirectMessageItem m in incoming) {
          map[m.id] = m;
        }
        _messages
          ..clear()
          ..addAll(map.values);
      }
      _messages.sort(DirectMessageItem.compareInChat);
      _hasMore = res['hasMore'] == true;
      notifyListeners();
    }
  }

  Future<void> markRead() async {
    final String? id = _activeId;
    if (id == null || _messages.isEmpty) return;
    final DirectMessageItem last = _messages.last;
    if (last.numericId <= 0) return;
    try {
      await ApiClient.instance.post(
        ApiEndpoints.messagesRead(id),
        body: <String, dynamic>{'messageId': last.numericId},
      );
      final int idx =
          _conversations.indexWhere((ConversationItem c) => c.id == id);
      if (idx >= 0 && _conversations[idx].unreadCount > 0) {
        _conversations[idx] = _conversations[idx].copyWith(unreadCount: 0);
        notifyListeners();
      }
    } catch (_) {}
  }

  Future<bool> uploadAttachment({
    required List<int> bytes,
    required String filename,
    String kind = '',
  }) async {
    if (bytes.length > 25 * 1024 * 1024) {
      _error = 'Files must be 25 MB or smaller.';
      notifyListeners();
      return false;
    }
    _isUploading = true;
    _error = null;
    notifyListeners();
    try {
      final dynamic res = await ApiClient.instance.uploadMultipart(
        ApiEndpoints.messagesUploads,
        fileBytes: bytes,
        filename: filename,
        fields: kind.isNotEmpty ? <String, String>{'kind': kind} : null,
      );
      if (res is Map<String, dynamic> &&
          res['attachment'] is Map<String, dynamic>) {
        _pendingAttachments.add(MessageAttachmentItem.fromJson(
            res['attachment'] as Map<String, dynamic>));
        notifyListeners();
        return true;
      }
      return false;
    } catch (e) {
      _error = e is ApiException ? e.message : e.toString();
      notifyListeners();
      return false;
    } finally {
      _isUploading = false;
      notifyListeners();
    }
  }

  Future<bool> sendOrEditMessage(String rawText) async {
    final String content = rawText.trim();
    final String? id = _activeId;
    if (id == null) return false;

    if (_editing != null) {
      if (content.isEmpty) return false;
      final DirectMessageItem target = _editing!;
      _isSending = true;
      notifyListeners();
      try {
        final dynamic res = await ApiClient.instance.patch(
          ApiEndpoints.messageDetail(target.id),
          body: <String, dynamic>{'content': content},
        );
        if (res is Map<String, dynamic> &&
            res['message'] is Map<String, dynamic>) {
          final DirectMessageItem updated =
              DirectMessageItem.fromJson(res['message'] as Map<String, dynamic>);
          final int idx =
              _messages.indexWhere((DirectMessageItem m) => m.id == updated.id);
          if (idx >= 0) _messages[idx] = updated;
        }
        _editing = null;
        return true;
      } catch (e) {
        _error = e is ApiException ? e.message : e.toString();
        return false;
      } finally {
        _isSending = false;
        notifyListeners();
      }
    }

    if (content.isEmpty && _pendingAttachments.isEmpty) return false;

    final String tempId =
        'tmp-${DateTime.now().millisecondsSinceEpoch}-${Random().nextInt(9999)}';
    final List<MessageAttachmentItem> attSnapshot =
        List<MessageAttachmentItem>.from(_pendingAttachments);
    final DirectMessageItem? replySnapshot = _replyTo;
    final DirectMessageItem optimistic = DirectMessageItem(
      id: tempId,
      conversationId: id,
      content: content,
      kind: attSnapshot.isNotEmpty ? 'attachment' : 'text',
      mine: true,
      pending: true,
      createdAt: DateTime.now().millisecondsSinceEpoch,
      attachments: attSnapshot,
      replyTo: replySnapshot != null
          ? MessageReplyPreview(
              id: replySnapshot.id,
              content: replySnapshot.content,
              deleted: false,
              sender: replySnapshot.sender,
            )
          : null,
    );

    // Sending the same text again after an error reuses its ID, so the server
    // can tell a repeat from a new message.
    final String sendKey = <String>[
      id,
      content,
      replySnapshot?.id ?? '',
      ...attSnapshot.map((MessageAttachmentItem a) => a.id),
    ].join('|');
    final String clientId =
        _failedSendKey == sendKey ? _failedSendId! : tempId;
    _failedSendKey = sendKey;
    _failedSendId = clientId;

    _messages.add(optimistic);
    _pendingAttachments.clear();
    _replyTo = null;
    _isSending = true;
    notifyListeners();

    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.messagesList(id),
        body: <String, dynamic>{
          'content': content,
          'clientId': clientId,
          if (replySnapshot != null && replySnapshot.numericId > 0)
            'replyToId': replySnapshot.numericId,
          'attachments': attSnapshot.map((a) => a.toJson()).toList(),
        },
      );
      _failedSendKey = null;
      _failedSendId = null;
      _messages.removeWhere((DirectMessageItem m) => m.id == tempId);
      if (res is Map<String, dynamic> &&
          res['message'] is Map<String, dynamic>) {
        final DirectMessageItem saved =
            DirectMessageItem.fromJson(res['message'] as Map<String, dynamic>);
        if (_activeId == id &&
            !_messages.any((DirectMessageItem m) => m.id == saved.id)) {
          _messages.add(saved);
          _messages.sort(DirectMessageItem.compareInChat);
        }
        _updateConversationLastMessage(saved);
      }
      sendTyping(false);
      await markRead();
      return true;
    } catch (e) {
      final int idx =
          _messages.indexWhere((DirectMessageItem m) => m.id == tempId);
      if (idx >= 0) {
        _messages[idx] =
            _messages[idx].copyWith(pending: false, failed: true);
      }
      // Give cleared attachments back unless new ones were added since.
      if (_activeId == id &&
          _pendingAttachments.isEmpty &&
          attSnapshot.isNotEmpty) {
        _pendingAttachments.addAll(attSnapshot);
      }
      if (_activeId == id && _replyTo == null && replySnapshot != null) {
        _replyTo = replySnapshot;
      }
      _error = e is ApiException ? e.message : e.toString();
      return false;
    } finally {
      _isSending = false;
      notifyListeners();
    }
  }

  void _updateConversationLastMessage(DirectMessageItem msg) {
    final int idx = _conversations
        .indexWhere((ConversationItem c) => c.id == msg.conversationId);
    if (idx < 0) {
      loadConversations();
      return;
    }
    final ConversationItem current = _conversations[idx];
    final int unread = (msg.conversationId != _activeId && !msg.mine)
        ? current.unreadCount + 1
        : current.unreadCount;
    _conversations[idx] = current.copyWith(
      unreadCount: unread,
      updatedAt: msg.createdAt,
      lastMessage: ConversationLastMessage(
        id: msg.numericId,
        content: msg.deletedAt != null ? '' : msg.content,
        kind: msg.deletedAt != null ? 'deleted' : msg.kind,
        senderId: msg.sender?.id,
        createdAt: msg.createdAt,
        deleted: msg.deletedAt != null,
      ),
    );
    _sortConversations();
    notifyListeners();
  }

  Future<void> toggleReaction(String messageId, String emoji) async {
    try {
      final dynamic res = await ApiClient.instance.post(
        ApiEndpoints.messageReactions(messageId),
        body: <String, dynamic>{'emoji': emoji},
      );
      if (res is Map<String, dynamic> && res['reactions'] is List<dynamic>) {
        final List<MessageReactionItem> reactions =
            (res['reactions'] as List<dynamic>)
                .whereType<Map<String, dynamic>>()
                .map(MessageReactionItem.fromJson)
                .toList();
        final int idx =
            _messages.indexWhere((DirectMessageItem m) => m.id == messageId);
        if (idx >= 0) {
          _messages[idx] = _messages[idx].copyWith(reactions: reactions);
          notifyListeners();
        }
      }
    } catch (_) {}
  }

  Future<void> togglePin(DirectMessageItem msg) async {
    try {
      if (msg.pinned) {
        await ApiClient.instance.delete(ApiEndpoints.messagePin(msg.id));
      } else {
        await ApiClient.instance.post(ApiEndpoints.messagePin(msg.id));
      }
      final int idx =
          _messages.indexWhere((DirectMessageItem m) => m.id == msg.id);
      if (idx >= 0) {
        _messages[idx] = _messages[idx].copyWith(pinned: !msg.pinned);
        notifyListeners();
      }
      await loadDetailsExtras();
    } catch (_) {}
  }

  Future<void> deleteMessage(String messageId, String scope) async {
    try {
      await ApiClient.instance
          .delete('${ApiEndpoints.messageDetail(messageId)}?scope=$scope');
      _messages.removeWhere((DirectMessageItem m) => m.id == messageId);
      notifyListeners();
    } catch (e) {
      _error = e is ApiException ? e.message : e.toString();
      notifyListeners();
    }
  }

  Future<bool> forwardMessage(
      String messageId, List<String> conversationIds) async {
    try {
      await ApiClient.instance.post(
        ApiEndpoints.messageForward(messageId),
        body: <String, dynamic>{'conversationIds': conversationIds},
      );
      await loadConversations();
      return true;
    } catch (e) {
      _error = e is ApiException ? e.message : e.toString();
      notifyListeners();
      return false;
    }
  }

  Future<List<DirectMessageItem>> searchInChat(String query) async {
    final String? id = _activeId;
    if (id == null || query.trim().isEmpty) return <DirectMessageItem>[];
    final dynamic res = await ApiClient.instance.get(
      ApiEndpoints.messagesSearch(id),
      useCache: false,
      queryParams: <String, String>{'q': query.trim()},
    );
    if (res is Map<String, dynamic> && res['messages'] is List<dynamic>) {
      return (res['messages'] as List<dynamic>)
          .whereType<Map<String, dynamic>>()
          .map(DirectMessageItem.fromJson)
          .toList();
    }
    return <DirectMessageItem>[];
  }

  Future<List<AppUserBrief>> searchUsers(String query) async {
    final dynamic res = await ApiClient.instance.get(
      ApiEndpoints.messagesUsersSearch,
      useCache: false,
      queryParams: <String, String>{'q': query.trim()},
    );
    if (res is Map<String, dynamic> && res['users'] is List<dynamic>) {
      return (res['users'] as List<dynamic>)
          .whereType<Map<String, dynamic>>()
          .map(AppUserBrief.fromJson)
          .toList();
    }
    return <AppUserBrief>[];
  }

  Future<void> startDirectMessage(String userId) async {
    final dynamic res = await ApiClient.instance.post(
      ApiEndpoints.messagesCreateDm,
      body: <String, dynamic>{'userId': userId},
    );
    if (res is Map<String, dynamic> &&
        res['conversation'] is Map<String, dynamic>) {
      final ConversationItem conv =
          ConversationItem.fromJson(res['conversation'] as Map<String, dynamic>);
      _upsertConversation(conv);
      await selectConversation(conv.id);
    }
  }

  Future<ConversationItem?> createGroup({
    required String name,
    String? avatar,
    required List<String> memberIds,
    bool allowEmpty = false,
  }) async {
    final dynamic res = await ApiClient.instance.post(
      ApiEndpoints.messagesCreateGroup,
      body: <String, dynamic>{
        'name': name.trim(),
        if (avatar != null && avatar.trim().isNotEmpty) 'avatar': avatar.trim(),
        'memberIds': memberIds,
        if (allowEmpty) 'allowEmpty': true,
      },
    );
    if (res is Map<String, dynamic> &&
        res['conversation'] is Map<String, dynamic>) {
      final ConversationItem conv =
          ConversationItem.fromJson(res['conversation'] as Map<String, dynamic>);
      _upsertConversation(conv);
      await selectConversation(conv.id);
      return conv;
    }
    return null;
  }

  Future<void> updateGroup({String? name, String? avatar}) async {
    final String? id = _activeId;
    if (id == null) return;
    final dynamic res = await ApiClient.instance.patch(
      ApiEndpoints.messagesConversation(id),
      body: <String, dynamic>{
        if (name != null) 'name': name,
        if (avatar != null) 'avatar': avatar,
      },
    );
    if (res is Map<String, dynamic> &&
        res['conversation'] is Map<String, dynamic>) {
      _activeConversation =
          ConversationItem.fromJson(res['conversation'] as Map<String, dynamic>);
      _upsertConversation(_activeConversation!);
    }
  }

  Future<void> addMember(String userId) async {
    final String? id = _activeId;
    if (id == null) return;
    await ApiClient.instance.post(
      ApiEndpoints.messagesConversationMembers(id),
      body: <String, dynamic>{'userId': userId},
    );
    await loadConversationDetails(id);
  }

  Future<void> setMemberRole(String userId, String role) async {
    final String? id = _activeId;
    if (id == null) return;
    await ApiClient.instance.patch(
      ApiEndpoints.messagesConversationMember(id, userId),
      body: <String, dynamic>{'role': role},
    );
    await loadConversationDetails(id);
  }

  Future<void> removeMember(String userId) async {
    final String? id = _activeId;
    if (id == null) return;
    await ApiClient.instance
        .delete(ApiEndpoints.messagesConversationMember(id, userId));
    await loadConversationDetails(id);
  }

  Future<String?> rotateInvite() async {
    final String? id = _activeId;
    if (id == null) return null;
    final dynamic res = await ApiClient.instance
        .post(ApiEndpoints.messagesConversationInvite(id));
    if (res is Map<String, dynamic>) {
      final String? code = res['inviteCode']?.toString();
      if (_activeConversation != null && code != null) {
        _activeConversation = _activeConversation!.copyWith(inviteCode: code);
        _upsertConversation(_activeConversation!);
      }
      return code;
    }
    return null;
  }

  Future<void> joinInvite(String code) async {
    final dynamic res = await ApiClient.instance
        .post(ApiEndpoints.messagesInviteJoin(code.trim()));
    if (res is Map<String, dynamic> &&
        res['conversation'] is Map<String, dynamic>) {
      final ConversationItem conv =
          ConversationItem.fromJson(res['conversation'] as Map<String, dynamic>);
      _upsertConversation(conv);
      await selectConversation(conv.id);
    }
  }

  Future<void> leaveGroup() async {
    final String? id = _activeId;
    if (id == null) return;
    await ApiClient.instance.post(ApiEndpoints.messagesConversationLeave(id));
    _conversations.removeWhere((ConversationItem c) => c.id == id);
    clearActiveConversation();
  }

  void noteTyping() {
    final DateTime now = DateTime.now();
    if (now.difference(_lastTypingSent).inMilliseconds >= 1800) {
      _lastTypingSent = now;
      sendTyping(true);
    }
    _typingStopTimer?.cancel();
    _typingStopTimer = Timer(const Duration(seconds: 3), () => sendTyping(false));
  }

  void sendTyping(bool isTyping) {
    final String? id = _activeId;
    if (id == null) return;
    _sendWs(<String, dynamic>{
      'type': 'typing',
      'conversationId': id,
      'isTyping': isTyping,
    });
  }

  void _sendWs(Map<String, dynamic> payload) {
    try {
      _ws?.sink.add(jsonEncode(payload));
    } catch (_) {}
  }

  void _ensureLifecycleObserver() {
    if (_observingLifecycle) return;
    try {
      WidgetsBinding.instance.addObserver(this);
      _observingLifecycle = true;
    } catch (_) {}
  }

  void connectWebSocket() {
    _ensureLifecycleObserver();
    _wsRefused = false;
    _wsAttempts = 0;
    _openWebSocket();
  }

  void _openWebSocket() {
    final String? token = ApiClient.instance.authToken;
    if (token == null || token.isEmpty || _wsRefused) return;
    disconnectWebSocket(resetStatus: false);
    final int epoch = _wsEpoch;

    final Uri base = Uri.parse(ApiClient.instance.baseUrl);
    final String scheme = base.scheme == 'https' ? 'wss' : 'ws';
    final Uri wsUri = base.replace(scheme: scheme, path: ApiEndpoints.messagesWs);

    _wsStatus = 'Connecting...';
    notifyListeners();
    IOWebSocketChannel? opening;
    try {
      opening = IOWebSocketChannel.connect(
        wsUri,
        headers: ApiClient.instance.authHeaders,
        connectTimeout: const Duration(seconds: 10),
      );
    } catch (_) {
      _scheduleReconnect();
      return;
    }
    final IOWebSocketChannel channel = opening;
    _ws = channel;

    _wsSub = channel.stream.listen(
      (dynamic raw) {
        if (epoch != _wsEpoch || !identical(_ws, channel)) return;
        try {
          final dynamic decoded = jsonDecode(raw.toString());
          if (decoded is Map<String, dynamic>) {
            _handleWsEvent(decoded);
          }
        } catch (_) {}
      },
      onError: (Object error) {
        if (epoch != _wsEpoch || !identical(_ws, channel)) return;
        _handleWsFailure(error);
      },
      onDone: () {
        if (epoch != _wsEpoch || !identical(_ws, channel)) return;
        _handleWsFailure(null);
      },
    );

    channel.ready.then((_) {
      if (epoch != _wsEpoch || !identical(_ws, channel)) return;
      _markWsLive();
    }).catchError((Object error) {
      if (epoch != _wsEpoch || !identical(_ws, channel)) return;
      _handleWsFailure(error);
    });
  }

  void _markWsLive() {
    if (_wsLive || _ws == null) return;
    _wsLive = true;
    _wsStatus = 'Live';
    _wsAttempts = 0;
    _sendWs(<String, dynamic>{'type': 'delivered'});
    _wsPingTimer?.cancel();
    _wsPingTimer = Timer.periodic(const Duration(seconds: 25), (_) {
      _sendWs(<String, dynamic>{'type': 'ping'});
    });
    notifyListeners();
  }

  int? _wsErrorStatus(Object? error) {
    if (error == null) return null;
    final String text = error.toString();
    final RegExpMatch? match = RegExp(
      r'(?:status code|HTTP|status)\s*[:=]?\s*(401|403)\b',
      caseSensitive: false,
    ).firstMatch(text);
    if (match != null) return int.parse(match.group(1)!);
    return null;
  }

  void _handleWsFailure(Object? error) {
    if (_wsRefused) return;
    final int? status = _wsErrorStatus(error);
    if (status == 401 || status == 403) {
      _wsRefused = true;
      _wsReconnectTimer?.cancel();
      _wsReconnectTimer = null;
      _wsPingTimer?.cancel();
      _wsPingTimer = null;
      _wsAttempts = 0;
      _wsEpoch++;
      _wsLive = false;
      _wsStatus = 'Offline';
      final StreamSubscription<dynamic>? sub = _wsSub;
      _wsSub = null;
      if (sub != null) unawaited(sub.cancel());
      final WebSocketChannel? channel = _ws;
      _ws = null;
      try {
        channel?.sink.close();
      } catch (_) {}
      notifyListeners();
      return;
    }
    _scheduleReconnect();
  }

  void _scheduleReconnect() {
    if (_wsRefused) return;
    disconnectWebSocket(resetStatus: false);
    _wsPingTimer?.cancel();
    _wsReconnectTimer?.cancel();
    _wsStatus = 'Reconnecting...';
    notifyListeners();
    final int seconds = min(20, 1 << min(4, _wsAttempts));
    _wsAttempts += 1;
    _wsReconnectTimer = Timer(Duration(seconds: seconds), () {
      _wsReconnectTimer = null;
      final String? token = ApiClient.instance.authToken;
      if (token != null && token.isNotEmpty && !_wsRefused) {
        _openWebSocket();
      }
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && _wsRefused) {
      connectWebSocket();
    }
  }

  /// Drops the failed copy of a message whose text went back to the composer,
  /// so sending it again does not leave two bubbles.
  void discardFailed(String content) {
    final int before = _messages.length;
    _messages.removeWhere((DirectMessageItem m) =>
        m.failed && m.content.trim() == content.trim());
    if (_messages.length != before) notifyListeners();
  }

  /// Applies a read/delivered receipt to existing messages only.
  /// Never reloads the list (that could drop or duplicate messages).
  void applyReceiptEvent(Map<String, dynamic> event) {
    final String type = event['type']?.toString() ?? '';
    // Older servers do not say who read the chat, so ask for the receipts.
    if (type == 'read.updated' && event['readerId'] == null) {
      final String? id = _activeId;
      if (id != null) {
        unawaited(loadMessages(id).catchError((Object _) {}));
      }
      return;
    }
    final bool seen = type == 'read.updated';
    final String? convId = event['conversationId']?.toString();
    if (convId != null && convId.isNotEmpty && convId != _activeId) {
      return;
    }
    final String reader =
        event['readerId']?.toString() ?? currentUserId ?? 'seen';
    final bool mineRead = currentUserId != null && reader == currentUserId;
    final int? lastRead = int.tryParse(
        (event['lastReadMessageId'] ?? event['last_read_message_id'] ?? '')
            .toString());
    final Set<String> ids = <String>{};
    final dynamic single = event['messageId'] ?? event['id'];
    if (single != null && single.toString().isNotEmpty) {
      ids.add(single.toString());
    }
    if (event['messageIds'] is List<dynamic>) {
      ids.addAll((event['messageIds'] as List<dynamic>)
          .map((dynamic e) => e.toString()));
    }
    List<dynamic>? deliveredTo;
    List<dynamic>? seenBy;
    if (event['message'] is Map<String, dynamic>) {
      final DirectMessageItem m = DirectMessageItem.fromJson(
          event['message'] as Map<String, dynamic>);
      ids.add(m.id);
      deliveredTo = m.deliveredTo;
      seenBy = m.seenBy;
    }
    if (event['deliveredTo'] is List<dynamic>) {
      deliveredTo = event['deliveredTo'] as List<dynamic>;
    }
    if (event['seenBy'] is List<dynamic>) {
      seenBy = event['seenBy'] as List<dynamic>;
    }
    if (ids.isEmpty && lastRead == null && deliveredTo == null && seenBy == null) {
      // Bare delivered.updated (only a timestamp): messages from others
      // were delivered to me. Mark those already loaded.
      final List<DirectMessageItem> updated = applyReceiptsToMessages(
        _messages
            .where((DirectMessageItem m) => !m.mine)
            .map((DirectMessageItem m) => m.copyWith())
            .toList(),
        messageIds: _messages
            .where((DirectMessageItem m) => !m.mine)
            .map((DirectMessageItem m) => m.id)
            .toSet(),
        seen: false,
        marker: currentUserId ?? 'delivered',
      );
      final Map<String, DirectMessageItem> byId = <String, DirectMessageItem>{
        for (final DirectMessageItem m in updated) m.id: m,
      };
      for (int i = 0; i < _messages.length; i++) {
        final DirectMessageItem? u = byId[_messages[i].id];
        if (u != null) _messages[i] = u;
      }
      if (updated.isNotEmpty) notifyListeners();
      return;
    }
    // My own read receipt must not mark my sent messages as seen by me.
    if (seen && mineRead && ids.isEmpty && deliveredTo == null && seenBy == null) {
      final String? id = _activeId;
      if (id != null) {
        final int idx = _conversations
            .indexWhere((ConversationItem c) => c.id == id);
        if (idx >= 0 && _conversations[idx].unreadCount > 0) {
          _conversations[idx] =
              _conversations[idx].copyWith(unreadCount: 0);
        }
        notifyListeners();
      }
      return;
    }
    final List<DirectMessageItem> updated = applyReceiptsToMessages(
      _messages,
      lastReadMessageId: lastRead,
      messageIds: ids.isEmpty ? null : ids,
      seen: seen,
      marker: reader,
      deliveredTo: deliveredTo,
      seenBy: seenBy,
    );
    _messages
      ..clear()
      ..addAll(updated);
    notifyListeners();
  }

  void _handleWsEvent(Map<String, dynamic> event) {
    final String type = event['type']?.toString() ?? '';
    switch (type) {
      case 'hello':
        _markWsLive();
        if (event['presence'] is Map<String, dynamic>) {
          final Map<String, dynamic> map =
              event['presence'] as Map<String, dynamic>;
          for (final MapEntry<String, dynamic> e in map.entries) {
            _presence[e.key] = e.value.toString();
          }
          notifyListeners();
        }
        break;
      case 'presence':
        final String uid = event['userId']?.toString() ?? '';
        if (uid.isNotEmpty) {
          _presence[uid] = event['status']?.toString() ?? 'offline';
          notifyListeners();
        }
        break;
      case 'typing':
        if (event['conversationId']?.toString() == _activeId &&
            event['user'] is Map<String, dynamic>) {
          final Map<String, dynamic> u =
              event['user'] as Map<String, dynamic>;
          final String uid = u['id']?.toString() ?? '';
          if (uid.isEmpty || uid == currentUserId) return;
          if (event['isTyping'] == true) {
            _typingUsers[uid] =
                u['displayName']?.toString() ?? u['username']?.toString() ?? 'Someone';
            _typingTimers[uid]?.cancel();
            _typingTimers[uid] = Timer(const Duration(seconds: 4), () {
              _typingUsers.remove(uid);
              notifyListeners();
            });
          } else {
            _typingUsers.remove(uid);
            _typingTimers[uid]?.cancel();
          }
          notifyListeners();
        }
        break;
      case 'message.created':
        if (event['message'] is Map<String, dynamic>) {
          final DirectMessageItem msg = DirectMessageItem.fromJson(
              event['message'] as Map<String, dynamic>);
          if (msg.conversationId == _activeId &&
              !_messages.any((DirectMessageItem m) => m.id == msg.id)) {
            _messages.add(msg);
            _messages.sort(DirectMessageItem.compareInChat);
            markRead();
          }
          _updateConversationLastMessage(msg);
        }
        break;
      case 'message.updated':
        if (event['message'] is Map<String, dynamic>) {
          final DirectMessageItem updated = DirectMessageItem.fromJson(
              event['message'] as Map<String, dynamic>);
          final int idx =
              _messages.indexWhere((DirectMessageItem m) => m.id == updated.id);
          if (idx >= 0) {
            _messages[idx] = updated;
            notifyListeners();
          }
        }
        break;
      case 'message.deleted':
        final String msgId = event['messageId']?.toString() ?? '';
        _messages.removeWhere((DirectMessageItem m) => m.id == msgId);
        notifyListeners();
        break;
      case 'message.reactions':
        final String msgId = event['messageId']?.toString() ?? '';
        if (event['reactions'] is List<dynamic>) {
          final int idx =
              _messages.indexWhere((DirectMessageItem m) => m.id == msgId);
          if (idx >= 0) {
            _messages[idx] = _messages[idx].copyWith(
              reactions: (event['reactions'] as List<dynamic>)
                  .whereType<Map<String, dynamic>>()
                  .map(MessageReactionItem.fromJson)
                  .toList(),
            );
            notifyListeners();
          }
        }
        break;
      case 'message.pinned':
      case 'message.unpinned':
        final String msgId = event['messageId']?.toString() ?? '';
        final int idx =
            _messages.indexWhere((DirectMessageItem m) => m.id == msgId);
        if (idx >= 0) {
          _messages[idx] =
              _messages[idx].copyWith(pinned: type == 'message.pinned');
          notifyListeners();
        }
        if (event['conversationId']?.toString() == _activeId) {
          loadDetailsExtras();
        }
        break;
      case 'read.updated':
      case 'delivered.updated':
        applyReceiptEvent(event);
        break;
      case 'conversation.created':
      case 'conversation.updated':
        if (event['conversation'] is Map<String, dynamic>) {
          final ConversationItem conv = ConversationItem.fromJson(
              event['conversation'] as Map<String, dynamic>);
          _upsertConversation(conv);
          if (conv.id == _activeId) {
            _activeConversation = conv;
            notifyListeners();
          }
        } else {
          loadConversations();
        }
        break;
      case 'conversation.removed':
        final String cid = event['conversationId']?.toString() ?? '';
        _conversations.removeWhere((ConversationItem c) => c.id == cid);
        if (cid == _activeId) clearActiveConversation();
        notifyListeners();
        break;
      case 'conversation.members':
        if (event['conversationId']?.toString() == _activeId) {
          loadConversationDetails(_activeId!);
        }
        break;
    }
  }

  void disconnectWebSocket({bool resetStatus = true}) {
    _wsEpoch++;
    _wsLive = false;
    _wsReconnectTimer?.cancel();
    _wsReconnectTimer = null;
    _wsPingTimer?.cancel();
    _wsPingTimer = null;
    final StreamSubscription<dynamic>? sub = _wsSub;
    _wsSub = null;
    sub?.cancel();
    try {
      _ws?.sink.close();
    } catch (_) {}
    _ws = null;
    if (resetStatus) {
      _wsStatus = 'Offline';
      notifyListeners();
    }
  }

  @override
  void dispose() {
    if (_observingLifecycle) {
      try {
        WidgetsBinding.instance.removeObserver(this);
      } catch (_) {}
      _observingLifecycle = false;
    }
    disconnectWebSocket(resetStatus: false);
    _typingStopTimer?.cancel();
    for (final Timer t in _typingTimers.values) {
      t.cancel();
    }
    super.dispose();
  }
}
