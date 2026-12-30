import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val kinoraRoot = rootProject.file("../../")
val androidMetadata = groovy.json.JsonSlurper().parseText(
    providers.exec {
        workingDir(kinoraRoot)
        commandLine("node", "scripts/android-version.cjs", "metadata", "remote")
    }.standardOutput.asText.get()
) as Map<*, *>
val derivedVersionName = androidMetadata["versionName"] as String
val derivedVersionCode = (androidMetadata["versionCode"] as Number).toInt()
require(androidMetadata["packageName"] == "io.github.millsydotdev.kinora.remote")
listOfNotNull(providers.gradleProperty("kinoraVersion").orNull, System.getenv("KINORA_APP_VERSION")).forEach {
    require(it == derivedVersionName) { "Kinora Remote version override disagrees with root package.json." }
}
listOfNotNull(providers.gradleProperty("kinoraVersionCode").orNull, System.getenv("KINORA_VERSION_CODE")).forEach {
    require(it == derivedVersionCode.toString()) { "Kinora Remote version-code override disagrees with version policy." }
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
    namespace = "io.github.millsydotdev.kinora.remote"
    compileSdk = 36

    defaultConfig {
        buildConfigField("boolean", "KINORA_DIRECT_UPDATES", (kinoraDistribution == "direct").toString())
        applicationId = "io.github.millsydotdev.kinora.remote"
        minSdk = 24
        targetSdk = 35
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
        getByName("release") {
            isMinifyEnabled = false
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    buildFeatures { buildConfig = true }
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
    testImplementation("org.json:json:20260814")
}
