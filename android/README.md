# Zombies vs Towers for Android

This project packages the deployed game as an Android **Trusted Web Activity (TWA)**. The installed browser renders the game and owns its cookies, Google sign-in and security UI. There is no embedded WebView, JavaScript bridge, copied session token or custom OAuth callback.

The launcher uses the owner's reviewed HTTPS origin and ignores incoming URLs and extras. A browser that supports TWA removes its address bar only after Digital Asset Links verification. If verification or TWA support is unavailable, the browser retains its normal Custom Tab UI. With no compatible browser, the app tries the normal HTTPS handler and presents a retry screen if none exists. This is an online game shell; installing the APK does not make the hosted game available offline.

## Native startup artwork — 2.0.4 / versionCode 3

The APK and AAB include an unchanged copy of the prepared `assets/content-loader/outpost-strip.webp` at `app/src/main/res/drawable-nodpi/startup_cover.webp`: 720×378, 66,696 bytes, SHA-256 `0eadb9b9962ef852f9cb203009d8db91e825f866ae52073882d0b0cb99a1317c`. The launcher renders that image before starting its browser connection. A previously verified seasonal cover is used when available. It does not wait for a network request or insert a timed splash delay.

Android 12 and later still show Android's brief system launch screen first, with the existing launcher icon. The full prepared cover appears in the native Activity and is offered to a supporting TWA browser through the existing AndroidX Browser V1 splash API. Unsupported splash transfer uses the normal TWA/Custom Tab fallback. This change does not modify launcher icons, replace the browser with a WebView, read browser cookies or add a JavaScript/authentication bridge. [Android system splash screens](https://developer.android.com/develop/ui/views/launch/splash-screen) · [TWA splash parameters](https://developer.android.com/reference/androidx/browser/trusted/splashscreens/SplashScreenParamKey).

The native background refresh reads only public `GET /startup.json` at the compiled game origin. The descriptor uses `schema: 1`, a bounded `assetVersion`, one of the six known themes, and `cover` fields `url`, `sha256`, `bytes`, `width: 720`, `height: 378`. Only the exact default/festival cover paths are accepted, with `?v=` equal to the complete 64-character SHA-256. External URLs, redirects, extra query parameters, different image dimensions and unknown themes are refused. JSON is capped at 16 KiB and WebP data at 256 KiB. Response type, declared/actual byte lengths, WebP container, SHA-256 and decoded dimensions are checked before replacement.

This is public HTTPS metadata for a cosmetic image; it does not authorize executable content, app updates, accounts or rewards. The signed game-content updater and native compatibility rules keep their separate verification. Startup refresh sends no account credentials and cannot alter the compiled browser launch URL.

The cache is one atomic container in the app's private no-backup directory, containing matching metadata and verified image bytes. A failed or interrupted download retains the previous image; an invalid local cache falls back to the bundled cover. Refresh attempts are limited to once every six hours or the next Bangkok calendar day, including failed requests, and are never background polling. The downloaded image is used on a subsequent launch, so the visible startup frame does not change mid-launch.

The non-exported `StartupArtworkProvider` exposes only `cache/startup-browser/`, which contains a copy of the public cover. Only the selected browser receives temporary read permission. Normal navigation completion, fallback and Activity cleanup revoke that permission. No account, session, signing or save file is inside that directory.

This native presentation requires installing versionCode 3. Existing versionCode 2 remains compatible with ordinary signed web-content updates; this change does not raise the server's minimum native version. A signed update must use the original app key and be checked against the previous APK. Device installation, the actual Android system splash, browser handoff, Digital Asset Links and sign-in require a physical device or emulator; a successful JVM/Gradle build does not establish those results.

The JVM suite also runs Node 24 against the actual `startupMetadata()` producer and all six prepared image files, then validates the resulting field names, paths, dimensions, lengths and hashes through the native policy. This catches server/native schema drift without substituting a hand-written manifest fixture. The Android CI already installs Node 24 before these tests.

## Permanent identity

The owner confirmed that there was no previous APK, AAB or signing key and authorized the first persistent signing identity on 2026-12-11. The original private key is backed up outside this repository. **Never generate a replacement key to fix a build error.**

