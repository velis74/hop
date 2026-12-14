# My routes

A route is a pair of stops you travel between, for example Lesce-Bled – Salzburg Hbf. A saved route holds for both
directions. hop! keeps your routes on your device and shows the next connections of the nearest ones on the
Overview.

## Saving a route

- In the journey form on **Plan**, choose **From** and **To** (two different stops) and press **Save route**.
- In the journey results, a selected journey has **Save route**; so do the journey details. It saves the journey's
  first and last stop.

The message under the button tells you the result:

| Message | Meaning |
| --- | --- |
| Route saved: Ljubljana – Kranj. | The route is saved and comes first in My routes. |
| This route is already in My routes. | The same two stops are saved already, in either direction. Nothing changes. |
| My routes is full (50 routes). Remove a route first. | You have 50 routes, the most hop! keeps. |

A new route is named after its stops, "Ljubljana – Kranj".

## The My routes page

**My routes** in the main navigation lists your saved routes. A route you have renamed also shows its two stops.

- **Rename** opens the dialog **Rename route**. The name is required and holds at most 60 characters; spaces at its
  start and end are dropped.
- **Remove** asks **Remove route?** and removes the route when you answer **Yes**.

Routes saved by a newer version of hop! are shown but cannot be changed: the page then says "These routes were
saved by a newer version of hop! and cannot be changed here."

## Route cards on the Overview

When you have saved routes, the **Overview** shows the section **My routes**, with a card for each route chosen
below. While a journey is active, the Overview shows the journey in its place.

### Which routes get a card

hop! reads your position when you open the Overview, only while the app is open, and measures the distance
from you to the nearer stop of each route. Choose the distance in **Settings**, under **Route cards on the start
screen**:

| Setting | Cards shown |
| --- | --- |
| Within 10 km | Routes with a stop at most 10 km from you |
| Within 30 km (default) | Routes with a stop at most 30 km from you |
| Within 100 km | Routes with a stop at most 100 km from you |
| Nearest route only | Only the nearest route, however far away it is |

At most 3 cards are shown, nearest first. When no route is close enough, the section says, for example, "None of your
routes has a stop within 30 km of you." and offers **Show all my routes**, which shows a card for every route. The
section goes back to the cards chosen by distance when your position, the distance setting or your routes change.

While hop! reads your position, the section says "Choosing your route cards by your location…". When there is no
position after 10 seconds, for example because the question for location access is still open, the cards are shown as
without a position until it arrives.

Without your position (location access turned off or not available), the section shows a card for every route, in the
order of My routes and in the direction in which each route was saved; the distance setting has no effect.

### Direction

With your position, a card runs from the route's stop nearer to you towards the other one. With the route Lesce-Bled –
Salzburg Hbf, the card reads "Lesce-Bled to Salzburg Hbf" when you are in Kranj and "Salzburg Hbf to Lesce-Bled" when you
are near the Wolfgangsee.

**Swap direction** reverses the card:

- With your position, the swap lasts until you leave or reload the Overview.
- Without your position, and on the cards of **Show all my routes**, the swap changes the saved direction of the route.
  A route still named after its stops is renamed to match ("Kranj – Ljubljana" becomes "Ljubljana – Kranj").

### Connections

A card lists the next 3 connections. Each shows the departure and arrival time, the number of transfers, the departure
delay ("+3 min", or "On time" when real-time data is available), the platform of the first ride, and every train or bus
ride with its line. A ride run by one of your favourite operators carries the tag **Favourite**. Walks are not listed.

A connection that departs on another day than today carries its date, for example "Mon 30 Nov 05:12"; so does an
arrival on a later day than the departure.

Press a connection to open its journey details.

The bell after the first connection sets a "Get moving" reminder for it: see
[Get moving reminders](./get-moving.md).

The cards refresh every 30 seconds while the screen is visible. A card outside the visible part of the screen is not
refreshed until you scroll to it. When a card has not been updated for two minutes, it says "Not updated since" and the
time of the last update, and keeps the connections it showed. A change in the delay of a card's first connection is
announced once to screen readers, also when the delay moves it behind the connections the card lists, until its
departure time (or the start of the walk to its stop) has passed or the timetable no longer finds it.

## Did I miss it?

**Did I miss it?** answers whether a train or bus has already left. The button is on **Departures** and on every route
card.

1. Press **Did I miss it?**.
2. In **Train, line or time**, enter a line or train number (`LPV 2418`, `2418`) or a departure time (`14:30`,
   `14.30`, `9:05`).
3. Press **Search**.

hop! searches the departures from 2 hours before now to 2 hours after now, cancelled ones included:

- on **Departures**, at the stops of the departures list;
- on a route card, at the card's first stop (the stop the card runs from).

A time means the departures scheduled at that minute. When none departs then, the departures within 15 minutes of the
time are offered; when there is only one, it is answered at once. When several departures match, choose one from the
list.

The answer names the ride and the stop and says, for example, "Departs in 5 min", "Departs in 5 min (3 min late)",
"Departs now", "Departed 7 min ago" or "Cancelled". Without real-time data a departed ride says "Departed 7 min ago
according to the timetable". When nothing matches, the answer says so and gives the times searched, for example "No
departure of LPV 2418 from Ljubljana between 12:54 and 16:54".

The answer refreshes every 30 seconds while the screen is visible. Screen readers hear it once when it appears and
again only when the state, delay, platform or cancellation changes. **Details** opens the ride details; **Close**
removes the answer. Only one answer is shown at a time.

## Limits

| Limit | Value |
| --- | --- |
| Saved routes | At most 50 |
| Route name | At most 60 characters |
| Route card distance | 10 km, 30 km (default) or 100 km, or "Nearest route only" |
| Route cards | At most 3 with your position; one for every route without it |
| Connections per card | 3 |
| Refresh | Every 30 seconds while the screen is visible |
| "Not updated since" notice | After two minutes without an update |
| Did I miss it? search window | From 2 hours before now to 2 hours after now |
| Departures offered for an entered time | Within 15 minutes of it |
| Location | Read when you open the Overview, only while the app is open |
| Waiting for the position | 10 seconds; then the cards are shown as without a position |
