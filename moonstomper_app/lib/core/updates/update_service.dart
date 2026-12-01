import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:crypto/crypto.dart' as crypto;
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';
import '../api/api_client.dart';
import '../api/api_endpoints.dart';
import '../constants/app_version.dart';
import '../security/url_policy.dart';
import '../storage/local_storage.dart';

enum UpdateStatus {
  idle,
  checking,
  upToDate,
  updateAvailable,
  downloading,
  verifying,
  readyToInstall,
  failed,
}

class ReleaseNoteEntry {
  final String version;
  final String date;
  final String notes;

  const ReleaseNoteEntry({required this.version, required this.date, required this.notes});

  factory ReleaseNoteEntry.fromJson(Map<String, dynamic> json) {
    return ReleaseNoteEntry(
      version: json['version']?.toString() ?? '',
      date: json['date']?.toString() ?? '',
      notes: json['notes']?.toString() ?? '',
    );
  }
}

class UpdateManifest {
  final String currentVersion;
  final String latestVersion;
  final String minSupportedVersion;
  final String platform;
  final String arch;
  final String releaseNotes;
  final String releaseDate;
  final String downloadUrl;
  final int fileSize;
  final String? sha256;
  final bool isMandatory;
  final bool updateAvailable;
  final List<ReleaseNoteEntry> history;

  const UpdateManifest({
    required this.currentVersion,
    required this.latestVersion,
    this.minSupportedVersion = '0.1.0',
    this.platform = 'windows',
    this.arch = 'x64',
    this.releaseNotes = '',
    this.releaseDate = '',
    required this.downloadUrl,
    this.fileSize = 0,
    this.sha256,
    this.isMandatory = false,
    this.updateAvailable = false,
    this.history = const <ReleaseNoteEntry>[],
  });

  factory UpdateManifest.fromJson(Map<String, dynamic> json) {
    final String current = json['installedVersion']?.toString() ??
        json['currentVersion']?.toString() ??
        AppVersion.version;
    final String latest = json['latestVersion']?.toString() ?? AppVersion.version;
    final bool isAvailable = json['updateAvailable'] == true ||
        UpdateService.compareVersions(latest, AppVersion.version) > 0;

    final List<ReleaseNoteEntry> hist = (json['history'] as List<dynamic>?)
            ?.whereType<Map<String, dynamic>>()
            .map((h) => ReleaseNoteEntry.fromJson(h))
            .toList() ??
        <ReleaseNoteEntry>[];

    return UpdateManifest(
      currentVersion: current,
      latestVersion: latest,
      minSupportedVersion: json['minSupportedVersion']?.toString() ?? '0.1.0',
      platform: json['platform']?.toString() ?? (Platform.isWindows ? 'windows' : 'android'),
      arch: json['arch']?.toString() ?? 'x64',
      releaseNotes: json['releaseNotes']?.toString() ?? '',
      releaseDate: json['releaseDate']?.toString() ?? '',
      downloadUrl: json['downloadUrl']?.toString() ?? '',
      fileSize: (json['fileSize'] as num?)?.toInt() ?? 0,
      sha256: json['sha256']?.toString(),
      isMandatory: json['isMandatory'] == true,
      updateAvailable: isAvailable,
      history: hist,
    );
  }
}

class UpdateService extends ChangeNotifier {
  static UpdateService? _instance;
  static UpdateService get instance => _instance ??= UpdateService._();


  static const MethodChannel _androidInstaller =
      MethodChannel('com.moonstomper.chat/update_installer');

  UpdateService._();

  UpdateStatus _status = UpdateStatus.idle;
  UpdateManifest? _manifest;
  double _downloadProgress = 0.0;
  int _downloadedBytes = 0;
  int _totalBytes = 0;
  String? _errorMessage;
  String? _downloadedFilePath;

  UpdateStatus get status => _status;
  UpdateManifest? get manifest => _manifest;
  double get downloadProgress => _downloadProgress;
  int get downloadedBytes => _downloadedBytes;
  int get totalBytes => _totalBytes;
  String? get errorMessage => _errorMessage;
  String? get downloadedFilePath => _downloadedFilePath;



  static int compareVersions(String v1, String v2) {
    final String c1 = v1.replaceAll(RegExp(r'^[vV]'), '').split('+').first.trim();
    final String c2 = v2.replaceAll(RegExp(r'^[vV]'), '').split('+').first.trim();
    final List<int> p1 = c1.split('.').map((s) => int.tryParse(s) ?? 0).toList();
    final List<int> p2 = c2.split('.').map((s) => int.tryParse(s) ?? 0).toList();
    final int maxLen = p1.length > p2.length ? p1.length : p2.length;
    for (int i = 0; i < maxLen; i++) {
      final int n1 = i < p1.length ? p1[i] : 0;
      final int n2 = i < p2.length ? p2[i] : 0;
      if (n1 > n2) return 1;
      if (n1 < n2) return -1;
    }
    return 0;
  }


