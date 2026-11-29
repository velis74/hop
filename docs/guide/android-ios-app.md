# Android and iOS app

The Android and iOS app is the web version of Hopwatch in a native shell. Every screen works as in the browser. The app
adds:

- [Get moving reminders](./get-moving) as notifications that come also while Hopwatch is closed or in the background;
- a loud alarm at alarm volume (Android) or as a time-sensitive notification (iOS);
- on Android, **Set the alarm in the clock app instead**;
- **Share CSV** in the journey report, through the system share sheet.

The app has no login in this version: the account menu (login, sign-up, logout) is shown only in the browser.

## Permissions

| Permission | Platform | Asked when | When denied |
| --- | --- | --- | --- |
| Notifications | Android 13 and later, iOS | The first time you save a reminder with **Remind me** on | Reminders appear only in the app, while it is open, as banners |
| Alarms & reminders (exact alarms) | Android 12 and later | Only when you press **Allow exact alarms**; denied by default on Android 14 and later | Reminders come as inexact notifications, up to about an hour late |
| Location while using the app (approximate or precise) | Android, iOS | The first time a feature reads your position: nearby stops, route cards, the active journey or a reminder with **Use my location** | Nearby stops and the walk to the stop are not available |
| Set an alarm | Android | Never: granted at installation | — |
| Time-sensitive notifications | iOS | A setting per app in the system settings | Loud alarms come as ordinary notifications |

Hopwatch never asks for location in the background. With approximate location only, the walk to the stop is worked out
from the approximate position. When location services are off on Android, the system may show the Google Play services
dialog that asks you to turn location on.

## Reminders while Hopwatch is closed

When you save a reminder, the app schedules a notification at the set-off time. It comes while Hopwatch is closed or in
the background, also after the phone restarts. Tapping it opens Hopwatch on the ride: the start screen for a route
card, the journey for a journey ride.

While Hopwatch is closed or in the background, the reminder comes as a notification at the last set-off time the app
worked out. Delays, cancellations and your position after that are not followed until you open the app. When you open
it, the reminder is recomputed and the notification moved to the new set-off time. A notification that came while the
app was closed counts as the reminder: the bell says "Time to get moving", and no second reminder and no "You missed
the set-off time" banner follow. On Android this holds while the notification is still on the notifications screen;
after a notification you swiped away, opening Hopwatch works as in the browser: before the departure the reminder
comes again, after it the "You missed the set-off time" banner shows.

On Android, force-stopping Hopwatch (**Force stop** in the app's system settings) removes its scheduled notifications
until you open it again; a set-off time that passed meanwhile is then handled as in the browser.

While Hopwatch is open, the reminder comes as one system notification, and the loud alarm also shows the banner with
**Stop alarm** as in the browser. The reminder dialog says "Reminders come as notifications also while Hopwatch is
closed or in the background." in place of the browser's notice. When the notification could not be scheduled on the
phone, the dialog says so, and the reminder comes only while Hopwatch is open.

## Exact alarms on Android

Android 12 and later deliver a notification at the exact minute only when the app may set exact alarms (**Alarms &
reminders**). On Android 14 and later this is off for new installations. Without it, a reminder can come late, up to
about an hour, later with battery saver on; the reminder dialog then says "Hopwatch may not set exact alarms on this
phone".

To allow exact alarms, press **Allow exact alarms** below that notice and turn on **Allow setting alarms and
reminders** for Hopwatch. When you return to the app, the scheduled reminders are moved to exact notifications. The
same setting is in the system settings under **Apps** › **Hopwatch** › **Alarms & reminders**.

## The loud alarm

| Platform | Without the loud alarm | With the loud alarm |
| --- | --- | --- |
| Android | Channel "Get moving reminders": the default notification sound | Channel "Get moving loud alarms": the system alarm sound, once, at alarm volume, also when the ringer is silent |
| iOS | Hopwatch's notification sound | Hopwatch's notification sound, as a time-sensitive notification |

On Android, Do Not Disturb holds the loud alarm back unless you let the channel "Get moving loud alarms" override Do
Not Disturb in the app's notification settings. On iOS, a time-sensitive notification comes through a Focus when
time-sensitive notifications are allowed for Hopwatch; its sound follows the ringer and the silent switch.

The **Alarm sound** you choose (**Chime**, **Bell** or **Beeps**) plays only in the app, while it is open, as in the
browser.

## Set the alarm in the clock app (Android)

For a saved reminder that is on and whose set-off time is less than 24 hours away, the reminder dialog on Android has
**Set the alarm in the clock app instead**. It opens the phone's clock app with an alarm at the set-off time, labelled
"Get moving: Train LPV 2418 from Ljubljana", for you to confirm. The clock alarm has hours and minutes only, so it can
be up to 59 seconds early. The clock app's alarm does not follow delays. The Hopwatch reminder stays on; turn it off in
the dialog if you want only the clock alarm. When no clock app can set the alarm, the dialog says so.

## Share the journey report

In the journey report, **Share CSV** opens the system share sheet with the CSV file, under the same name and with the
same content as the browser's **Export CSV** download. Choose an app to send or save it to. The file stays in
Hopwatch's private storage, readable by the receiving app only, until the next share.
