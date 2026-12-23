# Journeys

On **Departures**, choose **From** and **To** in the form and hop! lists the journeys between them in place of the
departures of **From**, a page at a time. Clearing **To** shows the departures again. **Earlier** and **Later** load
the journeys before and after the page.

Each journey is a card: the departure and arrival time with the stop of the first and the last ride, then the time
per mode (train, bus, tram, walk), the transfers and the arrival delay. The Lively experience also shows the lines in
the order you ride them. Pressing a card shows the journey on the map and lists its legs; the arrow beside it opens the
journey details.

## Taking a train

**I'm taking this connection** on a selected journey and in its details, or **I'm taking this ride** in the details of
a ride, puts it in **My rides**, first on the Overview. For a single ride, choose the stop you leave it at under **Get
off at**.

My rides shows each ride with its date and times however far away it is, and from a day before the departure with its
delay, platform and cancellation. After the first ride of a connection arrives, it names the next one. **I have a
ticket** is your own note that you have bought it. The ride disappears 30 minutes after it arrives, a delay included,
or when you press **Not taking it**. hop! keeps at most 20 rides, on your device.

For a trip of several days with stays, costs and a report, use **Save as my journey** instead.

## Filtering the journeys

The field **Filter journeys** above the list narrows the journeys of the loaded page. Type the filter and press
**Enter** or the search button beside the field; the text under the field says how hop! understood it, or what is
wrong with it, and screen readers announce it. The help button beside the field lists every rule.

Words without a name search the stops, lines and operators of a journey: `koper arriva` finds journeys through Koper
with an Arriva ride. A name and a colon search one property of the journey:

| Name | Searches | Example |
| --- | --- | --- |
| `walk`, `train` (`rail`), `bus`, `tram`, `other` | the time spent walking or in that mode, in minutes | `walk:<30min`, `train:>1h`, `bus:0` |
| `transfers` | the number of transfers | `transfers:<=1` |
| `departure`, `arrival` | the departure or arrival time | `departure:>=8:00`, `arrival:<+30min` |
| `delay` | the arrival delay | `delay:<5min` |
| `stops`, `line`, `operator` | stop names, line names and operator names | `line:IC`, `operator:arriva` |

The names are those of the interface language (in Slovenian `hoja`, `prestopi`, `prihod` …); the English names above
work in every language. Part of a name is enough: `trans:0` is the same as `transfers:0`.

- `>`, `>=`, `<`, `<=` compare, two dots give a range (`transfers:1..2`), a semicolon separates alternatives
  (`line:IC;EC`) and `!` before a term finds the journeys that do not match it (`!bus:>0`).
- A duration without a unit is minutes: `walk:<30` is the same as `walk:<30min`. After a name, spaces may separate a
  number from its unit: `walk:<30 min`, `train:>1 h 30 min`.
- Departure and arrival are the expected times where the operator publishes real-time data, otherwise the timetable
  times. A time of day is read in the time zone of the start of the journeys.
- A time with `+` or `-` counts from the moment you press Enter: `arrival:<+30min` finds the journeys that arrive
  within the next 30 minutes. The moment stays while the list refreshes; press Enter again to count from now.
- `delay` holds only for journeys with real-time data: `delay:<5min` leaves out journeys without it.

A filter with a transfer limit (`transfers:<=1`, `transfers:0`, `transfers:1..2`) also asks for journeys within that
limit, so that every page holds only such journeys, and starts again at the first page. Other conditions apply to the
journeys of the page: when none of them matches, the list says so and **Earlier** and **Later** stay to load other
journeys. While a filter is applied, the line below the list says how many of the page's journeys are shown
("3 of 6 journeys shown"); screen readers announce it.

The filter is not kept: it is empty when hop! opens again.

## Order

**Order** beside the filter sorts the journeys of the page:

| Order | Sorts by |
| --- | --- |
| Recommended | expected arrival (scheduled if unavailable) plus 10 minutes for every transfer; the earlier departure first when two are equal. With **Arrive by**: the latest departure, 10 minutes earlier for every transfer; journeys expected to arrive too late are last |
| Departure | departure time |
| Arrival | arrival time |
| Transfers | number of transfers, the earlier departure first when two are equal |

Recommended is the default. hop! keeps the order you choose on your device.