  bool get autoCheck => LocalStorage.instance.getBool('update_auto_check') ?? true;
  set autoCheck(bool v) => LocalStorage.instance.setBool('update_auto_check', v);

  bool get autoDownload => LocalStorage.instance.getBool('update_auto_download') ?? false;
  set autoDownload(bool v) => LocalStorage.instance.setBool('update_auto_download', v);

  bool get installOnRestart => LocalStorage.instance.getBool('update_install_restart') ?? false;
  set installOnRestart(bool v) => LocalStorage.instance.setBool('update_install_restart', v);


  void initStartupCheck() {
    if (autoCheck) {
      Timer(const Duration(seconds: 3), () => checkForUpdates(isManual: false));
    }
  }

  Future<void> checkForUpdates({bool isManual = true}) async {
    _status = UpdateStatus.checking;
    _errorMessage = null;
    notifyListeners();

    try {
      final String platform = Platform.isWindows ? 'windows' : (Platform.isAndroid ? 'android' : 'web');
      final String currentVer = AppVersion.version;
      final dynamic res = await ApiClient.instance.get(
        '${ApiEndpoints.updateManifest}?platform=$platform&currentVersion=$currentVer'

        '${isManual ? '&force=1' : ''}',
        useCache: false,
      );

      if (res is Map<String, dynamic>) {
        _manifest = UpdateManifest.fromJson(res);
        final bool isNewer = compareVersions(_manifest!.latestVersion, AppVersion.version) > 0;

        if (isNewer || _manifest!.updateAvailable) {
          _status = UpdateStatus.updateAvailable;
          if (autoDownload && _manifest!.downloadUrl.isNotEmpty) {
            downloadUpdate();
          }
        } else {
          _status = UpdateStatus.upToDate;
        }
      } else {
        _status = isManual ? UpdateStatus.failed : UpdateStatus.idle;
        _errorMessage = 'Invalid response from update server';
      }
    } catch (e) {
      _status = isManual ? UpdateStatus.failed : UpdateStatus.idle;
      _errorMessage = e.toString();
    }

    notifyListeners();
  }

  Future<void> downloadUpdate() async {
    final UpdateManifest? manifest = _manifest;
    if (manifest == null || manifest.downloadUrl.isEmpty) return;

    _status = UpdateStatus.downloading;
    _downloadProgress = 0.0;
    _downloadedBytes = 0;
    _totalBytes = manifest.fileSize;
    _errorMessage = null;
    _downloadedFilePath = null;
    notifyListeners();

    http.Client? client;
    File? targetFile;
    try {
      final Set<String> allowedHosts = <String>{
        ...UrlPolicy.updateDownloadHosts,
        if (ApiClient.instance.baseUrl.isNotEmpty) Uri.parse(ApiClient.instance.baseUrl).host,
      };
      if (!UrlPolicy.isAllowedUpdateUrl(manifest.downloadUrl, allowedHosts: allowedHosts)) {
        throw Exception('Refusing update download from an untrusted URL; https on an allowlisted host is required.');
      }
      final Uri uri = Uri.parse(manifest.downloadUrl);



      final Directory tempDir = Platform.isAndroid
          ? await getTemporaryDirectory()
          : Directory.systemTemp;
      final String filename = Platform.isWindows ? 'MoonStomper-Setup.exe' : 'MoonStomper.apk';
      final File downloadFile = File('${tempDir.path}${Platform.pathSeparator}$filename');
      targetFile = downloadFile;
      if (await downloadFile.exists()) {
        await downloadFile.delete();
      }

      client = http.Client();
      final http.Request req = http.Request('GET', uri);
      final http.StreamedResponse res = await client.send(req).timeout(const Duration(seconds: 30));

      if (res.statusCode != 200) {
        throw Exception('Download failed with HTTP ${res.statusCode}');
      }


      final Uri? servedUrl = res.request?.url;
      if (servedUrl == null || !UrlPolicy.isAllowedUpdateUrl(servedUrl.toString(), allowedHosts: allowedHosts)) {
        throw Exception('Refusing update download redirected to an untrusted URL.');
      }

      final int contentLen = res.contentLength ?? manifest.fileSize;
      if (contentLen > maxUpdateBytes) {
        throw Exception('Update artifact is larger than the allowed size.');
      }
      _totalBytes = contentLen > 0 ? contentLen : manifest.fileSize;


      final IOSink sink = downloadFile.openWrite();
      final _DigestSink digestSink = _DigestSink();
      final ByteConversionSink hasher = crypto.sha256.startChunkedConversion(digestSink);
      int receivedBytes = 0;
      try {
        await for (final List<int> chunk in res.stream.timeout(const Duration(seconds: 30))) {
          receivedBytes += chunk.length;
          if (receivedBytes > maxUpdateBytes) {
            throw Exception('Update artifact is larger than the allowed size.');
          }
          hasher.add(chunk);
          sink.add(chunk);
          _downloadedBytes = receivedBytes;
          if (_totalBytes > 0) {
            _downloadProgress = (receivedBytes / _totalBytes).clamp(0.0, 1.0);
          }
          notifyListeners();
        }
      } finally {
        await sink.flush();
        await sink.close();
      }
      hasher.close();

      _status = UpdateStatus.verifying;
      notifyListeners();





      if (manifest.sha256 != null && manifest.sha256!.trim().isNotEmpty) {
        final String? calculatedDigest = digestSink.value?.toString().toLowerCase();
        final String expectedDigest = manifest.sha256!.trim().toLowerCase();
        if (calculatedDigest != expectedDigest) {
          throw Exception('SHA-256 integrity check failed. Expected $expectedDigest, got $calculatedDigest');
        }
      }

      _downloadedFilePath = downloadFile.path;
      _status = UpdateStatus.readyToInstall;
      notifyListeners();
    } catch (e) {
      try {
        if (targetFile != null && await targetFile.exists()) {
          await targetFile.delete();
        }
      } catch (_) {}
      _status = UpdateStatus.failed;
      _errorMessage = 'Download error: $e';
      notifyListeners();
    } finally {
      client?.close();
    }
  }



