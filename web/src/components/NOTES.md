# Components

## The first visit

A new visitor can use the console at once. One line sits over the map, "Select a point to see its source and time.", with **Tour** and **Skip**. Either answer is remembered in `localStorage` (`breachscope.guide.v1`). **Guide** in the top bar opens the tour again.

- **Links skip it.** A visitor who opens `/?event=<uid>` came for that record.
- **One message at a time.** The hint, a missing-record notice and the connection warning share one place (`.notices`), and the arrival note stays quiet while a record or the tour is open.
- **Storage can fail.** Private windows can block `localStorage`. The worst case is seeing the hint again.

Each control the tour talks about carries a `data-tour` attribute. The same name sits on a different element at each screen size, and steps whose control is not on screen are left out, so one list of steps works everywhere. The outline is measured again when the window, the control or a panel changes.

## State the visitor can trust

`FeedStatus` keeps three things apart, because they fail separately:

- **Last contact:** when the browser last got an answer, including a `304`.
- **Last feed update:** which feed answered our server most recently, and when. It can be older than the last contact, because each feed has its own interval.
- **Feeds:** how many are healthy, with the error for each one that is not. A feed without a key is off, not failing.

When a request fails, the records stay with their time and a Retry button. A failed load never looks like an empty result, and a feed that is still loading is not called empty.

## Records

`lib/describe.ts` decides what a record is about: its title, its kind and one line of detail. The feed, the panel, the map label, search and the arrival note all use it, so a record has one name everywhere.

`EventPanel` shows the identity first, then source, times, location and confidence. IDs and JSON are under "Record data". Indicators are shown as the feed wrote them and are never links; the only links go to the provider's own page.

## Focus and Escape

`App.tsx` owns both. Escape closes the top layer only: a dialog, then the tour, the record, the feed, the hint. Closing a record returns focus to the row that opened it, and `useReturnFocus` does the same for dialogs. Shortcuts work only on the console with no dialog open and no field focused.

## Tests

Component tests sit beside the components. Playwright starts every spec with the hint dismissed; `e2e/onboarding.spec.ts` clears that and walks the tour at five sizes.
