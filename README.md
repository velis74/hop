# hop!

Real-time public transport information: trains and buses on an OpenStreetMap map, departures from the stop
you are at, and vehicle positions shared by riders.

hop! is in early development and has no release yet.

## Native app

The Android and iOS app is the web app in a [Capacitor](https://capacitorjs.com/) shell (`android/`, `ios/`). What it
adds to the web version is described in the guide
[Android and iOS app](https://github.com/velis74/hop/blob/main/docs/guide/android-ios-app.md).

Prerequisites: Node 22, JDK 21 and the Android SDK (platform 36) for Android; macOS with Xcode for iOS.

Build the bundle with the API it calls and copy it into the native projects:

```sh
HOP_API_URL=https://api.example.org npm run build
npx cap sync
```

`HOP_API_URL` defaults to `http://127.0.0.1:8101`, the local API of
[Local development](https://github.com/velis74/hop/blob/main/docs/guide/local-development.md). The iOS
simulator reaches it directly. On the Android emulator and on an Android device connected over USB, forward the port
first with `adb reverse tcp:8101 tcp:8101`; the emulator also reaches the host as `10.0.2.2`, with a bundle built with
`HOP_API_URL=http://10.0.2.2:8101`. Android debug builds allow plain HTTP only to `127.0.0.1`, `localhost` and
`10.0.2.2`, release builds allow none; iOS allows plain HTTP to local hosts in every build.

Android debug APK (written to `android/app/build/outputs/apk/debug/app-debug.apk`):

```sh
cd android && ./gradlew assembleDebug
```

iOS: open the project in Xcode and run it on a simulator or a device:

```sh
npx cap open ios
```

The app id (default `si.velis.hop`) and name (default `hop!`) come from `HOP_APP_ID` and
`HOP_APP_NAME`. Set them both at `npx cap sync` and at the native build: Gradle reads them for the Android
`applicationId` and app name; in Xcode set the `PRODUCT_BUNDLE_IDENTIFIER` build setting (for example
`xcodebuild PRODUCT_BUNDLE_IDENTIFIER=org.example.hop`).

```sh
HOP_APP_ID=org.example.hop HOP_APP_NAME=Busy npx cap sync android
cd android && HOP_APP_ID=org.example.hop HOP_APP_NAME=Busy ./gradlew assembleDebug
```

The repository holds no signing data. A release build for iOS needs an App ID with the Time Sensitive Notifications
capability, which the loud alarm uses.

## Licence

MIT, see [LICENSE](https://github.com/velis74/hop/blob/main/LICENSE). Contributions are accepted under the
same licence, see [CONTRIBUTING.md](https://github.com/velis74/hop/blob/main/CONTRIBUTING.md).

The MIT licence does not cover the name "hop!" or the hop! logo; forks must use another name and must not use
the logo. See [TRADEMARKS.md](https://github.com/velis74/hop/blob/main/TRADEMARKS.md).

Timetable and real-time data are under the licences of their owners, see
[Data sources, licences and attribution](https://github.com/velis74/hop/blob/main/motis/README.md#data-sources-licences-and-attribution).
