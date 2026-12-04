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

if (keystorePropertiesFile.exists()) {
    FileInputStream(keystorePropertiesFile).use { keystoreProperties.load(it) }
    val storeFilePath = keystoreProperties.getProperty("storeFile")
    val candidateStoreFile = storeFilePath?.takeIf { it.isNotBlank() }?.let { rootProject.file(it) }
    hasReleaseSigning = candidateStoreFile != null &&
        candidateStoreFile.exists() &&
        !keystoreProperties.getProperty("storePassword").isNullOrBlank() &&
        !keystoreProperties.getProperty("keyAlias").isNullOrBlank() &&
        !keystoreProperties.getProperty("keyPassword").isNullOrBlank()
    if (hasReleaseSigning) {
        releaseStoreFile = candidateStoreFile
    }
}

android {
    namespace = "com.moonstomper.chat"

    compileSdk = 36
    ndkVersion = flutter.ndkVersion

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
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
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
                storeFile = releaseStoreFile
                storePassword = keystoreProperties.getProperty("storePassword")
            }
        }
    }

    defaultConfig {
        applicationId = "com.moonstomper.chat"

        minSdk = flutter.minSdkVersion
        targetSdk = 34
        versionCode = 10158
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
            "Release signing is not configured. Copy android/key.properties.example " +
                "to android/key.properties and set storeFile, storePassword, keyAlias " +
                "and keyPassword (or provide the equivalent CI secrets). Keep the " +
                "keystore and key.properties out of git."
        )
    }
}

dependencies {
    implementation("com.google.firebase:firebase-messaging:24.0.0")
    implementation("androidx.core:core-ktx:1.13.1")
}

flutter {
    source = "../.."
}
