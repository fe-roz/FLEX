plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.feroz.flexviewer"
    compileSdk = 34

    defaultConfig {
        // One app for every map (FLEX Field). Maps are zips opened inside it,
        // not baked into the APK, so there is no per-cave identity any more.
        applicationId = "com.feroz.flexfield"
        minSdk        = 26
        targetSdk     = 34
        // Raise both with every change to the viewer or this app; the iPhone app shows versionName too (iphone/README.md).
        versionCode   = 17
        versionName   = "2.15"
        manifestPlaceholders["appLabel"] = "@string/app_name"

        // -PsecondApp: "FLEX Field 2", an app of its own beside FLEX Field (own maps and notes), for a build signed
        // on another computer, which the phone would refuse as an update of the first.
        if (project.hasProperty("secondApp")) {
            applicationId = "com.feroz.flexfield2"
            manifestPlaceholders["appLabel"] = "FLEX Field 2"
        }

        // ML Kit's on-device text reader (scan import) is native code, ~11 MB
        // per ABI. Phones are ARM; drop this line to build for an x86 emulator.
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a") }
    }

    // The viewer is not copied into the app: viewer_build/ itself is an asset
    // folder, so viewer.html and libs/ ship exactly as they are in the repo and
    // a viewer fix needs nothing but a rebuild. The map list lives in
    // src/main/flexfield-assets. (src/main/assets is left out on purpose: it
    // holds the old per-cave payloads, which must not end up in this APK.)
    sourceSets {
        getByName("main") {
            assets.setSrcDirs(listOf("src/main/flexfield-assets", "../../viewer_build"))
        }
    }

    buildTypes {
        release {
            // No shrinking: there is little code here and nothing to gain.
            isMinifyEnabled  = false
            isShrinkResources = false
            // Sideload builds are signed with the debug key so `assembleRelease`
            // produces something installable without a keystore ceremony.
            signingConfig = signingConfigs.getByName("debug")
        }
        debug {
            isMinifyEnabled = false
        }
    }

    // src/test runs on a computer, without a phone (tools/ci/README.md): Robolectric stands in for Android.
    testOptions {
        unitTests.all { it.jvmArgs("--add-opens=java.base/java.io=ALL-UNNAMED") }      // its files opened from a content address
    }

    // lintVital on release builds costs time and adds nothing to a sideloaded APK.
    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.2")
    implementation("androidx.webkit:webkit:1.11.0")
    // "Import shots from scan": ML Kit Text Recognition v2, Latin script, the
    // BUNDLED artifact. Its model ships inside the APK, so pages are read offline
    // with no Play Services download (the unbundled play-services-mlkit-text-
    // recognition would fetch the model over the network instead).
    implementation("com.google.mlkit:text-recognition:16.0.1")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.13")
}
