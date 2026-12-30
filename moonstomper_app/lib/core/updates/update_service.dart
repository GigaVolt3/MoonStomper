import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:path_provider/path_provider.dart';

import '../api/api_client.dart';
import '../api/api_endpoints.dart';
import '../constants/app_version.dart';
import '../security/url_policy.dart';
import '../storage/local_storage.dart';
import 'android_update_engine.dart';
import 'resumable_downloader.dart';
import 'update_models.dart';
import 'windows_velopack_updater.dart';

export 'update_models.dart';
export 'resumable_downloader.dart' show CancellationToken, ResumableDownloader, ResumableDownloadException, ResumableDownloadResult;
export 'android_update_engine.dart' show AndroidApkVerificationResult, AndroidInstallerBridge, AndroidPreparedUpdate, AndroidUpdateEngine, InstalledAndroidAppInfo;
export 'windows_velopack_updater.dart' show WindowsEnvironmentPaths, WindowsInstallMode, WindowsPreparedUpdate, WindowsVelopackUpdater;

typedef ManifestFetcher = Future<dynamic> Function(String path);
typedef WorkDirProvider = Future<Directory> Function();

class UpdateService extends ChangeNotifier {
  static UpdateService? _instance;
  static UpdateService get instance => _instance ??= UpdateService._();

  UpdateService._({
    ManifestFetcher? manifestFetcher,
    Future<Map<String, dynamic>?> Function(String platform, String currentVersion)?
        workerManifestFetcher,
    ResumableDownloader? downloader,
    AndroidUpdateEngine? androidEngine,
    WindowsVelopackUpdater? windowsUpdater,
    bool Function()? criticalOperationChecker,
    WorkDirProvider? workDirProvider,
    bool? isWindowsOverride,
    bool? isAndroidOverride,
  })  : _manifestFetcher = manifestFetcher ??
            ((String p) => ApiClient.instance.get(p, useCache: false)),
        _hasCustomManifestFetcher = manifestFetcher != null,
        _workerManifestFetcher = workerManifestFetcher,
        _downloader = downloader ?? ResumableDownloader(),
        _criticalOperationChecker = criticalOperationChecker,
        _workDirProvider = workDirProvider,
        _isWindowsOverride = isWindowsOverride,
        _isAndroidOverride = isAndroidOverride {
    _androidEngine = androidEngine ?? AndroidUpdateEngine(downloader: _downloader);
    _windowsUpdater = windowsUpdater ?? WindowsVelopackUpdater(downloader: _downloader);
  }

  @visibleForTesting
  factory UpdateService.forTesting({
    ManifestFetcher? manifestFetcher,
    Future<Map<String, dynamic>?> Function(String platform, String currentVersion)?
        workerManifestFetcher,
    ResumableDownloader? downloader,
    AndroidUpdateEngine? androidEngine,
    WindowsVelopackUpdater? windowsUpdater,
    bool Function()? criticalOperationChecker,
    WorkDirProvider? workDirProvider,
    bool? isWindowsOverride,
    bool? isAndroidOverride,
  }) =>
      UpdateService._(
        manifestFetcher: manifestFetcher,
        workerManifestFetcher: workerManifestFetcher,
        downloader: downloader,
        androidEngine: androidEngine,
        windowsUpdater: windowsUpdater,
        criticalOperationChecker: criticalOperationChecker,
        workDirProvider: workDirProvider,
        isWindowsOverride: isWindowsOverride,
        isAndroidOverride: isAndroidOverride,
      );

  static const int maxUpdateBytes = 512 * 1024 * 1024;
  static const Duration _backgroundCheckCooldown = Duration(minutes: 15);
  static const Duration _progressNotifyInterval = Duration(milliseconds: 80);

  final ManifestFetcher _manifestFetcher;
  final bool _hasCustomManifestFetcher;
  final Future<Map<String, dynamic>?> Function(
      String platform, String currentVersion)? _workerManifestFetcher;
  final ResumableDownloader _downloader;
  late final AndroidUpdateEngine _androidEngine;
  late final WindowsVelopackUpdater _windowsUpdater;
  bool Function()? _criticalOperationChecker;
  final WorkDirProvider? _workDirProvider;
  final bool? _isWindowsOverride;
  final bool? _isAndroidOverride;

