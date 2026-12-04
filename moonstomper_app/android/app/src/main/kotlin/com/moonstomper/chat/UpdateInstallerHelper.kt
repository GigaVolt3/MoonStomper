package com.moonstomper.chat

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.StatFs
import android.provider.Settings
import androidx.core.content.FileProvider
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.io.FileInputStream
import java.security.MessageDigest

class InstallResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val status = intent.getIntExtra(
            PackageInstaller.EXTRA_STATUS,
            PackageInstaller.STATUS_FAILURE
        )
        val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""
        val sessionId = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)

        when (status) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                @Suppress("DEPRECATION")
                val confirmIntent: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
                } else {
                    intent.getParcelableExtra(Intent.EXTRA_INTENT)
                }
                if (confirmIntent != null) {
                    confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    try {
                        context.startActivity(confirmIntent)
                        UpdateInstallerHelper.emitEvent(
                            mapOf(
                                "event" to "pending_user_action",
                                "sessionId" to sessionId
                            )
                        )
                    } catch (e: Exception) {
                        UpdateInstallerHelper.emitEvent(
                            mapOf(
                                "event" to "error",
                                "code" to "CONFIRM_LAUNCH_FAILED",
                                "message" to (e.message ?: "Failed to launch system installer prompt")
                            )
                        )
                    }
                }
            }
            PackageInstaller.STATUS_SUCCESS -> {
                UpdateInstallerHelper.emitEvent(
                    mapOf("event" to "success", "sessionId" to sessionId)
                )
            }
            PackageInstaller.STATUS_FAILURE_ABORTED -> {
                UpdateInstallerHelper.emitEvent(
                    mapOf(
                        "event" to "cancelled",
                        "code" to "INSTALL_CANCELLED",
                        "message" to (if (message.isNotBlank()) message else "Installation was cancelled by user.")
                    )
                )
            }
            PackageInstaller.STATUS_FAILURE_STORAGE -> {
                UpdateInstallerHelper.emitEvent(
                    mapOf(
                        "event" to "error",
                        "code" to "INSUFFICIENT_STORAGE",
                        "message" to (if (message.isNotBlank()) message else "Insufficient storage space to install update.")
                    )
                )
            }
            PackageInstaller.STATUS_FAILURE_CONFLICT -> {
                UpdateInstallerHelper.emitEvent(
                    mapOf(
                        "event" to "error",
                        "code" to "SIGNATURE_CONFLICT",
                        "message" to (if (message.isNotBlank()) message else "Package conflicts with installed signing key or version.")
                    )
                )
            }
            PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> {
                UpdateInstallerHelper.emitEvent(
                    mapOf(
                        "event" to "error",
                        "code" to "INCOMPATIBLE_APK",
                        "message" to (if (message.isNotBlank()) message else "APK is incompatible with this device.")
                    )
                )
            }
            PackageInstaller.STATUS_FAILURE_INVALID -> {
                UpdateInstallerHelper.emitEvent(
                    mapOf(
                        "event" to "error",
                        "code" to "INVALID_APK",
                        "message" to (if (message.isNotBlank()) message else "APK package is corrupt or invalid.")
                    )
                )
            }
            else -> {
                UpdateInstallerHelper.emitEvent(
                    mapOf(
                        "event" to "error",
                        "code" to "INSTALL_FAILED",
                        "message" to (if (message.isNotBlank()) message else "PackageInstaller failed with status $status")
                    )
                )
            }
        }
    }
}

