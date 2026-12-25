plugins {
    id("com.android.application") version "9.0.1"
}

val endpoint = providers.gradleProperty("guideApiUrl").orElse("").get().trimEnd('/')
require(endpoint.isEmpty() || endpoint.matches(Regex("https://[a-zA-Z0-9.-]+(:[0-9]+)?"))) {
    "guideApiUrl must be an HTTPS origin"
}

android {
    buildFeatures { buildConfig = true }
    buildTypes {
        getByName("debug") {
            val debugEndpoint = endpoint.ifEmpty { "http://127.0.0.1:3000" }
            buildConfigField("String", "GUIDE_API", "\"$debugEndpoint\"")
        }
        getByName("release") {
            buildConfigField("String", "GUIDE_API", "\"$endpoint\"")
        }
    }
    namespace = "ru.guideapp.tyumen"
    compileSdk = 36
    buildToolsVersion = "36.0.0"

    defaultConfig {
        applicationId = "ru.guideapp.tyumen"
        minSdk = 26
        targetSdk = 36
        versionCode = 2
        versionName = "0.1.1"
    }

    androidResources {
        noCompress += "pmtiles"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("org.maplibre.gl:android-sdk:13.6.1")
}

// Keep generated assets outside src/. A clean checkout only needs Node, npm and the Android toolchain.
val ui = rootProject.file("frontend")
val npm = if (System.getProperty("os.name").startsWith("Windows")) "npm.cmd" else "npm"
val installUi by tasks.registering(Exec::class) {
    workingDir(ui)
    inputs.files(ui.resolve("package.json"), ui.resolve("package-lock.json"))
    outputs.dir(ui.resolve("node_modules"))
    commandLine(npm, "ci", "--no-audit", "--no-fund")
}
val buildUi by tasks.registering(Exec::class) {
    dependsOn(installUi)
    workingDir(ui)
    inputs.dir(ui.resolve("public"))
    inputs.dir(ui.resolve("src"))
    inputs.files(ui.listFiles()!!.filter { it.isFile })
    outputs.dir(ui.resolve("dist"))
    commandLine(npm, "run", "build")
}
android.sourceSets["main"].assets.srcDir(ui.resolve("dist"))
tasks.named("preBuild") { dependsOn(buildUi) }