  UpdateStatus _status = UpdateStatus.idle;
  UpdateManifest? _manifest;
  UpdatePlan? _currentPlan;
  UpdateDeliveryMode _deliveryMode = UpdateDeliveryMode.none;

  double _downloadProgress = 0.0;
  int _downloadedBytes = 0;
  int _totalBytes = 0;

  double _reconstructionProgress = 0.0;
  int _reconstructedBytes = 0;
  int _reconstructionTotalBytes = 0;

  String? _errorMessage;
  String? _fallbackReason;
  String? _downloadedFilePath;
  bool _needsInstallPermission = false;
  bool _installDeferredForCriticalOp = false;
  bool _bannerDismissed = false;
  DateTime? _lastBackgroundCheckAt;

  CancellationToken? _activeCancelToken;
  WindowsPreparedUpdate? _preparedWindows;
  StreamSubscription<Map<String, dynamic>>? _androidInstallSub;
  Future<void>? _inFlightCheck;
  Future<void>? _inFlightDownload;

  bool get _isWindows => _isWindowsOverride ?? Platform.isWindows;
  bool get _isAndroid => _isAndroidOverride ?? Platform.isAndroid;

  bool get isWindowsPlatform => _isWindows;
  bool get isAndroidPlatform => _isAndroid;

  UpdateStatus get status => _status;
  UpdateManifest? get manifest => _manifest;
  UpdatePlan? get currentPlan => _currentPlan;
  UpdateDeliveryMode get deliveryMode => _deliveryMode;

  double get downloadProgress => _downloadProgress;
  int get downloadedBytes => _downloadedBytes;
  int get totalBytes => _totalBytes;

  double get reconstructionProgress => _reconstructionProgress;
  int get reconstructedBytes => _reconstructedBytes;
  int get reconstructionTotalBytes => _reconstructionTotalBytes;

  String? get errorMessage => _errorMessage;
  String? get fallbackReason => _fallbackReason;
  String? get downloadedFilePath => _downloadedFilePath;
  bool get needsInstallPermission => _needsInstallPermission;
  bool get installDeferredForCriticalOp => _installDeferredForCriticalOp;
  bool get bannerDismissed => _bannerDismissed;

  bool get canCancel =>
      _status == UpdateStatus.downloading || _status == UpdateStatus.reconstructing;

  bool get isCriticalOperationActive => _criticalOperationChecker?.call() ?? false;

  void setCriticalOperationChecker(bool Function()? checker) {
    _criticalOperationChecker = checker;
  }

  int get plannedDownloadBytes {
    if (_currentPlan != null && _currentPlan!.downloadBytes > 0) {
      return _currentPlan!.downloadBytes;
    }
    return _manifest?.fileSize ?? 0;
  }

  int get fullPackageBytes {
    if (_currentPlan != null && _currentPlan!.fullBytes > 0) {
      return _currentPlan!.fullBytes;
    }
    return _manifest?.differential?.fullSize ?? _manifest?.fileSize ?? 0;
  }

  int get estimatedBytesSaved {
    final int full = fullPackageBytes;
    final int dl = plannedDownloadBytes;
    if (full <= 0 || dl <= 0 || dl >= full) return 0;
    return full - dl;
  }

  static int compareVersions(String v1, String v2) =>
      compareSemanticVersions(v1, v2);

  bool get autoCheck => LocalStorage.instance.getBool('update_auto_check') ?? true;
  set autoCheck(bool v) {
    LocalStorage.instance.setBool('update_auto_check', v);
    notifyListeners();
  }

  // Automatic by default: startup check pre-downloads delta patches (or the
  // one-time Windows migration setup) in the background. An explicit toggle
  // in Settings stores false and is preserved as opt-out.
  bool get autoDownload => LocalStorage.instance.getBool('update_auto_download') ?? true;
  set autoDownload(bool v) {
    LocalStorage.instance.setBool('update_auto_download', v);
    notifyListeners();
  }

  bool get installOnRestart => LocalStorage.instance.getBool('update_install_restart') ?? false;
  set installOnRestart(bool v) {
    LocalStorage.instance.setBool('update_install_restart', v);
    notifyListeners();
  }

