import java.io.File
import java.io.FileInputStream
import java.util.Properties

plugins {
    id("com.android.application")
    id("kotlin-android")

    id("dev.flutter.flutter-gradle-plugin")
    id("com.google.gms.google-services")
}




val keystorePropertiesFile = rootProject.file("key.properties")
val keystoreProperties = Properties()
var hasReleaseSigning = false
var releaseStoreFile: java.io.File? = null
var releaseStorePassword: String? = null
var releaseKeyAlias: String? = null
var releaseKeyPassword: String? = null

fun enableSigningIfComplete(
    candidateStoreFile: java.io.File?,
    storePassword: String?,
    keyAlias: String?,
    keyPassword: String?,
): Boolean {
    val complete = candidateStoreFile != null &&
        candidateStoreFile.exists() &&
        !storePassword.isNullOrBlank() &&
        !keyAlias.isNullOrBlank() &&
        !keyPassword.isNullOrBlank()
    if (complete) {
        releaseStoreFile = candidateStoreFile
        releaseStorePassword = storePassword
        releaseKeyAlias = keyAlias
        releaseKeyPassword = keyPassword
    }
    return complete
}

// 1) Local development: android/key.properties (gitignored) wins when complete.
if (keystorePropertiesFile.exists()) {
    FileInputStream(keystorePropertiesFile).use { keystoreProperties.load(it) }
    val storeFilePath = keystoreProperties.getProperty("storeFile")
    val candidateStoreFile = storeFilePath?.takeIf { it.isNotBlank() }?.let { rootProject.file(it) }
    hasReleaseSigning = enableSigningIfComplete(
        candidateStoreFile,
        keystoreProperties.getProperty("storePassword"),
        keystoreProperties.getProperty("keyAlias"),
        keystoreProperties.getProperty("keyPassword"),
    )
}

// 2) CI/cloud fallback: env vars pointing at a decoded keystore (GitHub Actions
//    decodes ANDROID_KEYSTORE_BASE64 to a temp file; no secrets in tracked files).
if (!hasReleaseSigning) {
    val envStoreFile = System.getenv("ANDROID_KEYSTORE_FILE")
        ?.takeIf { it.isNotBlank() }
        ?.let { File(it) }
    hasReleaseSigning = enableSigningIfComplete(
        envStoreFile,
        System.getenv("ANDROID_KEYSTORE_PASSWORD"),
        System.getenv("ANDROID_KEY_ALIAS"),
        System.getenv("ANDROID_KEY_PASSWORD"),
    )
}

android {
    namespace = "com.moonstomper.chat"

    compileSdk = 36
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
        // Required by flutter_local_notifications (desugar_jdk_libs below).
        isCoreLibraryDesugaringEnabled = true
    }

    kotlinOptions {
        jvmTarget = JavaVersion.VERSION_17.toString()
    }

    signingConfigs {
        getByName("debug") {
            enableV1Signing = true
            enableV2Signing = true
        }
        if (hasReleaseSigning) {
            create("release") {
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
                storeFile = releaseStoreFile
                storePassword = releaseStorePassword
            }
        }
    }

    defaultConfig {
        applicationId = "com.moonstomper.chat"

        minSdk = flutter.minSdkVersion
        targetSdk = 34
        versionCode = 10205
        versionName = flutter.versionName
    }

    buildTypes {
        release {



            signingConfig = if (hasReleaseSigning) signingConfigs.getByName("release") else null
        }
    }
}



gradle.taskGraph.whenReady {
    val releaseRequested = allTasks.any { task ->
        task.project == project &&
            task.name.contains("Release") &&
            (task.name.startsWith("assemble") ||
                task.name.startsWith("bundle") ||
                task.name.startsWith("package"))
    }
    if (releaseRequested && !hasReleaseSigning) {
        throw GradleException(
            "Release signing is not configured. Locally: copy android/key.properties.example " +
                "to android/key.properties and set storeFile, storePassword, keyAlias " +
                "and keyPassword. In CI: set ANDROID_KEYSTORE_FILE, ANDROID_KEYSTORE_PASSWORD, " +
                "ANDROID_KEY_ALIAS and ANDROID_KEY_PASSWORD. Keep the keystore and " +
                "key.properties out of git."
        )
    }
}

dependencies {
    // Firebase Messaging comes from the firebase_messaging Flutter plugin
    // (the previous hand-pinned 24.0.0 here shadowed its version with the
    // custom Java service, which has been removed in favor of FlutterFire).
    implementation("androidx.core:core-ktx:1.13.1")
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")
}

flutter {
    source = "../.."
}
