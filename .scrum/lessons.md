# Lessons

What the scrum master learned about working in this project. Append-only: add entries with `record.sh`, never change them.

## L1: Give coders an offline way to look at the site before the first ticket that needs one
2026-12-30, sprint 01
Seen: in #9 (PR #25) a coder's own preview script started the built site without `VENTUS_METEO_URL`. It read the whole live network once (37 requests), and ten files were loaded from the tile server for fixtures and screenshots. The rule was in the conventions, but the site reads the live service by default, there was no command for an offline preview, and the ticket asked for a zoomed-in screenshot although the planned fixtures end at level 2.
Do: a rule does not stop a wrong default, a ready command does. Make one command that starts the site with the fake backend and saved tiles part of the first ticket of sprint 02, and name it in every ticket that changes what is seen. If a ticket needs tiles of higher levels, such as country names that must fit (R11), list in it which tiles are fetched, once, and saved as fixtures.

## L2: What moves is specified and tried in motion, and the user tries it after the first visible ticket
2026-12-30, sprint 01
Seen: all criteria of #9, #11 and #13 were met, yet the user found five faults within minutes: invisible edge, flickering card, labels lagging behind turns, names larger than countries, no inertia. The criteria named functions ("dragging turns it") and the pull requests showed the globe at rest in chosen views. "Card within 100 ms" even asked for what flickers. The missing map parts (#28) passed the review of #9 for the same reason: few views were tried.
Do: for each visible ticket write criteria for the way there: a quick drag and release, a sweep over many stations, every zoom step, black land at the edge, many random views. Coder and reviewer look at a series of pictures taken during the movement. Feel, such as weight, cannot be judged by agents: put it into an early ticket, and after its merge return to the product owner so that the user tries it before others build on it.

## L3: Absolute criteria name their cases, and a declared limit goes to the product owner before the review
2026-12-30, sprint 01
Seen: #10 took 4 review rounds and $10.30, other 3-point tickets $1.17 to $4.84. "If tiles arrive later" and "no frames while idle" had no list of failures, so each round found a new one: hanging, cut-off, slow, HTTP/1.1. The coder had declared two of them in the pull request (frames at failed attempts, many hanging tiles over HTTP/1.1), but not as UNMET. In #14 the hidden tab went the same way. For the reviewer an unmet criterion is a blocker even in a rare case; the product owner accepted the last one of #10 and that of #14.
Do: when planning, write beside "always", "never" and "at every" which cases count and which are accepted, for example in R10 ("no name is ever seen through the globe") and R11 ("at every zoom"). When running, read the limits in the pull request before starting the reviewer; if one touches a criterion, ask the product owner first.
