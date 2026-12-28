class ApiEndpoints {
  ApiEndpoints._();


  static const String prodBaseUrl = 'https://moonstomper.onrender.com';
  static const String localBaseUrl = 'http://localhost:9303';
  // Override for local testing: flutter run --dart-define=API_BASE_URL=http://localhost:9303
  static String defaultBaseUrl =
      const String.fromEnvironment('API_BASE_URL', defaultValue: prodBaseUrl);

  static const List<String> clusterCandidates = <String>[
    'https://moonstomper.onrender.com',
    'https://moonstomper2.onrender.com',
    'https://moonstomper3.onrender.com',
    'https://moonstomper4.onrender.com',
    'https://moonstomper5.onrender.com',
    'https://moonstomper6.onrender.com',
  ];


  static const String authUser = '/auth/user';
  static const String authLogin = '/auth/login';
  static const String authLogout = '/auth/logout';
  static const String authAppLogin = '/auth/app-login';
  static const String authDevice = '/auth/device';
  static const String authTestLogin = '/auth/test-login';
  static const String devLogin = '/api/dev/login';
  static const String devStatus = '/api/dev/status';

  static const String accountSignupRequest = '/api/account/signup/request';
  static const String accountSignupVerify = '/api/account/signup/verify';
  static const String accountLogin = '/api/account/login';
  static const String accountResetRequest = '/api/account/reset/request';
  static const String accountResetVerify = '/api/account/reset/verify';
  static const String accountMe = '/api/account/me';
  static const String accountProfile = '/api/account/profile';
  static const String accountPasswordRequest = '/api/account/password/request';
  static const String accountPasswordVerify = '/api/account/password/verify';
  static const String accountLogout = '/api/account/logout';

  static const String messagesWs = '/ws/messages';
  static const String messagesUploads = '/api/messages/uploads';
  static String messageAttachmentFile(String id) => '/api/messages/attachments/$id/file';
  static const String messagesConversations = '/api/messages/conversations';
  static const String messagesCreateDm = '/api/messages/conversations/dm';
  static const String messagesCreateGroup = '/api/messages/conversations/group';
  static String messagesConversation(String id) => '/api/messages/conversations/$id';
  static String messagesConversationMembers(String id) => '/api/messages/conversations/$id/members';
  static String messagesConversationMember(String id, String userId) =>
      '/api/messages/conversations/$id/members/$userId';
  static String messagesConversationLeave(String id) => '/api/messages/conversations/$id/leave';
  static String messagesConversationInvite(String id) => '/api/messages/conversations/$id/invite';
  static String messagesInvite(String code) => '/api/messages/invites/$code';
  static String messagesInviteJoin(String code) => '/api/messages/invites/$code/join';
  static String messagesList(String id) => '/api/messages/conversations/$id/messages';
  static String messagesSearch(String id) => '/api/messages/conversations/$id/messages/search';
  static String messagesRead(String id) => '/api/messages/conversations/$id/read';
  static String messagesCall(String id) => '/api/messages/conversations/$id/call';
  static String messagesMedia(String id) => '/api/messages/conversations/$id/media';
  static String messagesPins(String id) => '/api/messages/conversations/$id/pins';
  static const String messagesUsersSearch = '/api/messages/users/search';
  static String messageDetail(String messageId) => '/api/messages/messages/$messageId';
  static String messageReactions(String messageId) => '/api/messages/messages/$messageId/reactions';
  static String messagePin(String messageId) => '/api/messages/messages/$messageId/pin';
  static String messageForward(String messageId) => '/api/messages/messages/$messageId/forward';
  static const String messagesBlocks = '/api/messages/blocks';
  static String messagesBlock(String userId) =>
      '/api/messages/blocks/${Uri.encodeComponent(userId)}';


  static const String userProfile = '/api/user/profile';
  static const String wwmSnapshot = '/api/wwm/snapshot';
  static const String wwmBuilds = '/api/wwm/builds';
  static String wwmBuild(String id) => '/api/wwm/builds/${Uri.encodeComponent(id)}';
  static String wwmBuildRoleInfo(String id) =>
      '/api/wwm/builds/${Uri.encodeComponent(id)}/role-info';
  static const String wwmLink = '/api/wwm/link';
  static const String wwmMeta = '/api/wwm/meta';
  static const String wwmSiteRecipe = '/api/wwm/site-recipe';
  static const String userProfileUpdate = '/api/user/profile/update';
  static const String botMetadata = '/api/bot/metadata';
  static const String userVacationStart = '/api/user/vacation/start';
  static const String userVacationExtend = '/api/user/vacation/extend';
  static const String userVacationEnd = '/api/user/vacation/end';
  static const String userChat = '/api/user/chat';
  static const String userChatHistory = '/api/user/chat/history';
  static const String userChatClear = '/api/user/chat/clear';
  static const String userMemories = '/api/user/memory';
  static const String userMemory = '/api/user/memory';
  static String userMemoryDetail(int id) => '/api/user/memory/$id';
  static const String userActivity = '/api/user/activity';
  static const String userCommands = '/api/user/commands';
  static const String userKeys = '/api/user/keys';
  static const String userKeysSubmit = '/api/user/keys/submit';
  static const String userKeysToggle = '/api/user/keys/toggle';
  static String userKey(String id) => '/api/user/keys/$id';


  static const String userEvents = '/api/user-events';
  static String eventSignup(String id) => '/api/user-events/$id/register';
  static String eventRegister(String id) => '/api/user-events/$id/register';
  static String eventWithdraw(String id) => '/api/user-events/$id/cancel';
  static String eventCancel(String id) => '/api/user-events/$id/cancel';
  static String eventRoster(String id) => '/api/events/$id/roster';
  static String eventGiveawayDraw(String id) => '/api/events/$id/giveaway/draw';
  static const String playerSearch = '/api/player-search';


  static const String wikiPages = '/api/wiki/pages';
  static const String wikiUserRole = '/api/wiki/users/role';
  static const String wikiCategories = '/api/wiki/categories';
  static const String wikiSearch = '/api/wiki/search';
  static const String wikiCreateCategory = '/api/wiki/categories';
  static const String wikiCreatePage = '/api/wiki/pages';
  static String wikiPage(String slug) => '/api/wiki/pages/$slug';
  static String wikiUpdatePage(String id) => '/api/wiki/pages/$id';
  static String wikiDeletePage(String id) => '/api/wiki/pages/$id';
  static String wikiEditPage(String id) => '/api/wiki/pages/$id/edit-request';
  static String wikiHistory(String slug) => '/api/wiki/page/$slug/history';
  static String wikiComments(String id) => '/api/wiki/pages/$id/comments';
  static String wikiReactions(String id) => '/api/wiki/pages/$id/reactions';
  static String wikiLock(String id) => '/api/wiki/pages/$id/lock';
  static String wikiPageLock(String id) => '/api/wiki/pages/$id/lock';
  static String wikiPageVerify(String id) => '/api/wiki/pages/$id/verify';
  static String wikiPagePin(String id) => '/api/wiki/pages/$id/pin';
  static String wikiPageStatus(String id) => '/api/wiki/pages/$id/status';
  static String wikiDeleteComment(String commentId) => '/api/wiki/comments/$commentId';
  static const String wikiMedia = '/api/wiki/media';
  static const String wikiMediaList = '/api/wiki/media';
  static const String wikiMediaUpload = '/api/wiki/media/upload';
  static String wikiMediaDelete(String id) => '/api/wiki/media/$id';
  static String wikiVersions(String id) => '/api/wiki/pages/$id/versions';
  static String wikiVersionDetail(String id) => '/api/wiki/versions/$id';
  static String wikiRollback(String id) => '/api/wiki/pages/$id/rollback';
  static const String wikiChanges = '/api/wiki/changes';
  static String wikiChangeApprove(String id) => '/api/wiki/changes/$id/approve';
  static String wikiChangeReject(String id) => '/api/wiki/changes/$id/reject';
  static const String wikiAdminStats = '/api/wiki/admin/stats';
  static const String wikiAiStats = '/api/wiki/ai/stats';
  static const String wikiAiProposals = '/api/wiki/ai/proposals';
  static String wikiAiApprove(String id) => '/api/wiki/ai/proposals/$id/approve';
  static String wikiAiReject(String id) => '/api/wiki/ai/proposals/$id/reject';
  static const String wikiAiReindex = '/api/wiki/ai/reindex';
  static const String wikiCategoriesBulkReorder =
      '/api/wiki/categories/bulk/reorder';
  static const String wikiPagesBulkReorder = '/api/wiki/pages/bulk/reorder';


  static const String tournamentsList = '/api/tournaments';
  static String tournament(String eventId) => '/api/tournament/$eventId';
  static String tournamentConfirmRoles(String eventId) => '/api/tournament/$eventId/3v3/confirm-roles';
  static String tournamentGenerateTeams(String eventId) => '/api/tournament/$eventId/3v3/generate-teams';
  static String tournamentGenerateMatches(String eventId) => '/api/tournament/$eventId/generate-matches';
  static String tournamentDeclareWinner(String eventId) => '/api/tournament/$eventId/declare-winner';
  static String tournamentCancelMatch(String eventId) => '/api/tournament/$eventId/cancel-match';
  static String tournamentReopenMatch(String eventId) => '/api/tournament/$eventId/reopen-match';
  static String tournamentEnd(String eventId) => '/api/tournament/$eventId/end';
  static String tournamentRestart(String eventId) => '/api/tournament/$eventId/restart';
  static String tournamentSkipCooldown(String eventId) => '/api/tournament/$eventId/skip-cooldown';
  static String tournamentJudges(String eventId) => '/api/tournament/$eventId/judges';
  static String tournamentJudge(String eventId, String judgeUserId) => '/api/tournament/$eventId/judges/${Uri.encodeComponent(judgeUserId)}';


  static const String myGuilds = '/api/my-guilds';
  static String guildOverview(String id) => '/api/guild/$id/overview';
  static String guildMembers(String id) => '/api/guild/$id/members';
  static String guildCommands(String id) => '/api/guild/$id/commands';
  static String guildSettings(String id) => '/api/guild/$id/settings';
  static String guildAnalytics(String id) => '/api/guild/$id/analytics';
  static String guildVacationClear(String id) => '/api/guild/$id/vacation/clear';
  static String guildRequestModule(String id) => '/api/guild/$id/request-module';
  static String guildResolveModuleRequest(String id) =>
      '/api/guild/$id/resolve-module-request';
  static String guildEvents(String id) => '/api/guild/$id/events';
  static String guildEvent(String guildId, String eventId) => '/api/guild/$guildId/events/$eventId';
  static String eventAnnounce(String guildId, String eventId) => '/api/guild/$guildId/events/$eventId/announce';
  static String guildChannelsAndRoles(String guildId) =>
      '/api/guild/$guildId/channels-and-roles';
  static String guildEventTemplates(String guildId) =>
      '/api/guild/$guildId/event-templates';
  static String guildEventTemplate(String guildId, String templateId) =>
      '/api/guild/$guildId/event-templates/$templateId';
  static String guildEventParticipant(
          String guildId, String eventId, String userId) =>
      '/api/guild/$guildId/events/$eventId/participants/$userId';
  static String guildEventJudges(String guildId, String eventId) =>
      '/api/guild/$guildId/events/$eventId/judges';
  static String guildEventJudge(
          String guildId, String eventId, String userId) =>
      '/api/guild/$guildId/events/$eventId/judges/$userId';
  static String guildEventExport(
          String guildId, String eventId, String format) =>
      '/api/guild/$guildId/events/$eventId/export?format=$format';
  static const String stickers = '/api/stickers';
  static String stickerFile(String id) => '/api/stickers/$id/file';
  static String stickerDelete(String id) => '/api/stickers/$id';
  static String emojiList(String guildId) =>
      '/api/emoji/list?guild_id=${Uri.encodeComponent(guildId)}';
  static const String emojiUpload = '/api/emoji/upload';
  static String emojiDelete(String id, String guildId) =>
      '/api/emoji/$id?guild_id=${Uri.encodeComponent(guildId)}';


  static const String betaServers = '/api/beta/servers';
  static const String betaChatGuilds = '/api/beta/servers';
  static String betaChannels(String guildId) => '/api/beta/servers/$guildId/channels';
  static String betaChatChannels(String guildId) => '/api/beta/servers/$guildId/channels';
  static String betaMembers(String guildId) => '/api/beta/servers/$guildId/members';
  static String betaMessages(String guildId, String channelId, {int limit = 50, String? before, String? after}) {
    String u = '/api/beta/servers/$guildId/$channelId/messages?limit=$limit';
    if (before != null && before.isNotEmpty) u += '&before=$before';
    if (after != null && after.isNotEmpty) u += '&after=$after';
    return u;
  }
  static String betaChatMessages(String guildId, String channelId) =>
      betaMessages(guildId, channelId);
  static String betaSendMessage(String guildId, String channelId) =>
      '/api/beta/servers/$guildId/$channelId/messages';
  static String betaChatSend(String guildId, String channelId) =>
      '/api/beta/servers/$guildId/$channelId/messages';
  static String betaMessageDetail(String guildId, String channelId, String messageId) =>
      '/api/beta/servers/$guildId/$channelId/messages/$messageId';
  static String betaStream(String guildId, String channelId) =>
      '/api/beta/stream?guild=$guildId&channel=$channelId';
  static const String betaChatStream = '/api/beta/stream';
  static const String betaTranslate = '/api/beta/translate';
  static const String betaTranslateLangs = '/api/beta/translate/langs';
  static const String betaUnfurl = '/api/beta/unfurl';


  static String voiceChannels(String guildId) => '/api/beta/voice/discord/channels?guildId=$guildId';
  static const String voiceConnectBot = '/api/beta/voice/discord/connect';
  static const String voiceDisconnectBot = '/api/beta/voice/discord/disconnect';
  static String voiceBotStatus(String guildId) => '/api/beta/voice/discord/status?guildId=$guildId';
  static const String voiceIceServers = '/api/beta/voice/ice';
  static String voiceRoomJoin(String room) => '/api/beta/voice/$room/join';
  static String voiceRoomLeave(String room) => '/api/beta/voice/$room/leave';
  static String voiceRoomSignal(String room) => '/api/beta/voice/$room/signal';
  static String voiceRoomEvents(String room) => '/api/beta/voice/$room/events';
  static String voiceRoomInbox(String room, String peerId, int since) =>
      '/api/beta/voice/$room/inbox?peerId=$peerId&since=$since';
  static const String voiceStatus = '/api/beta/voice/discord/status';


  static String channelRead(String guildId, String channelId) =>
      '/api/notifications/channel-read?guild=$guildId&channel=$channelId';
  static const String postChannelRead = '/api/notifications/channel-read';


  static const String notifications = '/api/notifications/history';
  static const String notificationsHistory = '/api/notifications/history';
  static const String notificationsUnread = '/api/notifications/unread';
  static const String notificationsStream = '/api/notifications/stream';
  static const String notificationsUnreadCount = '/api/notifications/unread';
  static const String notificationsSettings = '/api/notifications/settings';
  static const String notificationsReadAll = '/api/notifications/history/read';
  static String notificationRead(String id) => '/api/notifications/history/read';
  static const String pushToken = '/api/notifications/tokens';
  static const String notificationsDeleteHistory = '/api/notifications/history';
  static const String notificationsLevels = '/api/notifications/levels';
  static const String notificationsMutes = '/api/notifications/mutes';
  static const String notificationsReset = '/api/notifications/settings/reset';
  static const String notificationsDiag = '/api/notifications/diag';


  static const String updateManifest = '/api/updates/manifest';
  static const String versionCheck = '/api/version/check';
  static const String downloadsInfo = '/api/downloads/info';
  static String downloadDirect(String target) => '/downloads/direct/$target';
  static const String webAppShell = 'https://moonstomper.onrender.com/';


  static const String mediaUpload = '/api/wiki/media/upload';
  static String mediaFile(String id) => '/v1/media/$id';
  static const String ownerStorageOverview = '/api/owner/storage/overview';
  static const String ownerStorageFiles = '/api/owner/storage/files';
  static String ownerStorageFile(String id) => '/api/owner/storage/files/$id';
  static const String ownerStorageBulkDelete = '/api/owner/storage/bulk-delete';
  static const String ownerStorageReconcile = '/api/owner/storage/reconcile';


  static String wikiSync(int since) => '/api/wiki/sync?since=$since';


  static const String botStatus = '/api/bot/status';
  static const String botAnalytics = '/api/bot/analytics';
  static const String systemStats = '/api/system/stats';
  static const String systemSyncStatus = '/api/system/sync-status';
  static const String bumpCacheVersion = '/api/system/bump-cache-version';
  static const String ownerKeys = '/api/owner/keys';
  static String ownerKeyRevoke(String id) => '/api/owner/keys/$id/revoke';
  static String ownerKeyRestore(String id) => '/api/owner/keys/$id/restore';
  static const String servers = '/api/servers';
  static String serverApprove(String id) => '/api/servers/$id/approve';
  static String serverBlock(String id) => '/api/servers/$id/block';
  static const String databaseStats = '/api/database/stats';
  static String databaseTable(String dbType, String tableName) =>
      '/api/database/tables/$dbType/$tableName';
  static String databaseExport(String dbType, String tableName, String format) =>
      '/api/database/export/$dbType/$tableName?format=$format';
  static const String ownerConsoleExec = '/api/owner/console/exec';
  static const String clusterTelemetry = '/api/cluster/telemetry';
  static String clusterPower(String action, String nodeId) =>
      '/api/cluster/$action/$nodeId';
  static String clusterNodeDetails(String nodeId) =>
      '/api/cluster/nodes/$nodeId/details';
  static String clusterNodeLogs(String nodeId, {int minutes = 15}) =>
      '/api/cluster/nodes/$nodeId/logs?minutes=$minutes&limit=200';
  static String botControl(String action) => '/api/bot/control/$action';
  static const String health = '/health';
  static const String version = '/api/version';
  static const String wsConsole = '/api/ws/console';

  static const String codes = '/api/codes';
  static const String codesStats = '/api/codes/stats';
  static String codeUsed(String code) => '/api/codes/${Uri.encodeComponent(code)}/used';
  static String codeReport(String code) => '/api/codes/${Uri.encodeComponent(code)}/report';
}