  void dismissBanner() {
    if (_manifest?.effectiveMandatory == true) return;
    _bannerDismissed = true;
    notifyListeners();
  }

  /// Size of update files that are no longer needed, in bytes.
  Future<int> oldUpdateFilesBytes() async {
    if (!_isWindows) return 0;
    int bytes = 0;
    for (final File file in await _windowsUpdater.oldPackages(
        installedVersion: AppVersion.version)) {
      try {
        bytes += await file.length();
      } catch (_) {}
    }
    return bytes;
  }

  Future<void> removeOldUpdateFiles() async {
    if (!_isWindows) return;
    await _windowsUpdater.removeOldPackages(installedVersion: AppVersion.version);
  }

  void initStartupCheck() {
    if (_isWindows) {
      unawaited(_windowsUpdater.runOneTimeNsisMigrationIfNeeded());
    }
    if (autoCheck) {
      Timer(const Duration(seconds: 3), () => checkForUpdates(isManual: false));
    }
  }

  Future<void> checkForUpdates({bool isManual = true}) {
    if (_inFlightCheck != null) return _inFlightCheck!;
    if (!isManual &&
        _lastBackgroundCheckAt != null &&
        DateTime.now().difference(_lastBackgroundCheckAt!) < _backgroundCheckCooldown) {
      return Future<void>.value();
    }
    _inFlightCheck = _runCheckForUpdates(isManual: isManual).whenComplete(() {
      _inFlightCheck = null;
    });
    return _inFlightCheck!;
  }

