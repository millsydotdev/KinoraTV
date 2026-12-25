import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

val kinoraRoot = rootProject.file("../../../")
val androidMetadata = groovy.json.JsonSlurper().parseText(
    providers.exec {
        workingDir(kinoraRoot)
        commandLine("node", "scripts/android-version.cjs", "metadata", "tv")
    }.standardOutput.asText.get()
) as Map<*, *>
val derivedVersionName = androidMetadata["versionName"] as String
val derivedVersionCode = (androidMetadata["versionCode"] as Number).toInt()
require(androidMetadata["packageName"] == "io.github.millsydotdev.kinora")
tauriProperties.getProperty("tauri.android.versionName")?.let {
    require(it == derivedVersionName) { "Tauri Android versionName disagrees with root package.json." }
}
tauriProperties.getProperty("tauri.android.versionCode")?.let {
    require(it == derivedVersionCode.toString()) { "Tauri Android versionCode disagrees with version policy." }
}

val keystoreProperties = Properties().apply {
    val propFile = rootProject.file("keystore.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

val releaseKeystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
    ?: keystoreProperties.getProperty("storeFile")
val releaseStorePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
    ?: keystoreProperties.getProperty("storePassword")
val releaseKeyAlias = System.getenv("ANDROID_KEY_ALIAS")
    ?: keystoreProperties.getProperty("keyAlias")
val releaseKeyPassword = System.getenv("ANDROID_KEY_PASSWORD")
    ?: keystoreProperties.getProperty("keyPassword")
val hasReleaseSigning = !releaseKeystorePath.isNullOrBlank() &&
    file(releaseKeystorePath).exists() &&
    !releaseStorePassword.isNullOrBlank() &&
    !releaseKeyAlias.isNullOrBlank() &&
    !releaseKeyPassword.isNullOrBlank()

// Hosted verifier fixtures share one explicit disposable debug identity.
val ciDebugKeystore = System.getenv("KINORA_CI_ANDROID_DEBUG_KEYSTORE")?.let { supplied ->
    require(System.getenv("GITHUB_ACTIONS") == "true") { "CI debug signing identity is hosted-runner only." }
    val runnerTemp = requireNotNull(System.getenv("RUNNER_TEMP"))
    val expected = file(runnerTemp).canonicalFile.resolve("kinora-ci-android-debug-signing/debug.keystore")
    val candidate = file(supplied)
    require(candidate.isFile && candidate.canonicalFile == expected && candidate.absoluteFile == expected) {
        "Prepared disposable CI debug signing identity is missing or invalid."
    }
    candidate
}

val kinoraDistribution = providers.gradleProperty("kinoraDistribution").orElse("direct").get()
require(kinoraDistribution in listOf("direct", "store"))

android {
    sourceSets.getByName("main").java.srcDir(kinoraRoot.resolve("android-update/src/main/kotlin"))
    if (kinoraDistribution == "store") sourceSets.getByName("main").manifest.srcFile("src/store/AndroidManifest.xml")
    compileSdk = 37
    namespace = "io.github.millsydotdev.kinora"
    defaultConfig {
        buildConfigField("boolean", "KINORA_DIRECT_UPDATES", (kinoraDistribution == "direct").toString())
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        applicationId = "io.github.millsydotdev.kinora"
        minSdk = 24
        targetSdk = 37
        versionCode = derivedVersionCode
        versionName = derivedVersionName
    }
    signingConfigs {
        if (ciDebugKeystore != null) {
            getByName("debug") {
                storeFile = ciDebugKeystore
                storeType = "JKS"
                storePassword = "android"
                keyAlias = "androiddebugkey"
                keyPassword = "android"
            }
        }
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
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            // Keep local debugger symbols; hosted verifier artifacts must fit the
            // unchanged updater limit without changing any executable code.
            if (ciDebugKeystore == null) packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