  static const int maxUpdateBytes = 512 * 1024 * 1024;


  Future<bool> installUpdate() async {
    if (_downloadedFilePath == null) {
      _errorMessage = 'No update file has been downloaded.';
      _status = UpdateStatus.failed;
      notifyListeners();
      return false;
    }

    final File installer = File(_downloadedFilePath!);
    if (!await installer.exists()) {
      _errorMessage = 'Installer file missing from temporary directory.';
      _status = UpdateStatus.failed;
      notifyListeners();
      return false;
    }

    try {
      if (Platform.isWindows) {

        await Process.start(_downloadedFilePath!, <String>[], mode: ProcessStartMode.detached);

        await Future.delayed(const Duration(milliseconds: 500));
        exit(0);
      }

      if (Platform.isAndroid) {



        try {
          final bool? launched = await _androidInstaller.invokeMethod<bool>(
            'installApk',
            <String, dynamic>{'path': installer.path},
          );
          if (launched != true) {
            throw PlatformException(
              code: 'INSTALL_NOT_LAUNCHED',
              message: 'The system installer did not open.',
            );
          }


          return true;
        } on PlatformException catch (e) {
          _errorMessage = _androidInstallError(e);
          _status = UpdateStatus.failed;
          notifyListeners();
          return false;
        } on MissingPluginException catch (_) {
          _errorMessage =
              'This app build has no Android installer bridge. Update the app from the GitHub release instead.';
          _status = UpdateStatus.failed;
          notifyListeners();
          return false;
        }
      }
      return true;
    } catch (e) {
      _errorMessage = 'Failed to launch installer: $e';
      _status = UpdateStatus.failed;
      notifyListeners();
      return false;
    }
  }

  String _androidInstallError(PlatformException e) {
    switch (e.code) {
      case 'FILE_NOT_FOUND':
        return 'Downloaded APK is missing. Please download the update again.';
      case 'NO_INSTALLER':
        return 'No system package installer is available on this device.';
      case 'INSTALL_NOT_LAUNCHED':
        return 'The system installer could not be opened. Try again.';
      default:
        return 'Could not install the APK: ${e.message ?? e.code}. '
            'Allow "Install unknown apps" for MoonStomper if prompted.';
    }
  }


  Future<void> openInstallerLocation() async {
    if (_downloadedFilePath == null) return;
    try {
      if (Platform.isWindows) {
        await Process.run('explorer.exe', <String>['/select,', _downloadedFilePath!]);
      }
    } catch (_) {}
  }
}



class _DigestSink implements Sink<crypto.Digest> {
  crypto.Digest? value;

  @override
  void add(crypto.Digest data) {
    value = data;
  }

  @override
  void close() {}
}
