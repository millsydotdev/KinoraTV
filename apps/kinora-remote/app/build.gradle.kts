import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val rootPkgFile = rootProject.file("../../package.json")
val derivedVersionName = run {
    val override = providers.gradleProperty("kinoraVersion").orNull
        ?: System.getenv("KINORA_APP_VERSION")
    if (!override.isNullOrBlank()) {
        override.trim().removePrefix("v")
    } else if (rootPkgFile.exists()) {
        Regex("\"version\"\\s*:\\s*\"([^\"]+)\"")
            .find(rootPkgFile.readText())
            ?.groupValues
            ?.getOrNull(1)
            ?: "0.1.0"
    } else {
        "0.1.0"
    }
}

val derivedVersionCode = run {
    val override = (providers.gradleProperty("kinoraVersionCode").orNull
        ?: System.getenv("KINORA_VERSION_CODE"))?.toIntOrNull()
    if (override != null && override > 0) {
        override
    } else {
        val parts = derivedVersionName.substringBefore("-").split(".")
        val major = parts.getOrNull(0)?.toIntOrNull() ?: 0
        val minor = parts.getOrNull(1)?.toIntOrNull() ?: 1
        val patch = parts.getOrNull(2)?.toIntOrNull() ?: 0
        maxOf(1, major * 10000 + minor * 100 + patch)
    }
}

val keystoreProps = Properties().apply {
    val propFile = rootProject.file("keystore.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

val releaseKeystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
    ?: keystoreProps.getProperty("storeFile")
val releaseStorePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
    ?: keystoreProps.getProperty("storePassword")
val releaseKeyAlias = System.getenv("ANDROID_KEY_ALIAS")
    ?: keystoreProps.getProperty("keyAlias")
val releaseKeyPassword = System.getenv("ANDROID_KEY_PASSWORD")
    ?: keystoreProps.getProperty("keyPassword")
val hasReleaseSigning = !releaseKeystorePath.isNullOrBlank() &&
    file(releaseKeystorePath).exists() &&
    !releaseStorePassword.isNullOrBlank() &&
    !releaseKeyAlias.isNullOrBlank() &&
    !releaseKeyPassword.isNullOrBlank()

android {
    namespace = "io.github.millsydotdev.kinora.remote"
    compileSdk = 36

    defaultConfig {
        applicationId = "io.github.millsydotdev.kinora.remote"
        minSdk = 24
        targetSdk = 35
        versionCode = derivedVersionCode
        versionName = derivedVersionName
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(releaseKeystorePath!!)
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
}

kotlin {
    compilerOptions { jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_1_8) }
}

dependencies {
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    testImplementation("junit:junit:4.13.2")
}
