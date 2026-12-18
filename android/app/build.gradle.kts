plugins {
    id("com.android.application") version "9.0.1"
}

val apiUrl = providers.gradleProperty("guideApiUrl").orElse("http://10.0.2.2:3000").get().trimEnd('/')
require(Regex("https?://[A-Za-z0-9.:-]+").matches(apiUrl)) {
    "guideApiUrl must be an HTTP(S) origin, for example http://10.0.2.2:3000"
}

android {
    namespace = "ru.guideapp.tyumen"
    compileSdk = 36
    buildToolsVersion = "36.0.0"

    defaultConfig {
        applicationId = "ru.guideapp.tyumen"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
        buildConfigField("String", "GUIDE_API_URL", "\"$apiUrl\"")
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("org.maplibre.gl:android-sdk:13.6.1")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}