  Future<void> _runCheckForUpdates({required bool isManual}) async {
    // Do not disrupt active downloads, reconstructions, verifications, or installs.
    if (_inFlightDownload != null ||
        _status == UpdateStatus.downloading ||
        _status == UpdateStatus.reconstructing ||
        _status == UpdateStatus.verifying ||
        _status == UpdateStatus.installing) {
      return;
    }
    if (!isManual && _status == UpdateStatus.readyToInstall) {
      return;
    }

    final UpdateStatus previousStatus = _status;
    final String? previousReadyPath = _downloadedFilePath;
    final String? previousReadyVersion = _manifest?.latestVersion;

    _status = UpdateStatus.checking;
    _errorMessage = null;
    notifyListeners();

    try {
      final String platform = _isWindows ? 'windows' : (_isAndroid ? 'android' : 'web');
      final String currentVer = AppVersion.version;
      dynamic res;
      Object? primaryError;
      try {
        res = await _manifestFetcher(
          '${ApiEndpoints.updateManifest}?platform=$platform&currentVersion=$currentVer'
          '&protocol=2${isManual ? '&force=1' : ''}',
        );
      } catch (e) {
        primaryError = e;
      }

      if (res is! Map<String, dynamic> &&
          (!_hasCustomManifestFetcher || _workerManifestFetcher != null)) {
        final Map<String, dynamic>? workerFallback =
            await _fetchWorkerManifestFallback(platform, currentVer);
        if (workerFallback != null) {
          res = workerFallback;
        }
      }

      if (res is Map<String, dynamic>) {
        if (!isManual) {
          _lastBackgroundCheckAt = DateTime.now();
        }
        _manifest = UpdateManifest.fromJson(res);
        final bool isNewer = compareVersions(_manifest!.latestVersion, AppVersion.version) > 0;

        if (isNewer || _manifest!.updateAvailable) {
          final bool sameReadyBuild = previousStatus == UpdateStatus.readyToInstall &&
              previousReadyVersion != null &&
              compareVersions(_manifest!.latestVersion, previousReadyVersion) <= 0 &&
              previousReadyPath != null &&
              File(previousReadyPath).existsSync();
          if (sameReadyBuild) {
            _status = UpdateStatus.readyToInstall;
            notifyListeners();
            return;
          }

          _bannerDismissed = false;
          await _computePlan(_manifest!);
          _status = UpdateStatus.updateAvailable;
          notifyListeners();

          if (autoDownload && !isCriticalOperationActive && _manifest!.downloadUrl.isNotEmpty) {
            unawaited(downloadUpdate());
          }
          return;
        } else {
          _currentPlan = null;
          _deliveryMode = UpdateDeliveryMode.none;
          // The server answers with an error when it could not ask for the
          // newest version. That is not the same as being up to date.
          final String problem = res['error']?.toString() ?? '';
          if (isManual && problem.isNotEmpty) {
            _status = UpdateStatus.failed;
            _errorMessage = problem;
          } else {
            _status = UpdateStatus.upToDate;
          }
        }
      } else if (primaryError != null) {
        throw primaryError;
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

  Future<Map<String, dynamic>?> _fetchWorkerManifestFallback(
    String platform,
    String currentVersion,
  ) async {
    if (_workerManifestFetcher != null) {
      try {
        return await _workerManifestFetcher!(platform, currentVersion);
      } catch (_) {
        return null;
      }
    }
    if (platform != 'android' && platform != 'windows') return null;

    const String workerBase = 'https://moonstepdownload.voltz-01.workers.dev';
    final Uri uri = Uri.parse(
      platform == 'android'
          ? '$workerBase/android/manifest.json'
          : '$workerBase/windows/releases.win.json',
    );
    final http.Client client = http.Client();
    try {
      final http.Response response =
          await client.get(uri).timeout(const Duration(seconds: 15));
      if (response.statusCode != 200) return null;
      final dynamic decoded = jsonDecode(response.body);
      if (decoded is! Map<String, dynamic>) return null;

      if (platform == 'android') {
        final Map<String, dynamic>? fullMap = decoded['full'] is Map<String, dynamic>
            ? decoded['full'] as Map<String, dynamic>
            : null;
        return <String, dynamic>{
          'installedVersion': currentVersion,
          'latestVersion': decoded['latestVersion']?.toString() ?? currentVersion,
          'minSupportedVersion':
              decoded['minSupportedVersion']?.toString() ?? '0.1.0',
          'platform': 'android',
          'releaseNotes': decoded['releaseNotes']?.toString() ?? '',
          'releaseDate': decoded['publishedAt']?.toString() ?? '',
          'downloadUrl': fullMap?['url']?.toString() ?? '$workerBase/mobile',
          'fileSize': (fullMap?['size'] as num?)?.toInt() ?? 0,
          'sha256': fullMap?['sha256']?.toString(),
          'isMandatory': decoded['isMandatory'] == true,
          'differential': <String, dynamic>{
            'engine': 'bsdiff4',
            'manifestUrl': '$workerBase/android/manifest.json',
            'packageId': decoded['packageId']?.toString() ?? 'com.moonstomper.chat',
            'signingCertSha256': decoded['signingCertSha256']?.toString(),
            'targetVersionCode': (decoded['versionCode'] as num?)?.toInt(),
            if (fullMap != null) 'full': fullMap,
            'patches': decoded['patches'] ?? const <dynamic>[],
          },
        };
      }

      final Map<String, dynamic>? setupMap = decoded['setup'] is Map<String, dynamic>
          ? decoded['setup'] as Map<String, dynamic>
          : null;
      final Map<String, dynamic>? portableMap =
          decoded['portable'] is Map<String, dynamic>
              ? decoded['portable'] as Map<String, dynamic>
              : null;
      final List<dynamic> assets = decoded['Assets'] as List<dynamic>? ??
          decoded['assets'] as List<dynamic>? ??
          const <dynamic>[];
      return <String, dynamic>{
        'installedVersion': currentVersion,
        'latestVersion': decoded['latestVersion']?.toString() ?? currentVersion,
        'minSupportedVersion': '0.1.0',
        'platform': 'windows',
        'releaseNotes': '',
        'releaseDate': '',
        'downloadUrl': setupMap?['url']?.toString() ?? '$workerBase/pc',
        'fileSize': (setupMap?['size'] as num?)?.toInt() ?? 0,
        'sha256': setupMap?['sha256']?.toString(),
        'isMandatory': false,
        'differential': <String, dynamic>{
          'engine': 'velopack',
          'velopackFeedUrl': '$workerBase/windows/releases.win.json',
          'setupUrl': setupMap?['url']?.toString(),
          'setupSize': (setupMap?['size'] as num?)?.toInt() ?? 0,
          'setupSha256': setupMap?['sha256']?.toString(),
          'portableUrl': portableMap?['url']?.toString(),
          'velopackAssets': assets,
        },
      };
    } catch (_) {
      return null;
    } finally {
      client.close();
    }
  }

  Future<void> _computePlan(UpdateManifest manifest) async {
    try {
      if (_isAndroid) {
        final InstalledAndroidAppInfo installed =
            await _androidEngine.bridge.getInstalledAppInfo();
        _needsInstallPermission = !installed.canRequestPackageInstalls;
        _currentPlan = _androidEngine.buildPlan(
          manifest: manifest,
          installed: installed,
        );
        _deliveryMode = _currentPlan!.mode;
        _fallbackReason = _currentPlan!.fallbackReason;
      } else if (_isWindows) {
        final WindowsEnvironmentPaths env = _windowsUpdater.detectEnvironment();
        final List<VelopackAssetEntry> assets =
            await _windowsUpdater.resolveVelopackAssets(
          manifest,
          allowedHosts: _allowedHosts(),
        );
        _currentPlan = _windowsUpdater.buildPlan(
          manifest: manifest,
          installedVersion: AppVersion.version,
          env: env,
          velopackAssets: assets,
        );
        _deliveryMode = _currentPlan!.mode;
        _fallbackReason = _currentPlan!.fallbackReason;
      }
    } catch (_) {
      // Planning falls back gracefully during download if native inspection isn't available yet.
    }
  }

  Set<String> _allowedHosts() {
    String apiHost = '';
    try {
      if (ApiClient.instance.baseUrl.isNotEmpty) {
        apiHost = Uri.parse(ApiClient.instance.baseUrl).host;
      }
    } catch (_) {}
    return <String>{
      ...UrlPolicy.updateDownloadHosts,
      if (apiHost.isNotEmpty) apiHost,
    };
  }

  Future<Directory> _resolveWorkDir() async {
    if (_workDirProvider != null) return _workDirProvider!();
    final Directory base = _isAndroid
        ? await getTemporaryDirectory()
        : Directory.systemTemp;
    return Directory('${base.path}${Platform.pathSeparator}moonstomper_updates');
  }

  Future<void> downloadUpdate() {
    if (_inFlightDownload != null) return _inFlightDownload!;
    _inFlightDownload = _runDownloadUpdate().whenComplete(() {
      _inFlightDownload = null;
    });
    return _inFlightDownload!;
  }

  Future<void> _runDownloadUpdate() async {
    final UpdateManifest? manifest = _manifest;
    if (manifest == null || manifest.downloadUrl.isEmpty) return;

    final CancellationToken token = CancellationToken();
    _activeCancelToken = token;

    _status = UpdateStatus.downloading;
    _downloadProgress = 0.0;
    _downloadedBytes = 0;
    _totalBytes = plannedDownloadBytes;
    _reconstructionProgress = 0.0;
    _reconstructedBytes = 0;
    _reconstructionTotalBytes = 0;
    _errorMessage = null;
    _downloadedFilePath = null;
    _preparedWindows = null;
    notifyListeners();

    try {
      final Set<String> allowedHosts = _allowedHosts();
      final void Function(UpdateStatus, double, int, int) progressHandler =
          _createProgressHandler();

      if (_isAndroid) {
        final Directory workDir = await _resolveWorkDir();
        final AndroidPreparedUpdate prepared = await _androidEngine.prepareUpdate(
          manifest: manifest,
          workDir: workDir,
          allowedHosts: allowedHosts,
          cancelToken: token,
          onProgress: progressHandler,
        );
        _deliveryMode = prepared.mode;
        _fallbackReason = prepared.fallbackReason;
        _downloadedFilePath = prepared.apkFile.path;
        _status = UpdateStatus.readyToInstall;
        notifyListeners();
        return;
      }

      if (_isWindows) {
        final WindowsPreparedUpdate prepared = await _windowsUpdater.prepareUpdate(
          manifest: manifest,
          installedVersion: AppVersion.version,
          allowedHosts: allowedHosts,
          cancelToken: token,
          onProgress: progressHandler,
        );
        _preparedWindows = prepared;
        _deliveryMode = prepared.mode;
        _fallbackReason = prepared.fallbackReason;
        _downloadedFilePath = prepared.packageOrInstaller.path;
        _status = UpdateStatus.readyToInstall;
        notifyListeners();
        return;
      }

      // Generic fallback (e.g. non-Windows/Android desktop)
      final Directory workDir = await _resolveWorkDir();
      final File target = File('${workDir.path}${Platform.pathSeparator}MoonStomper-Update.bin');
      final ResumableDownloadResult dl = await _downloader.download(
        url: manifest.downloadUrl,
        destination: target,
        allowedHosts: allowedHosts,
        expectedSize: manifest.fileSize > 0 ? manifest.fileSize : null,
        expectedSha256: manifest.sha256,
        cancelToken: token,
        onProgress: (int received, int total) {
          final double frac = total > 0 ? (received / total).clamp(0.0, 1.0) : 0.0;
          progressHandler(UpdateStatus.downloading, frac, received, total);
        },
      );
      _downloadedFilePath = dl.file.path;
      _status = UpdateStatus.readyToInstall;
      notifyListeners();
    } on ResumableDownloadException catch (e) {
      if (e.isCancelled) {
        _status = _manifest != null ? UpdateStatus.updateAvailable : UpdateStatus.cancelled;
        _errorMessage = null;
      } else {
        _status = UpdateStatus.failed;
        _errorMessage = e.message;
      }
      notifyListeners();
    } catch (e) {
      if (token.isCancelled) {
        _status = _manifest != null ? UpdateStatus.updateAvailable : UpdateStatus.cancelled;
        _errorMessage = null;
      } else {
        _status = UpdateStatus.failed;
        _errorMessage = 'Update failed. Try again.';
      }
      notifyListeners();
    } finally {
      if (identical(_activeCancelToken, token)) {
        _activeCancelToken = null;
      }
    }
  }

  void Function(UpdateStatus phase, double progress, int processed, int total)
      _createProgressHandler() {
    DateTime lastNotify = DateTime.fromMillisecondsSinceEpoch(0);
    return (UpdateStatus phase, double progress, int processed, int total) {
      final bool phaseChanged = _status != phase;
      _status = phase;
      if (phase == UpdateStatus.downloading) {
        _downloadProgress = progress;
        _downloadedBytes = processed;
        _totalBytes = total;
        // Clear any earlier failed differential attempt's reconstruction bar.
        if (phaseChanged) {
          _reconstructionProgress = 0.0;
          _reconstructedBytes = 0;
          _reconstructionTotalBytes = 0;
        }
      } else if (phase == UpdateStatus.reconstructing) {
        _downloadProgress = 1.0;
        _reconstructionProgress = progress;
        _reconstructedBytes = processed;
        _reconstructionTotalBytes = total;
      } else if (phase == UpdateStatus.verifying) {
        _reconstructionProgress = 1.0;
      }

      final DateTime now = DateTime.now();
      if (phaseChanged ||
          progress <= 0.0 ||
          progress >= 1.0 ||
          now.difference(lastNotify) >= _progressNotifyInterval) {
        lastNotify = now;
        notifyListeners();
      }
    };
  }

  void cancelUpdate() {
    if (!canCancel) return;
    _activeCancelToken?.cancel();
  }

  Future<bool> openInstallPermissionSettings() async {
    if (!_isAndroid) return false;
    try {
      return await _androidEngine.bridge.requestInstallPermission();
    } catch (_) {
      return false;
    }
  }

  Future<bool> installUpdate({bool forceDuringCriticalOperation = false}) async {
    if (_downloadedFilePath == null) {
      _errorMessage = 'No update file has been downloaded.';
      _status = UpdateStatus.failed;
      notifyListeners();
      return false;
    }

    final File installer = File(_downloadedFilePath!);
    if (!await installer.exists()) {
      _errorMessage = 'Update package is missing from staging directory.';
      _status = UpdateStatus.failed;
      notifyListeners();
      return false;
    }

    if (!forceDuringCriticalOperation && isCriticalOperationActive) {
      _installDeferredForCriticalOp = true;
      _errorMessage =
          'A voice call is active. End the call or confirm restart to apply the update.';
      notifyListeners();
      return false;
    }

    _installDeferredForCriticalOp = false;
    _errorMessage = null;
    _status = UpdateStatus.installing;
    notifyListeners();

    try {
      if (_isWindows) {
        final WindowsPreparedUpdate prepared = _preparedWindows ??
            WindowsPreparedUpdate(
              packageOrInstaller: installer,
              mode: _deliveryMode == UpdateDeliveryMode.none
                  ? UpdateDeliveryMode.migration
                  : _deliveryMode,
              downloadedBytes: _downloadedBytes,
              requiresVelopackApply: false,
              sha256: _manifest?.sha256,
            );
        await _windowsUpdater.applyAndLaunch(
          prepared: prepared,
          restartAfterApply: !installOnRestart,
        );
        if (!installOnRestart) {
          await Future<void>.delayed(const Duration(milliseconds: 350));
          exit(0);
        }
        _status = UpdateStatus.readyToInstall;
        notifyListeners();
        return true;
      }

      if (_isAndroid) {
        _listenAndroidInstallEvents();
        try {
          final bool launched = await _androidEngine.bridge.installApk(
            path: installer.path,
            expectedPackageId: _manifest?.differential?.packageId,
            expectedVersionName: _manifest?.latestVersion,
            expectedCertSha256: _manifest?.differential?.signingCertSha256,
          );
          if (!launched) {
            throw PlatformException(
              code: 'INSTALL_NOT_LAUNCHED',
              message: 'The system installer did not open.',
            );
          }
          _needsInstallPermission = false;
          _status = UpdateStatus.readyToInstall;
          notifyListeners();
          return true;
        } on PlatformException catch (e) {
          if (e.code == 'PERMISSION_REQUIRED') {
            _needsInstallPermission = true;
            _status = UpdateStatus.readyToInstall;
            _errorMessage =
                'Allow "Install unknown apps" for MoonStomper to complete installation.';
            notifyListeners();
            return false;
          }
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
      debugPrint(e.toString());
      _errorMessage = e is ResumableDownloadException
          ? e.message
          : 'Failed to launch installer. Try again.';
      _status = UpdateStatus.failed;
      notifyListeners();
      return false;
    }
  }

  void _listenAndroidInstallEvents() {
    if (_androidInstallSub != null) return;
    try {
      _androidInstallSub = _androidEngine.bridge.installEvents.listen((Map<String, dynamic> ev) {
        final String eventType = ev['event']?.toString() ?? '';
        if (eventType == 'success') {
          _status = UpdateStatus.upToDate;
          _errorMessage = null;
          unawaited(_cleanupAfterSuccess());
          notifyListeners();
        } else if (eventType == 'cancelled') {
          _status = UpdateStatus.readyToInstall;
          _errorMessage = ev['message']?.toString() ?? 'Installation was cancelled.';
          notifyListeners();
        } else if (eventType == 'error') {
          _status = UpdateStatus.failed;
          _errorMessage = ev['message']?.toString() ?? 'Android installation failed.';
          notifyListeners();
        }
      });
    } catch (_) {}
  }

  Future<void> _cleanupAfterSuccess() async {
    try {
      final Directory workDir = await _resolveWorkDir();
      await AndroidUpdateEngine.cleanupWorkDir(workDir);
    } catch (_) {}
  }

  String _androidInstallError(PlatformException e) {
    switch (e.code) {
      case 'FILE_NOT_FOUND':
        return 'Reconstructed APK is missing. Please download the update again.';
      case 'NO_INSTALLER':
        return 'No system package installer is available on this device.';
      case 'SIGNATURE_MISMATCH':
      case 'SIGNATURE_MISSING':
      case 'SIGNATURE_CONFLICT':
        return 'Security check failed: APK signing certificate does not match MoonStomper.';
      case 'PACKAGE_MISMATCH':
        return 'Security check failed: APK package ID does not match MoonStomper.';
      case 'VERSION_DOWNGRADE':
      case 'VERSION_MISMATCH':
        return 'APK version validation failed: ${e.message ?? e.code}';
      case 'INSUFFICIENT_STORAGE':
        return 'Insufficient device storage to install the update.';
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
      if (_isWindows) {
        await Process.run('explorer.exe', <String>['/select,', _downloadedFilePath!]);
      }
    } catch (_) {}
  }

  @override
  void dispose() {
    _androidInstallSub?.cancel();
    _activeCancelToken?.cancel();
    super.dispose();
  }
}
