# Use the globe

The globe shows weather stations where they stand, with their current measurements. Open the site and choose **Globe**.

The stations are points on the globe. The box in the top left corner says how many there are and when the data was read.

## Move around

| To             | Mouse                                        | Touch screen                   | Keyboard    |
| -------------- | -------------------------------------------- | ------------------------------ | ----------- |
| Turn the globe | Drag                                         | Drag                           | Arrow keys  |
| Zoom in or out | Wheel, **+** and **−** buttons, double click | Pinch, **+** and **−** buttons | `+` and `-` |

For the keys to work, the globe must have the focus: press Tab until it is outlined, or click it. North always stays at the top.

Country, city and continent names appear and disappear as you zoom. Near the edge of the globe a name is shown only if it lies on the globe as a whole.

If your system asks for reduced motion, the zoom by wheel jumps instead of gliding.

## Read the colours

The colour of a point is the temperature at that station, in °C:

- blue is cold, pink is around 0 to 5, yellow is warm;
- the scale runs from −60 to 40; anything beyond has the colour of the nearer end;
- a grey point has no temperature.

The scale is shown under the box in the top left corner. The colour does not show the status of the station: for that, open its card.

## Read the card of a station

1. Move the mouse over a point, or tap it. Its card opens and the point gets a ring.
2. To scroll a long card or follow a licence link, move the mouse onto the card.
3. To close it, move the mouse away, press Escape, or tap elsewhere. Turning or zooming the globe closes it too.

The card cannot be opened with the keyboard.

The card shows:

- the name and identifier of the station (click the identifier to select all of it);
- its status (see below);
- the measurements it has, out of temperature, dew point, humidity, wind, wind direction, pressure at station, pressure at sea level, visibility and precipitation in the last hour. A missing one is left out, never shown as 0;
- **Measured …**: how old the measurements were when you opened the card, and their date and time in your time zone;
- **No data yet** instead of measurements if there are none;
- **Source**: who made the measurements, and at the bottom the credit and licence that go with them.

Stations that have exactly the same coordinates share one card.

## The six statuses

| On the card                                | What it means                                                                                  |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Working                                    | Data comes as usual.                                                                           |
| One of the measurements has stopped coming | The station works, but one of its measurements no longer arrives. The card does not say which. |
| Values of a sensor cannot be trusted       | A sensor looks faulty. The values are still shown, so read them with care.                     |
| Has stopped sending data                   | The station is silent. The values on the card are old: check **Measured**.                     |
| The whole source has stopped               | The weather service that provides this station has stopped, not just the station.              |
| Not known yet                              | There is no data yet, or it is not clear yet why it stopped.                                   |

An airport that closes for the night can appear as stopped.

## How current the data is

**Data read:** in the top left box is when the site last got all the data from its source. The site reads it again every 2 minutes, but an open page does not update itself: reload it to see newer data.

## Change the language

Press **English** or **Русский** at the top right. The choice is remembered in this browser for a year. Without a choice, the site follows the language of your browser: Russian if that is preferred, otherwise English.

## What the messages mean

| Message                                                                                                         | What it means and what to do                                                                                                                      |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading the globe, Loading the stations                                                                         | Wait.                                                                                                                                             |
| The server has not read the stations yet. This page will ask again by itself.                                   | The site has just started. Wait. If it stays, whoever runs the site should look for `network: pass failed` in its output.                         |
| The stations could not be loaded. Check the connection and try again.                                           | Press **Try again**.                                                                                                                              |
| The detailed map cannot be loaded at the moment. Without it the globe shows only the outlines of the countries. | The stations still work. The page tries again about once a minute. If the map does not come back although your connection works, reload the page. |
| The globe could not be loaded. Check the connection and reload the page.                                        | Reload the page.                                                                                                                                  |
| This browser cannot draw the globe: it needs WebGL 2, which is missing or switched off. …                       | Update the browser, switch on hardware acceleration in its settings and reload the page.                                                          |
| This page could not be shown                                                                                    | Press **Try again**.                                                                                                                              |
| There is no page at this address                                                                                | Check the address, or follow **Go to the start page**.                                                                                            |
