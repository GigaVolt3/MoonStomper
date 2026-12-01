import '../../core/api/api_client.dart';
import '../../core/api/api_endpoints.dart';

class DownloadBuild {
  final String file;
  final int bytes;
  final String version;
  final bool isNative;
  final bool isWebpageBased;
  final bool missing;

  const DownloadBuild({
    this.file = '',
    this.bytes = 0,
    this.version = '',
    this.isNative = true,
    this.isWebpageBased = false,
    this.missing = false,
  });

  String get versionLabel =>
      version.isEmpty || version == '0.0.0' ? '' : 'v$version';
}

class DownloadInfo {
  final DownloadBuild pc;
  final DownloadBuild mobile;
  final DownloadBuild? legacyPc;
  final DownloadBuild? legacyMobile;

  const DownloadInfo({
    required this.pc,
    required this.mobile,
    this.legacyPc,
    this.legacyMobile,
  });

  static const String installerBase =
      'https://moonstepdownload.voltz-01.workers.dev';
  String get pcUrl => '$installerBase/pc';
  String get mobileUrl => '$installerBase/mobile';
  String get legacyPcUrl =>
      '${ApiClient.instance.baseUrl}${ApiEndpoints.downloadDirect('legacy-pc')}';
  String get legacyMobileUrl =>
      '${ApiClient.instance.baseUrl}${ApiEndpoints.downloadDirect('legacy-mobile')}';
}


class DownloadsRepository {
  final Future<dynamic> Function() _fetch;

  DownloadsRepository({Future<dynamic> Function()? fetch})
      : _fetch = fetch ?? (() => ApiClient.instance.get(ApiEndpoints.downloadsInfo));

  Future<DownloadInfo> load() async {
    final dynamic response = await _fetch();
    if (response is! Map<String, dynamic>) {
      throw const FormatException('Unexpected downloads response.');
    }
    return DownloadInfo(
      pc: _build(response['pc']),
      mobile: _build(response['mobile']),
      legacyPc: response.containsKey('legacy_pc')
          ? _build(response['legacy_pc'])
          : null,
      legacyMobile: response.containsKey('legacy_mobile')
          ? _build(response['legacy_mobile'])
          : null,
    );
  }

  static DownloadBuild _build(dynamic raw) {
    if (raw is! Map<dynamic, dynamic>) return const DownloadBuild();
    return DownloadBuild(
      file: (raw['file'] ?? '').toString(),
      bytes: raw['bytes'] is num ? (raw['bytes'] as num).toInt() : 0,
      version: (raw['version'] ?? '').toString(),
      isNative: raw['isNative'] != false,
      isWebpageBased: raw['isWebpageBased'] == true,
      missing: raw['missing'] == true,
    );
  }
}