class UpdateInstallerHelper(private val activity: MainActivity) :
    MethodChannel.MethodCallHandler, EventChannel.StreamHandler {

    companion object {
        @Volatile
        private var eventSink: EventChannel.EventSink? = null

        fun emitEvent(payload: Map<String, Any?>) {
            activityHandlerPost {
                eventSink?.success(payload)
            }
        }

        private fun activityHandlerPost(block: () -> Unit) {
            val act = MainActivity.instance
            if (act != null) {
                act.runOnUiThread(block)
            } else {
                block()
            }
        }
    }

    override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
        eventSink = events
    }

    override fun onCancel(arguments: Any?) {
        eventSink = null
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "getInstalledAppInfo" -> handleGetInstalledAppInfo(result)
            "verifyApk" -> handleVerifyApk(call, result)
            "requestInstallPermission" -> handleRequestInstallPermission(result)
            "installApk" -> handleInstallApk(call, result)
            else -> result.notImplemented()
        }
    }

    private fun handleGetInstalledAppInfo(result: MethodChannel.Result) {
        try {
            val pm = activity.packageManager
            val pkgName = activity.packageName
            val pkgInfo = getInstalledPackageInfo(pm, pkgName)
            val appInfo = pm.getApplicationInfo(pkgName, 0)
            val sourcePath = appInfo.sourceDir
            val sourceFile = File(sourcePath)
            val stat = StatFs(activity.cacheDir.absolutePath)

            result.success(
                mapOf(
                    "packageName" to pkgName,
                    "versionName" to (pkgInfo.versionName ?: ""),
                    "versionCode" to getVersionCode(pkgInfo),
                    "sourceApkPath" to sourcePath,
                    "sourceApkSize" to (if (sourceFile.exists()) sourceFile.length() else 0L),
                    "signingCertSha256s" to extractSigningCertSha256s(pkgInfo),
                    "canRequestPackageInstalls" to canRequestPackageInstalls(),
                    "availableBytes" to stat.availableBytes
                )
            )
        } catch (e: Exception) {
            result.error("APP_INFO_ERROR", e.message, null)
        }
    }

    private fun handleVerifyApk(call: MethodCall, result: MethodChannel.Result) {
        val path = call.argument<String>("path")
        if (path.isNullOrBlank()) {
            result.error("INVALID_PATH", "No APK path supplied", null)
            return
        }
        val expectedPackageId = call.argument<String>("expectedPackageId")
        val expectedVersionName = call.argument<String>("expectedVersionName")
        val expectedCertSha256 = call.argument<String>("expectedCertSha256")

        try {
            val info = verifyApkInternal(
                path = path,
                expectedPackageId = expectedPackageId,
                expectedVersionName = expectedVersionName,
                expectedCertSha256 = expectedCertSha256
            )
            result.success(info)
        } catch (e: ApkVerificationException) {
            result.error(e.code, e.message, null)
        } catch (e: Exception) {
            result.error("VERIFY_FAILED", e.message, null)
        }
    }

    private fun handleRequestInstallPermission(result: MethodChannel.Result) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                val intent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:${activity.packageName}")
                )
                activity.startActivity(intent)
                result.success(true)
            } catch (e: Exception) {
                result.error("PERMISSION_SETTINGS_FAILED", e.message, null)
            }
        } else {
            result.success(true)
        }
    }

    private fun handleInstallApk(call: MethodCall, result: MethodChannel.Result) {
        val path = call.argument<String>("path")
        if (path.isNullOrBlank()) {
            result.error("INVALID_PATH", "No APK path supplied", null)
            return
        }
        val expectedPackageId = call.argument<String>("expectedPackageId")
        val expectedVersionName = call.argument<String>("expectedVersionName")
        val expectedCertSha256 = call.argument<String>("expectedCertSha256")
        val useLegacyView = call.argument<Boolean>("useLegacyView") == true

        val apk = File(path)
        if (!apk.exists()) {
            result.error("FILE_NOT_FOUND", "Downloaded APK is missing", null)
            return
        }

        if (!canRequestPackageInstalls()) {
            result.error(
                "PERMISSION_REQUIRED",
                "Install unknown apps permission is required before updating.",
                null
            )
            return
        }

        try {
            verifyApkInternal(
                path = path,
                expectedPackageId = expectedPackageId,
                expectedVersionName = expectedVersionName,
                expectedCertSha256 = expectedCertSha256
            )
        } catch (e: ApkVerificationException) {
            result.error(e.code, e.message, null)
            return
        } catch (e: Exception) {
            result.error("VERIFY_FAILED", e.message, null)
            return
        }

        if (!useLegacyView) {
            try {
                commitPackageInstallerSession(apk)
                result.success(true)
                return
            } catch (_: SecurityException) {
                result.error("PERMISSION_REQUIRED", "Install permission denied by system.", null)
                return
            } catch (_: Exception) {
                // Fall back to FileProvider ACTION_VIEW if OEM ROM rejects PackageInstaller session.
            }
        }

        try {
            val uri: Uri = FileProvider.getUriForFile(
                activity,
                "${activity.applicationContext.packageName}.fileprovider",
                apk
            )
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            if (intent.resolveActivity(activity.packageManager) == null) {
                result.error("NO_INSTALLER", "No package installer available", null)
                return
            }
            activity.startActivity(intent)
            result.success(true)
        } catch (e: Exception) {
            result.error("INSTALL_FAILED", e.message, null)
        }
    }

    private fun commitPackageInstallerSession(apk: File) {
        val installer = activity.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(
            PackageInstaller.SessionParams.MODE_FULL_INSTALL
        ).apply {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                setAppPackageName(activity.packageName)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
            }
        }

        val sessionId = installer.createSession(params)
        val session = installer.openSession(sessionId)
        try {
            FileInputStream(apk).use { input ->
                session.openWrite("moonstomper_update.apk", 0, apk.length()).use { out ->
                    val buffer = ByteArray(262144)
                    var read: Int
                    while (input.read(buffer).also { read = it } != -1) {
                        out.write(buffer, 0, read)
                    }
                    session.fsync(out)
                }
            }

            val callbackIntent = Intent(activity, InstallResultReceiver::class.java).apply {
                setPackage(activity.packageName)
            }
            val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val pendingIntent = PendingIntent.getBroadcast(
                activity,
                sessionId,
                callbackIntent,
                flags
            )
            session.commit(pendingIntent.intentSender)
        } catch (e: Exception) {
            try {
                session.abandon()
            } catch (_: Exception) {}
            throw e
        } finally {
            session.close()
        }
    }

    private fun canRequestPackageInstalls(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            activity.packageManager.canRequestPackageInstalls()
        } else {
            true
        }
    }

    private fun verifyApkInternal(
        path: String,
        expectedPackageId: String?,
        expectedVersionName: String?,
        expectedCertSha256: String?
    ): Map<String, Any?> {
        val file = File(path)
        if (!file.exists()) {
            throw ApkVerificationException("FILE_NOT_FOUND", "APK file does not exist")
        }

        val pm = activity.packageManager
        val flags = signingFlags()
        @Suppress("DEPRECATION")
        val archiveInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.getPackageArchiveInfo(path, PackageManager.PackageInfoFlags.of(flags.toLong()))
        } else {
            pm.getPackageArchiveInfo(path, flags)
        } ?: throw ApkVerificationException("INVALID_APK", "Could not parse reconstructed APK archive")

        val installedInfo = getInstalledPackageInfo(pm, activity.packageName)
        val installedVersionCode = getVersionCode(installedInfo)
        val archiveVersionCode = getVersionCode(archiveInfo)
        val archivePkg = archiveInfo.packageName ?: ""

        if (archivePkg != activity.packageName) {
            throw ApkVerificationException(
                "PACKAGE_MISMATCH",
                "APK package ID '$archivePkg' does not match '${activity.packageName}'"
            )
        }
        if (!expectedPackageId.isNullOrBlank() && archivePkg != expectedPackageId) {
            throw ApkVerificationException(
                "PACKAGE_MISMATCH",
                "APK package ID '$archivePkg' does not match expected '$expectedPackageId'"
            )
        }

        if (archiveVersionCode < installedVersionCode) {
            throw ApkVerificationException(
                "VERSION_DOWNGRADE",
                "APK versionCode $archiveVersionCode is older than installed $installedVersionCode"
            )
        }

        val archiveVersionName = archiveInfo.versionName ?: ""
        if (!expectedVersionName.isNullOrBlank()) {
            val cleanExpected = expectedVersionName.removePrefix("v").removePrefix("V")
            val cleanActual = archiveVersionName.removePrefix("v").removePrefix("V")
            if (cleanActual.isNotBlank() && cleanActual != cleanExpected) {
                throw ApkVerificationException(
                    "VERSION_MISMATCH",
                    "APK version '$archiveVersionName' does not match expected '$expectedVersionName'"
                )
            }
        }

        val installedCerts = extractSigningCertSha256s(installedInfo)
        val archiveCerts = extractSigningCertSha256s(archiveInfo)
        if (archiveCerts.isEmpty()) {
            throw ApkVerificationException("SIGNATURE_MISSING", "Reconstructed APK has no valid signing certificate")
        }

        val matchesInstalled = installedCerts.isEmpty() || archiveCerts.any { it in installedCerts }
        if (!matchesInstalled) {
            throw ApkVerificationException(
                "SIGNATURE_MISMATCH",
                "APK signing certificate does not match installed application key"
            )
        }

        if (!expectedCertSha256.isNullOrBlank()) {
            val normalizedExpected = expectedCertSha256.trim().lowercase().replace(":", "")
            if (normalizedExpected !in archiveCerts) {
                throw ApkVerificationException(
                    "SIGNATURE_MISMATCH",
                    "APK signing certificate does not match release manifest key"
                )
            }
        }

        return mapOf(
            "valid" to true,
            "packageName" to archivePkg,
            "versionName" to archiveVersionName,
            "versionCode" to archiveVersionCode,
            "signingCertSha256s" to archiveCerts
        )
    }

    private fun signingFlags(): Int {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            PackageManager.GET_SIGNING_CERTIFICATES
        } else {
            @Suppress("DEPRECATION")
            PackageManager.GET_SIGNATURES
        }
    }

    private fun getInstalledPackageInfo(pm: PackageManager, pkgName: String): PackageInfo {
        val flags = signingFlags()
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.getPackageInfo(pkgName, PackageManager.PackageInfoFlags.of(flags.toLong()))
        } else {
            @Suppress("DEPRECATION")
            pm.getPackageInfo(pkgName, flags)
        }
    }

    private fun getVersionCode(info: PackageInfo): Long {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            info.longVersionCode
        } else {
            @Suppress("DEPRECATION")
            info.versionCode.toLong()
        }
    }

    private fun extractSigningCertSha256s(info: PackageInfo): List<String> {
        val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val signingInfo = info.signingInfo
            if (signingInfo != null) {
                if (signingInfo.hasMultipleSigners()) {
                    signingInfo.apkContentsSigners
                } else {
                    signingInfo.signingCertificateHistory
                }
            } else {
                null
            }
        } else {
            @Suppress("DEPRECATION")
            info.signatures
        } ?: return emptyList()

        val md = MessageDigest.getInstance("SHA-256")
        return signatures.map { sig ->
            md.digest(sig.toByteArray()).joinToString("") { "%02x".format(it) }
        }
    }
}

private class ApkVerificationException(val code: String, override val message: String) : Exception(message)
