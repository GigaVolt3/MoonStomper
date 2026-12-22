import 'dart:convert';
import 'dart:typed_data';

import 'package:crypto/crypto.dart' as crypto;

import '../../core/api/api_client.dart';

/// Inbuilt on-device OCR engine hook.
/// The concrete engine (ML Kit Text Recognition on mobile, ONNX PP-OCR or
/// Tesseract on desktop) is selected by the Phase 0 benchmark; whatever
/// engine is used, it must emit the shared extractor JSON schema:
/// {
///   rows: [{name_raw, position, level, online_status,
///           activity_value, hero_realm_clears, is_selected, card}],
///   page: {screenshot_owner_uid},
///   image_sha256: "hex of the original image bytes",
///   verification: {claimed_ign, claimed_uid}
/// }
/// The server recomputes verification from rows + UID and never runs OCR
/// on client-extracted submissions.
typedef GuildExtractionEngine = Future<Map<String, dynamic>> Function(
  List<int> imageBytes,
);

/// Client for guild activity screenshots + dynamic rewards.
///
/// Two submission paths, matching the server contract:
/// - Server-extracted: image only, server OCRs (same path as website).
/// - Client-extracted: inbuilt engine JSON + original image (storage/audit).
class GuildRewardsService {
  GuildRewardsService({ApiClient? api}) : _api = api ?? ApiClient.instance;

  final ApiClient _api;

  String _base(String guildId) => '/api/guilds/$guildId';

  /// Registered nameplate identity (IGN + UID) for the signed-in user.
  /// This is the single identity source - submissions normally omit
  /// ign/uid entirely and the server resolves them from the nameplate.
  Future<Map<String, dynamic>> getNameplate() async {
    final dynamic res = await _api.get('/api/guild-rewards/nameplate');
    return Map<String, dynamic>.from(res as Map);
  }

  Future<({String ign, String? uid})> _resolveIdentity(
      String? ign, String? uid) async {
    if (ign != null && ign.isNotEmpty) return (ign: ign, uid: uid);
    final plate = await getNameplate();
    final plateMap = plate['nameplate'] as Map? ?? const {};
    final plateIgn = plateMap['ign'] as String?;
    if (plateIgn == null || plateIgn.isEmpty) {
      throw const FormatException(
        'Set your game name on your nameplate first, then submissions need no IGN entry.',
      );
    }
    return (ign: plateIgn, uid: uid ?? plateMap['uid'] as String?);
  }

  /// Upload image for server-side extraction. Returns the queued report id;
  /// poll [getReport] until status leaves queued/processing.
  /// [ign]/[uid] are optional overrides; when omitted they resolve from
  /// the user's registered nameplate.
  Future<Map<String, dynamic>> submitScreenshotServer({
    required String guildId,
    required List<int> imageBytes,
    required String filename,
    String? ign,
    String? uid,
  }) async {
    final identity = await _resolveIdentity(ign, uid);
    final dynamic res = await _api.uploadMultipart(
      '${_base(guildId)}/activity/reports',
      fileBytes: imageBytes,
      filename: filename,
      fieldName: 'screenshot',
      fields: {
        'ign': identity.ign,
        if (identity.uid != null && identity.uid!.isNotEmpty)
          'uid': identity.uid!,
      },
    );
    return Map<String, dynamic>.from(res as Map);
  }

  /// Upload an inbuilt extraction (app/exe processing) for storage.
  /// Server validates schema + image hash and recomputes verification.
  Future<Map<String, dynamic>> submitClientExtraction({
    required String guildId,
    required List<int> imageBytes,
    required String filename,
    required Map<String, dynamic> extraction,
    String? ign,
    String? uid,
    String source = 'app',
  }) async {
    final identity = await _resolveIdentity(
      ign ?? extraction['verification']?['claimed_ign'] as String?,
      uid ?? extraction['verification']?['claimed_uid'] as String?,
    );
    // Bind the extraction to the exact uploaded bytes; the server rejects
    // a missing or mismatched hash.
    final String imageSha256 =
        crypto.sha256.convert(imageBytes).toString();
    final Map<String, dynamic> bound = Map<String, dynamic>.from(extraction)
      ..['image_sha256'] = imageSha256;
    final dynamic res = await _api.uploadMultipart(
      '${_base(guildId)}/activity/reports/client',
      fileBytes: imageBytes,
      filename: filename,
      fieldName: 'screenshot',
      fields: {
        'ign': identity.ign,
        if (identity.uid != null && identity.uid!.isNotEmpty)
          'uid': identity.uid!,
        'source': source,
        'extraction_json': jsonEncode(bound),
      },
    );
    return Map<String, dynamic>.from(res as Map);
  }

