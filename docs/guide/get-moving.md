# Get moving reminders

A "Get moving" reminder tells you when it is time to set off for a train or bus. It counts back from the expected
departure at your boarding stop: the time you need to walk there, a reserve for a slower walk, and the minutes you want
to be at the stop before the departure. When the ride is delayed, or you move, the reminder moves with it.

In the browser, reminders work only while Hopwatch is open (see [While Hopwatch is open](#while-hopwatch-is-open)).
The [Android and iOS app](./android-ios-app) also reminds you while it is closed.

## Where the bell is

- **Route cards** on the start screen: the first of a card's next connections has a bell button after it. A connection
  further down the list has one only while it has a reminder. The reminder is for the connection's first train or bus,
  from the stop where you board it.
- **Journeys**: every ride of a section has a bell after **Plan and realisation**, as long as the ride has not departed.
  Unclassified connections have no bell.

The bell is named after the ride, for example "Get moving reminder for Train LPV 2418 from Ljubljana at 08:30". A ride
on another day carries its date ("Tue 1 Dec 08:30"). With a reminder the bell rings, and the text beside it says:

| Text | Meaning |
| --- | --- |
| Reminder on | The reminder is on; the time to the stop is being worked out. |
| Set off at 08:19 | The reminder comes at 08:19. |
| Set off at 08:27, too far to walk to the stop | The walk is longer than 60 minutes; only the minutes before count. |
| Time to get moving | The reminder has come. It stays until the departure. |

## The reminder dialog

Press the bell to open **Get moving reminder**. It names the ride ("Train LPV 2418 from Ljubljana at 08:30"; with a
delay the expected time and the delay, "at 08:34 (+4 min)") and, for a reminder that is on, when you should set off and
why.

| Control | What it does |
| --- | --- |
| **Remind me** | Turns the reminder on or off. While it is off, the other settings are disabled. |
| **Minutes before** | Minutes you want to be at the stop before the departure, a whole number from 0 to 60. |
| **Reserve time (% of the time to the stop)** | Added to the time to the stop, for a slower walk, from 0 to 100 %. |
| **Use my location** | Works out the time to the stop from where you are (see [Your location](#your-location)). |
| **Loud alarm** | Plays the alarm sound until you stop it. |
| **Alarm sound** | **Chime**, **Bell** or **Beeps**. |
| **Play sound** | Plays the chosen sound once. |

**Save** stores the reminder and closes the dialog; screen readers then hear "Reminder on for Train LPV 2418 from
Ljubljana.". Saving with **Remind me** unchecked turns the reminder off. **Cancel** or Escape closes the dialog
without a change. A field with an invalid value shows its error, and **Save** moves to it.

A new reminder starts with the settings of **Settings**, under **Get moving reminders**. Changing a reminder does not
change those defaults, and changing the defaults does not change your reminders.

## When the reminder comes

The reminder comes at the set-off time:

> set-off = expected departure − time to the stop − reserve − minutes before

The reserve is the percentage of the time to the stop, rounded up to whole minutes. For example, with the train
departing at 08:30 on time, a 6-minute walk, a 20 % reserve (1.2, so 2 minutes) and 3 minutes before, the reminder
comes at 08:19. The dialog then says "Set off at 08:19: 6 min to the stop, 2 min reserve, 3 min before." When the train
is 4 minutes late, the reminder moves to 08:23.

Without the time to the stop, for example with **Use my location** off, the reminder counts only the minutes before:
"Set off at 08:27: 3 min before the departure."

Hopwatch checks the ride's status regularly, more often in the last hours before the departure. When the set-off time
moves by a minute or more, screen readers hear "Set off now at 08:23 for Train LPV 2418 from Ljubljana.".

When the ride is cancelled, you get the notice "Ride cancelled" and the reminder is removed.

## Your location

**Use my location** is off unless you turn it on, for each reminder separately. With it on, Hopwatch reads your
position only from two hours before the departure minus the minutes before, until the reminder comes; before that the
dialog says when it starts ("Your location is used from 06:27 to work out the time to the stop."). Your browser asks
for location access when it starts, not before.

To work out the time to the stop, Hopwatch sends your position, rounded to about 100 m, to the Hopwatch server with each
request for the walking time to the boarding stop. To follow the ride's delay, it sends the ride and the boarding stop
with each status request, so the server learns which ride you intend to take. Hopwatch keeps no record of either with
any account or reminder. A new walking time is requested when you have moved at least 100 m.

When the walk is longer than 60 minutes, the reminder says "too far to walk to the stop" and counts only the minutes
before. Without location access, the reminder still comes, at the departure minus the minutes before.

To stop the use of your location, uncheck **Use my location** in the reminder's dialog and save, or press **Stop using
my location** under "Hopwatch is using your location for 2 reminders." in the dialog or in **Settings**: that turns
location off for every reminder.

## Notifications and the banner

When you save the first reminder, your browser asks whether Hopwatch may show notifications. With your permission the
reminder is a notification "Time to get moving", for example "Train LPV 2418 leaves Ljubljana at 08:34 (+4 min),
platform 2. 6 min to the stop.". Clicking it opens the start screen (route card) or the journey.

Without the permission, the reminder appears as a banner **Get moving** at the top of the page, which screen readers
announce. Browsers that do not show notifications from a page, such as Chrome on Android, show the banner.
**Dismiss** removes it.

## Sound and the loud alarm

Browsers play sound only after you have pressed something on the page. When the sound is still blocked, the dialog and
the banner say so; tap or press a key anywhere on the page to allow it. **Save** and **Play sound** allow it too.

Without the loud alarm, a banner plays its sound once and a notification plays no sound of its own. With the loud alarm,
the sound repeats every 3 seconds for at most a minute, until you press **Stop alarm** or **Dismiss** in the banner,
press Escape, or click the notification.

## While Hopwatch is open

In the browser, reminders work only while Hopwatch is open (for the app, see
[Reminders while Hopwatch is closed](./android-ios-app#reminders-while-hopwatch-is-closed)):

- On a computer, a reminder in a background tab may be up to a minute late.
- On a phone, the reminder comes only while Hopwatch is on screen. When you return to it after the set-off time, the
  reminder comes at once.
- When the departure has passed before Hopwatch could remind you, the banner says "You missed the set-off time for
  Train LPV 2418 from Ljubljana at 08:30.".

With Hopwatch open in two tabs, only one of them reminds you.

## When a reminder ends

A reminder ends when the ride has departed, at the latest 60 minutes after the departure, also after it has come; its
bell goes with the connection at the departure. It is also removed when the ride is cancelled, when you remove its
route from My routes, and when you delete its journey or remove the ride from the journey.

## Limits

| Limit | Value |
| --- | --- |
| Reminders | At most 20 |
| Minutes before | 0 to 60 (default 3) |
| Reserve time | 0 to 100 % of the time to the stop (default 20 %) |
| Walk to the stop | Up to 60 minutes |
| Location | Read only from two hours before the departure minus the minutes before, until the reminder comes |
| Loud alarm | Repeats every 3 seconds for at most a minute |