| Item | Value |
| --- | --- |
| Application ID | `com.zombiesvstowers.game` |
| First version | `2.0.0` / versionCode `1` |
| Web origin | `https://zombiesvstowers.thanawutmalirum29.workers.dev` |
| App certificate SHA-256 | `9D:25:22:1A:B2:C1:2D:DC:14:11:0C:17:34:4C:79:50:09:2B:7C:6E:FC:92:5E:92:51:77:7C:E1:B7:A2:7F:1E` |
| Separate upload certificate SHA-256 | `F8:BB:72:54:B5:40:53:48:30:A1:71:A9:A7:F2:12:C4:B1:C3:24:BC:63:41:E0:55:CC:92:E3:5C:72:C6:79:1F` |
| Android minimum / target | API 23 / API 36 |

`app-config.properties` is the public source of truth for these values. Passwords and private keys must stay outside the repository. A certificate fingerprint is public and cannot sign an app. The Gradle release guard unlocks the supplied private key, verifies its certificate validity and compares its SHA-256 against this pinned configuration. Missing inputs, a mismatched key or an invalid origin stop the release build.

An Android update preserves the existing application ID and app-signing identity and uses a higher `versionCode`. Keep one monotonically increasing sequence across direct APK distribution and Google Play. For example, release `1` → `2` → `3`; do not reset the number when creating a Play listing, changing the website, changing computers or renaming the GitHub account. Before each update, inspect the highest code already distributed in every channel and choose a larger one. The release helper can additionally compare a previous APK using `--previous-apk PATH`. [Android app updates](https://developer.android.com/google/play/app-updates) · [Versioning](https://developer.android.com/studio/publish/versioning).

## Toolchain and verification builds

The pinned build uses Android Gradle Plugin `8.13.2`, Gradle `8.13`, AndroidX Browser `1.10.0`, SDK `36` and Build Tools `36.0.0`. Use JDK 21 to run the build; Java sources target 17. AGP 8.13 supports API 36.1 and requires Gradle 8.13 or newer and JDK 17 or newer. AndroidX Browser 1.10.0 has minimum API 23. The Gradle distribution and wrapper JAR use the official SHA-256 values; the verification helper also pins the official bundletool `1.18.3` checksum. [AGP compatibility](https://developer.android.com/build/releases/agp-8-13-0-release-notes) · [AndroidX Browser](https://developer.android.com/jetpack/androidx/releases/browser) · [Gradle checksums](https://gradle.org/release-checksums/) · [bundletool](https://github.com/google/bundletool/releases/tag/1.18.3).

Install those Android SDK components with Android Studio's SDK Manager or the official command-line tools, and set `ANDROID_HOME` to that SDK. The Linux CI workflows run `scripts/setup-sdk.mjs` to install checksum-verified Google command-line tools and the exact SDK components into runner temporary storage; they do not assume `sdkmanager` is already installed or on the PATH. Then run:

```sh
cd android
./gradlew :app:assembleDebug :app:assembleVerification :app:bundleVerification :app:testDebugUnitTest :app:lintDebug
```

Windows users can use `gradlew.bat`; the Node release helpers require Node 24, Java, the SDK and `curl` on the PATH. The APK verifier is primarily exercised in Linux CI.

The three variants have deliberate identities:

| Variant | Package | Purpose |
| --- | --- | --- |
| `debug` | `com.zombiesvstowers.game.debug` | Installable developer preview signed with the local Android debug key; never distribute as a stable release |
| `verification` | `com.zombiesvstowers.game.verification` | Unsigned APK and AAB for compiling release code in CI without release secrets |
| `release` | `com.zombiesvstowers.game` | Owner-signed release; requires the external permanent key and matching pinned certificate |

`ZVT_ANDROID_DEBUG_ORIGIN` may point debug and verification builds at another public HTTPS origin. It cannot override the release origin. No variant supports an arbitrary launch URL from an intent. The CI workflow compiles both verification formats, runs URI-policy unit tests and Android lint, validates the AAB structure, and proves that a release fails without the owner key. Debug/verification artifacts do not validate production signing, device installation or provider setup.

## Build the signed APK and AAB

Restore the existing original app-signing PKCS12 keystore and the separate upload keystore from the owner's private backup. Supply the inputs through environment variables. A password can be provided through a UTF-8 password file with mode `0600`, using the `_FILE` names below, so it never appears in command-line arguments or shell history.

```sh
export ANDROID_HOME=/absolute/path/to/android-sdk
export ZVT_ANDROID_KEYSTORE_PATH=/private/path/app-signing.p12
export ZVT_ANDROID_KEY_ALIAS=zombiesvstowers-app
export ZVT_ANDROID_KEYSTORE_PASSWORD_FILE=/private/path/app-password.txt
export ZVT_ANDROID_KEY_PASSWORD_FILE=/private/path/app-password.txt
export ZVT_ANDROID_UPLOAD_KEYSTORE_PATH=/private/path/upload-signing.p12
export ZVT_ANDROID_UPLOAD_KEY_ALIAS=zombiesvstowers-upload
export ZVT_ANDROID_UPLOAD_KEYSTORE_PASSWORD_FILE=/private/path/upload-password.txt
export ZVT_ANDROID_UPLOAD_KEY_PASSWORD_FILE=/private/path/upload-password.txt
node android/scripts/build-release.mjs --with-upload-key
```

The corresponding variables without `_FILE` also work for a CI secret store. The helper builds the installable APK with the original **app-signing key**, then the AAB with the separate **upload key**. It verifies the APK with `apksigner`, reads and verifies every signed payload entry in the AAB, validates its structure with bundletool, and compares package/version/SDK values against the reviewed configuration. It produces:

```text
android/build/distributions/zombies-vs-towers-2.0.0-1.apk
android/build/distributions/zombies-vs-towers-2.0.0-1.aab
android/build/distributions/release-manifest.json
android/build/distributions/SHA256SUMS.txt
android/build/distributions/assetlinks.json
```

The APK installs on Android. The AAB is the Google Play upload format and cannot be installed directly. Release metadata and `SHA256SUMS.txt` contain public evidence only. The helper never creates, rotates, uploads or copies a private key into a distribution artifact. A release is approved by this helper only when the public `release-manifest.json` was written successfully in that run. If a build is interrupted, old artifact files may still exist; use the verified manifest and checksums, not a filename alone.

For a future update, increase the committed version code, use the same original app key, and run:

```sh
node android/scripts/build-release.mjs --with-upload-key --previous-apk /private/releases/previous-release.apk
```

The previous APK check enforces the same package, the same original app certificate and a higher new code. It does not query Play Console, so check that channel's highest code separately. Test an in-place update on an Android device using `adb install -r NEW.apk`; do not uninstall first. Confirm progress/account state survives. The TWA shares the selected browser's site data; changing browsers, deleting browser data or deleting an account can affect that data even when the Android app identity is unchanged.

## GitHub Actions release

`.github/workflows/android-release.yml` is a manually dispatched workflow restricted to `main`; it builds and uploads downloadable artifacts without publishing to Google Play. In the repository, open **Settings → Secrets and variables → Actions** and set these existing-key repository secrets. A GitHub Environment or paid plan is not required. Only the owner or trusted maintainers should be able to modify the release workflow or dispatch a signed release:

| App key | Upload key |
| --- | --- |
| `ZVT_ANDROID_KEYSTORE_BASE64` | `ZVT_ANDROID_UPLOAD_KEYSTORE_BASE64` |
| `ZVT_ANDROID_KEY_ALIAS` | `ZVT_ANDROID_UPLOAD_KEY_ALIAS` |
| `ZVT_ANDROID_KEYSTORE_PASSWORD` | `ZVT_ANDROID_UPLOAD_KEYSTORE_PASSWORD` |
| `ZVT_ANDROID_KEY_PASSWORD` | `ZVT_ANDROID_UPLOAD_KEY_PASSWORD` |

Store a base64 representation of each original PKCS12 file in the corresponding secret; base64 is only an encoding and is not encryption. The action decodes the files into the runner's temporary directory, disables Gradle cache for the signing job, verifies both final certificates and the public Digital Asset Links, uploads only the explicit public artifact list, and removes the temporary key files. No pull-request workflow receives signing secrets. The owner's private backup remains the recovery source.

For a manual AAB-only build, set `ZVT_ANDROID_SIGNING_ROLE=upload` and provide the upload key in the primary `ZVT_ANDROID_*` variables, then run `./gradlew :app:bundleRelease`. This role is rejected for a distributable APK. Running the helper without `--with-upload-key` explicitly signs both outputs with the original app key; the default documented release uses the separate upload key.

## Bind the website to the installed app

Generate and deploy the public association:

```sh
node android/scripts/assetlinks.mjs .well-known/assetlinks.json
node android/scripts/verify-deployment.mjs
```

The exact file must be served at `https://zombiesvstowers.thanawutmalirum29.workers.dev/.well-known/assetlinks.json`, returning HTTP 200 with `application/json`, without a redirect or authentication wall. The statement contains `com.zombiesvstowers.game` and the original **app-signing** certificate only. Do not put the upload certificate, any password or any private key in that file. The native manifest contains the reverse app-to-website statement.

The `assetlinks.json` file proves the website and installed app are associated; it does not configure Google OAuth, Turnstile, an app store account or a privacy policy. Verification can be cached by the browser, so retest after the deployed file is available. If the address bar remains visible, investigate the deployed origin, package and installed certificate; do not disable browser verification to make a release appear verified. [TWA integration](https://developer.chrome.com/docs/android/trusted-web-activity/integration-guide) · [Digital Asset Links](https://developers.google.com/digital-asset-links/v1/getting-started).

## Google sign-in and gameplay status

This shell opens the deployed web experience. Web login runs in the selected browser using the existing web Google client and server session flow; the native launcher never receives an OAuth token. Other origins, including Google sign-in, retain browser security UI and are not added as trusted game origins. This avoids embedded-WebView authorization, which Google's OAuth policy prohibits. [OAuth policy for secure browsers](https://developers.google.com/identity/protocols/oauth2/policies#secure-response-handling) · [TWA concepts](https://developer.chrome.com/docs/android/trusted-web-activity/).

The first Android build does **not** establish that real Google login, Turnstile or online account synchronization has been configured. The deployed legacy game can be played while online mode remains gated. After the owner configures the web providers for the exact production origin, verify sign-in, sign-out, popup cancellation, returning to the game, connection loss and a second device in the real Android browser. A future fully native login flow would need its own reviewed Credential Manager/OAuth/server design; it is not implied by this wrapper.

## Preserve the same installed certificate on Google Play

Before the first normal testing/production publication, enroll Play App Signing using **the existing original app-signing key supplied by the owner**. In Play Console's signing setup, choose the option to change the key and provide a copy of the existing signing key, following Google's current encryption/upload instructions. Register the separate upload certificate for uploading AABs. Never assume that accepting a default Google-generated app key preserves the sideloaded APK's certificate.

The upload certificate authenticates the AAB uploader. Google Play signs the delivered APK with the app-signing key recorded in Play Console. Compare **App signing key certificate → SHA-256** against the permanent value above, then download an APK from a normal testing track and verify its installed/delivery certificate before promising updates from a direct APK to Play. Keep the original local app key and its private backup for future direct APKs. Do not choose a signing-key upgrade/rotation as a routine maintenance step when the requirement is the exact same certificate. [Android app signing](https://developer.android.com/studio/publish/app-signing) · [Play App Signing enrollment and existing-key option](https://support.google.com/googleplay/android-developer/answer/9842756).

**Internal App Sharing re-signs builds with a separate testing certificate**, so it is not evidence that this original identity was preserved. Use a normal internal/closed testing track or the directly signed APK for that check. [Internal App Sharing certificates](https://support.google.com/googleplay/android-developer/answer/9844679).

Target API 36 is configured for the current Play submission requirement, but a valid APK/AAB is not a completed store listing or a promise of approval. The owner must complete the Play account, testing/access requirements, store listing, privacy/data-safety declarations, content rating, any ads declarations, and an accessible account-deletion flow if accounts can be created. Recheck current Play policy at submission time. [Target API requirements](https://support.google.com/googleplay/android-developer/answer/11926878) · [Account deletion](https://support.google.com/googleplay/android-developer/answer/13327111).

## Device acceptance checks

Before calling a release device-tested, confirm these behaviors on an Android phone or emulator:

1. Install the signed APK and check that the package and SHA-256 match the release manifest.
2. Launch with a supporting browser and verify the game loads from the exact HTTPS origin; after DAL verification it should use the TWA surface.
3. Confirm first-time play, tower placement, a battle, rotation, large text and Android Back behavior. The native launch screen must not repeatedly reopen after Back.
4. Exercise a browser without TWA support and an unavailable browser. The fallback must preserve browser UI or show retry, without an embedded WebView.
5. Verify real provider login and account actions only after provider configuration is complete; check cancellation and return-to-game behavior.
6. For later versions, install an old original-key release first and update with `adb install -r`, preserving progress. Check the direct-to-Play update path separately after Play signing is enrolled.

Automated compilation, lint, origin tests, signature checks and bundle validation are recorded separately from these device/provider checks. Keep the release evidence honest about which were actually performed.
