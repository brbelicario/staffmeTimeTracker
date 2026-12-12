# SMTracker by B. Belicario

v0.5.29 Manifest V3 Chrome/Edge extension for the SM work-hour tracker and CB compliance task timer.

The v0.5.28 runtime makes the extension's identity selection authoritative for dashboard imports. It sends rows only with an explicit verified Beta Tracker identity, while the dashboard no longer performs a second identity-review gate. Older rows that cannot be verified are preserved in the Time Tracker recovery history before they are excluded from cloud sync. It also gives an exact normalized Beta Tracker worker name priority when more than one saved identity profile can fuzzy-match the linked name, treats an empty/loading Hourly AHT table as a waiting state instead of reusing an old identity-blocked status, reconciles CB timing when the queue or browser disappears unexpectedly, and excludes assignments that the CB queue explicitly reports as dropped.

## What it does

### Beta Tracker

- Reads the visible StaffMe Beta Tracker “Hourly AHT (Last 5 Days)” table after you approve the on-page data-access notice.
- Supports the framed preview page, including random Google-hosted frame subdomains, and standard HTML table/row layouts.
- Stores normalized hourly rows in separate local buckets for each detected Beta Tracker identity.
- Makes only the identity-matching bucket available when the SMTracker dashboard requests a refresh and marks that selection as explicitly verified.
- Shows the detected StaffMe Beta Tracker identity and blocks rows when a table has no Agent name or contains multiple identities.
- The dashboard asks new accounts to set contract dates and can link the visible Beta Tracker identity, so rows from multiple Beta Tracker accounts in one browser cannot be mixed into the wrong Time Tracker account. The extension is the identity gate; the dashboard does not ask for a second identity review.
- Changing or removing the linked Beta Tracker identity clears only the extension's saved Beta Tracker cache; existing Time Tracker hourly rows and other account data remain unchanged. Explicitly linked identities are retained so preserved historical rows can continue syncing safely.
- Notifies the Time Tracker dashboard as soon as usable Beta Tracker data is detected, so first-time identity linking does not require a manual dashboard refresh.
- Shows local connection, setup, and identity status.

### Local testing tools

- The popup includes **Open local review demo**, a bundled offline preview for reviewers and users who do not have access to the third-party StaffMe or CB systems.
- The review demo is clearly labeled DEMO ONLY, uses sample values in memory, does not contact external sites, and does not write rows to extension storage.

- On the Beta Tracker page or the Time Tracker dashboard, open DevTools Console and run `SMTrackerAdmin.open()` to open the local admin menu.
- The menu shows the scan source, frame, parsed rows, stored rows, detected worker identity, stored identities, and consent state.
- It can force a scan, clear the saved Beta Tracker hourly data, and create/remove separate synthetic test rows.
- Clearing Beta Tracker hourly data also clears the dashboard account copy after the dashboard creates a recovery point; it does not alter the original Beta Tracker table.
- Synthetic test rows are included in the dashboard only when the menu's test-row option is enabled. They never change the original Beta Tracker data or CB records.

### CB

- Reads only the visible task ID from the CB compliance queue.
- Shows the compact v1.13-style tracker strip fixed at the top of the webpage viewport, with reserved space so page controls remain visible.
- Starts tracking automatically when the first valid task ID appears; the Start button remains available after a manual stop.
- Calculates Task AHT, current-hour average AHT, and completed cases for the current hour.
- Keeps completed-case hourly AHT history in a dedicated persistent storage bucket. The compact strip shows the current hour's completed cases; dropped assignments are excluded. Closing the queue, tab, browser, or PC resets the session/task clocks without clearing completed averages; the Reset records button remains the explicit clear action.
- Pauses when the queue closes or its heartbeat stops, including when the browser or PC shuts down before the close event arrives.
- Rechecks the current task when the queue tab becomes visible again and resumes when the same task ID returns, without counting the unavailable time.
- Starts a new task without recording the paused task when a different task ID returns.
- Detects “Task assignment has been dropped,” discards that task's live AHT without increasing completed-task or hourly AHT totals, keeps the overall session running, and waits for the next valid task.
- Keeps multiple CB queue tabs from pausing each other.

The extension does not read passwords, cookies, authentication tokens, general browsing history, private messages, images, or unrelated page content. The offline review demo uses sample values in memory only; it does not create demo rows or send data.

## Privacy

The direct privacy policy is:

https://staffmetimetracker.pages.dev/privacy-policy.html

The Beta Tracker data-access notice asks for affirmative permission before reading Beta Tracker hourly data. CB tracking reads only the visible task ID and queue status needed for timing.

## Test installation

1. Download the ZIP and extract it.
2. Open chrome://extensions or edge://extensions.
3. Turn on Developer mode.
4. Choose Load unpacked.
5. Select the extracted folder that contains `manifest.json`.
6. If already installed, click its Reload button.
7. From the extension popup, choose **Open local review demo** to verify the offline preview.
8. Open the Beta Tracker page and approve the on-page data-access notice.
9. Open the CB queue and use the compact tracker strip.

The dashboard remains empty until real Beta Tracker rows are received. The CB timer remains separate from the Beta Tracker hourly records.