  /// Run the inbuilt engine on device, then submit client-extracted.
  Future<Map<String, dynamic>> submitWithInbuiltEngine({
    required String guildId,
    required List<int> imageBytes,
    required String filename,
    String? ign,
    String? uid,
    required GuildExtractionEngine engine,
    String source = 'app',
  }) async {
    final extraction = await engine(imageBytes);
    return submitClientExtraction(
      guildId: guildId,
      imageBytes: imageBytes,
      filename: filename,
      extraction: extraction,
      ign: ign,
      uid: uid,
      source: source,
    );
  }

  Future<Map<String, dynamic>> getReport(
      String guildId, String reportId) async {
    final dynamic res = await _api.get(
      '${_base(guildId)}/activity/reports/$reportId',
      useCache: false,
    );
    return Map<String, dynamic>.from(res as Map);
  }

  /// R6: the original screenshot for an admin spot-check. The endpoint is
  /// guild-member gated; no download/share button is shown in the UI.
  Future<Uint8List> getReportImage(String guildId, String reportId) {
    return _api.getBytes(
      '${_base(guildId)}/activity/reports/$reportId/image',
    );
  }

  /// R6: re-read a client-extracted screenshot on the server. The report id
  /// is unchanged; the response only compares fresh OCR with stored rows.
  Future<Map<String, dynamic>> auditReocr(
      String guildId, String reportId) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/activity/reports/$reportId/audit-reocr',
      body: const <String, dynamic>{},
    );
    return Map<String, dynamic>.from(res as Map);
  }

  /// Newest reports for the admin review queue (R6).
  Future<Map<String, dynamic>> listReports(
    String guildId, {
    String? status,
    int limit = 50,
  }) async {
    final dynamic res = await _api.get(
      '${_base(guildId)}/activity/reports',
      queryParams: <String, String>{
        if (status != null && status.isNotEmpty) 'status': status,
        'limit': '$limit',
      },
      useCache: false,
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> confirmReport(
      String guildId, String reportId) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/activity/reports/$reportId/confirm',
      body: <String, dynamic>{},
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> getOverview(String guildId,
      {String? week}) async {
    final dynamic res = await _api.get(
      '${_base(guildId)}/activity/overview',
      queryParams: week == null ? null : {'week': week},
    );
    return Map<String, dynamic>.from(res as Map);
  }

  /// Guilds the user can see, with their membership status per guild.
  Future<Map<String, dynamic>> getMyGuilds() async {
    final dynamic res =
        await _api.get('/api/guild-rewards/my-guilds', useCache: false);
    return Map<String, dynamic>.from(res as Map);
  }

  /// Ask the guild leaders to accept this user.
  Future<Map<String, dynamic>> requestMembership(String guildId) async {
    final dynamic res = await _api.post(
        '${_base(guildId)}/activity/membership/request',
        body: <String, dynamic>{});
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> getMyStatus(String guildId) async {
    final dynamic res = await _api.get(
      '${_base(guildId)}/activity/my-status',
      useCache: false,
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> listCampaigns(String guildId,
      {String? status}) async {
    final dynamic res = await _api.get(
      '${_base(guildId)}/rewards/campaigns',
      queryParams: status == null ? null : {'status': status},
      useCache: false,
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> getDeadline(String guildId) async {
    final dynamic res = await _api.get(
      '${_base(guildId)}/activity/deadline',
      useCache: false,
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> createCampaign(
    String guildId,
    Map<String, dynamic> body,
  ) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/rewards/campaigns',
      body: body,
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> updateCampaign(
    String guildId,
    String campaignId,
    Map<String, dynamic> body,
  ) async {
    final dynamic res = await _api.patch(
      '${_base(guildId)}/rewards/campaigns/$campaignId',
      body: body,
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> openCampaign(
      String guildId, String campaignId) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/rewards/campaigns/$campaignId/open',
      body: const <String, dynamic>{},
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> addItem(
    String guildId,
    String campaignId,
    Map<String, dynamic> item,
  ) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/rewards/campaigns/$campaignId/items',
      body: item,
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> updateItem(
    String guildId,
    String campaignId,
    String itemId,
    Map<String, dynamic> body,
  ) async {
    final dynamic res = await _api.patch(
      '${_base(guildId)}/rewards/campaigns/$campaignId/items/$itemId',
      body: body,
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> deleteItem(
    String guildId,
    String campaignId,
    String itemId,
  ) async {
    final dynamic res = await _api.delete(
      '${_base(guildId)}/rewards/campaigns/$campaignId/items/$itemId',
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> distribute(
      String guildId, String claimId) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/rewards/claims/$claimId/distribute',
      body: const <String, dynamic>{},
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> release(String guildId, String claimId) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/rewards/claims/$claimId/release',
      body: const <String, dynamic>{},
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> previewEligible(
    String guildId,
    Map<String, dynamic> criteria,
  ) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/rewards/preview-eligible',
      body: <String, dynamic>{'criteria': criteria},
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> listMemberships(String guildId,
      {String? status}) async {
    final dynamic res = await _api.get(
      '${_base(guildId)}/rewards/memberships',
      queryParams: status == null ? null : {'status': status},
      useCache: false,
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> reviewMembership(
    String guildId,
    String targetUserId, {
    required bool approve,
  }) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/rewards/memberships/$targetUserId/review',
      body: <String, dynamic>{'approve': approve},
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> resolveRow(
    String guildId,
    String reportId,
    int rowIndex,
    String name,
  ) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/activity/reports/$reportId/rows/$rowIndex/resolve',
      body: <String, dynamic>{'name': name},
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> buildLock(String guildId,
      {String? weekKey}) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/activity/weekly/build-lock',
      body: <String, dynamic>{
        if (weekKey != null && weekKey.isNotEmpty) 'weekKey': weekKey,
      },
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> listActivityWeeks(String guildId) async {
    final dynamic res = await _api.get(
      '${_base(guildId)}/activity/weeks',
      useCache: false,
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> listActivityPlayers(
    String guildId, {
    required String weekKey,
  }) async {
    final dynamic res = await _api.get(
      '${_base(guildId)}/activity/players',
      queryParams: <String, String>{'week': weekKey},
      useCache: false,
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> createSchedule(
    String guildId,
    Map<String, dynamic> schedule,
  ) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/rewards/schedules',
      body: schedule,
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> listSchedules(String guildId) async {
    final dynamic res = await _api.get(
      '${_base(guildId)}/rewards/schedules',
      useCache: false,
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> toggleSchedule(
    String guildId,
    String scheduleId, {
    required bool enabled,
  }) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/rewards/schedules/$scheduleId/toggle',
      body: <String, dynamic>{'enabled': enabled},
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> generateSchedule(
    String guildId,
    String scheduleId,
  ) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/rewards/schedules/$scheduleId/generate',
      body: <String, dynamic>{},
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> deleteSchedule(
    String guildId,
    String scheduleId,
  ) async {
    final dynamic res = await _api.delete(
      '${_base(guildId)}/rewards/schedules/$scheduleId',
    );
    return Map<String, dynamic>.from(res as Map);
  }

  /// Marks a claim as handed out, even before the week is judged.
  Future<Map<String, dynamic>> undistribute(
      String guildId, String claimId) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/rewards/claims/$claimId/undistribute',
      body: <String, dynamic>{},
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> getPlayerDetail(
    String guildId,
    String userId, {
    required String weekKey,
  }) async {
    final dynamic res = await _api.get(
      '${_base(guildId)}/activity/players/$userId/detail',
      queryParams: <String, String>{'week': weekKey},
      useCache: false,
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> getPlayerHistory(
    String guildId,
    String userId, {
    int weeks = 12,
  }) async {
    final dynamic res = await _api.get(
      '${_base(guildId)}/activity/players/$userId/history',
      queryParams: <String, String>{'weeks': '$weeks'},
      useCache: false,
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> withdrawReport(
    String guildId,
    String reportId, {
    String reason = 'Withdrawn by an admin from Manage > Rewards',
  }) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/activity/reports/$reportId/withdraw',
      body: <String, dynamic>{'reason': reason},
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> getCampaign(
      String guildId, String campaignId) async {
    final dynamic res = await _api.get(
      '${_base(guildId)}/rewards/campaigns/$campaignId',
      useCache: false,
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> claimReward({
    required String guildId,
    required String campaignId,
    required String itemId,
  }) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/rewards/claims',
      body: <String, dynamic>{'campaignId': campaignId, 'itemId': itemId},
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> confirmReceived(
      String guildId, String claimId) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/rewards/claims/$claimId/confirm-received',
      body: <String, dynamic>{},
    );
    return Map<String, dynamic>.from(res as Map);
  }

  Future<Map<String, dynamic>> confirmPromotion(
      String guildId, String claimId) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/rewards/claims/$claimId/confirm-promotion',
      body: <String, dynamic>{},
    );
    return Map<String, dynamic>.from(res as Map);
  }

  /// Opt out of a reward that was ticked earlier, even when the player qualifies.
  Future<Map<String, dynamic>> withdrawClaim(
      String guildId, String claimId) async {
    final dynamic res = await _api.post(
      '${_base(guildId)}/rewards/claims/$claimId/withdraw',
      body: <String, dynamic>{},
    );
    return Map<String, dynamic>.from(res as Map);
  }
}
