# Pulse Circle — Android Play Store Build Guide

## Prerequisites

Install these on your local machine:
- **Android Studio** (latest) — https://developer.android.com/studio
- **Java 17+** — bundled with Android Studio
- **Node.js 18+**
- **pnpm** — `npm install -g pnpm`

---

## One-Time Setup (already done in this repo)

These steps have already been completed:
- `capacitor.config.json` configured
- `android/` project generated via `npx cap add android`
- `AndroidManifest.xml` configured for portrait + fullscreen
- `build.gradle` configured for AAB + R8 optimization
- `MainActivity.java` configured for immersive fullscreen

---

## Step 1 — Set your Production API URL

When running on a real Android device, the leaderboard API needs an absolute URL.

1. Deploy the API server to production (see Replit deploy)
2. Open `public/script.js` and find this line:
   ```js
   ? '' // TODO: replace with your production URL, e.g. 'https://YOUR-APP.replit.app'
   ```
3. Replace the empty string with your deployed URL:
   ```js
   ? 'https://your-app-name.replit.app'
   ```

---

## Step 2 — Build Web Assets + Sync to Android

From inside `artifacts/aura-game/`:

```bash
pnpm build:cap
```

This command:
1. Copies all game files (`public/` + `index.html`) into `cap-dist/`
2. Runs `npx cap sync android` to push assets into the Android WebView

---

## Step 3 — Generate a Signing Keystore (one time only)

```bash
keytool -genkey -v \
  -keystore aura-circle.jks \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000 \
  -alias aura-circle
```

Keep the `.jks` file safe — **never commit it to Git**.

---

## Step 4 — Configure Signing in build.gradle

Open `android/app/build.gradle` and uncomment the `signingConfig` line in `buildTypes.release`:

```groovy
release {
    ...
    signingConfig signingConfigs.release  // ← uncomment this
}
```

Then set environment variables before building:

```bash
export KEYSTORE_PATH=/path/to/aura-circle.jks
export KEYSTORE_PASSWORD=your_store_password
export KEY_ALIAS=aura-circle
export KEY_PASSWORD=your_key_password
```

---

## Step 5 — Build the AAB

```bash
cd android
./gradlew bundleRelease
```

The signed AAB will be at:
```
android/app/build/outputs/bundle/release/app-release.aab
```

---

## Step 6 — Upload to Play Store

1. Go to https://play.google.com/console
2. Create a new app → "Pulse Circle"
3. Go to **Release → Production → Create new release**
4. Upload `app-release.aab`
5. Fill in store listing, screenshots, content rating
6. Submit for review

---

## Development Workflow (after initial setup)

```bash
# After making game changes:
pnpm build:cap          # rebuild + sync

# Open in Android Studio:
pnpm cap:open

# Run directly on connected device:
pnpm cap:run
```

---

## App Details

| Field | Value |
|-------|-------|
| App ID | `com.auracircle.game` |
| App Name | Pulse Circle |
| Min Android | 7.0 (API 24) |
| Target Android | 16 (API 36) |
| Orientation | Portrait |
| Fullscreen | Yes (immersive sticky) |
| Keep Screen On | Yes |

---

## Troubleshooting

**"Package name already taken"** — Change `appId` in `capacitor.config.json` and `applicationId` in `build.gradle`

**WebView blank on device** — Make sure `NATIVE_API_BASE` is set to your production URL in `script.js`

**Build fails with R8** — Check `proguard-rules.pro`, ensure Capacitor classes are kept

**Status bar still showing** — This is handled in `MainActivity.java` via `WindowInsetsControllerCompat`
