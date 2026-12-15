# WhereWasIt

WhereWasIt helps a park team find lost belongings across shifts. Guests can describe an item by voice, text or photo, even when they have no idea where they dropped it. Staff compare possible matches and assign searches. A worker can report a find with a photo or hand a case back for another search.

**Archil keeps the case open across restarts.** Each report, photo, assignment and search result is saved to an Archil disk when configured. The next shift can see where someone already looked. Local AI suggests matches and drafts updates. Staff check a private detail before confirming ownership and review every message.

This independent demo uses Disneyland Paris as a sample venue. You can change the park in one configuration file.

## Run locally

Use Node.js 24+ with npm. From the project directory, run the following commands.

```sh
npm ci
npm start
```

### Entry points

Open the page for your role in Chrome. All four pages share the same case data on the same server.

| Local URL | Experience |
| --- | --- |
| [`/demo`](http://127.0.0.1:4173/demo) | Switch between Guest, Desk and Worker. |
| [`/report`](http://127.0.0.1:4173/report) | Visitors submit a lost item report and receive a claim ticket. |
| [`/desk`](http://127.0.0.1:4173/desk) | Front desk employees review reports, assign searches and manage matches. |
| [`/workers`](http://127.0.0.1:4173/workers) | The search team checks assignments and records results. |

The root URL opens the demo. Only the demo shows the role switcher and storage footer. Separate URLs control which screen opens. Anyone who can reach the server can still open staff pages and APIs without signing in. Use fictional information only.

### Visitor reports

The case link contains a random token and exposes only the reference and status. Press Enter for a new line in descriptions, location and comments. Choose Continue to advance. Use Speak and Stop to record up to 30 seconds in English. The local Node server transcribes audio with Whisper tiny.en, downloading weights on first use. If the browser blocks microphone access, upload a short recording. Review the transcript before submitting. Photo uploads can fill a blank description with an editable CLIP suggestion. The app stores confirmed text and optional images.

## Change the map

Edit [public/park.js](public/park.js) to change the park name, time zone, official map, center and zoom, then replace landmarks with named latitude/longitude points. Restart the server and refresh the browser. Guest, desk and worker views share this file. Existing reports keep their original place names. Tap a path or drag the pin to mark any location. The map opens with IGN France aerial imagery and offers a Paths layer. The map uses Leaflet and [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) with a link to the venue’s own map. Pins are approximate locations. Internet access is needed for tiles. This independent demo has no affiliation with Disney.

## Archil storage

Without configuration, the server uses .local/state.json. To use Archil, create an AWS Ireland disk and regional API key, then create a private .env file:

```text
ARCHIL_REGION=aws-eu-west-1
ARCHIL_DISK_ID=dsk-replace-me

```

For encrypted key storage on Windows, use [WSL](https://learn.microsoft.com/windows/wsl/install) with [pass](https://www.passwordstore.org/). In Ubuntu install pass and GnuPG. For an empty store, generate a GPG key with gpg --full-generate-key and initialize pass with your GPG fingerprint. Run **pass insert wherewasit/archil** in Ubuntu and enter the AWS Ireland Archil API key at the hidden prompt. In the Windows project directory run **npm run start:pass**. This mode reads the first line from the default WSL distribution and stops if access fails. If the GPG agent needs unlocking, run **pass show wherewasit/archil > /dev/null** inside Ubuntu first. Alternatively npm start accepts ARCHIL_API_KEY from the server environment.

Set `ARCHIL_PASS_ENTRY` in your private `.env` if you use a different password-store entry. To keep a separate local sandbox, start the Archil instance on another loopback port by setting `PORT` in its shell.

The Node server uses authenticated HTTPS GET and PUT on the [Archil S3 endpoint](https://docs.archil.com/protocols/s3-api). One process serializes updates to `wherewasit/state.json`, including reports, resized photos, assignments, checked locations and match decisions. A save is acknowledged after the disk accepts it. Run one server per demo disk. Local and remote cases are separate.

Check that the footer says **Archil disk**, then open the Desk to confirm the server can read cases. Submit a fictional report, assign a search area and choose **Not found** in Worker. Stop the process with Ctrl+C and restart with the same command. Open the Desk case and confirm the search result and checked area survived. The disk file can also be inspected in the Archil console.

### Browse cases in Archil

Open **Disks → your disk → Files → wherewasit**. Refresh the directory after submitting a report. Use the reference on the guest ticket to find the corresponding files.

| Path | Contents |
| --- | --- |
| `reports/W-001.json` | Report summary, status and paths to related files |
| `photos/W-001.jpg` | Visitor photo, if supplied |
| `found-items/<id>.json` and `.jpg` | Item details and picture, including verified items |
| `search-history/W-001.json` | Current assignment, checked areas and recorded search events |

These are generated copies. The server reads cases from `state.json` and updates the copies in the background after a save. It retries failed writes and checks the copies again at startup. Earlier cases only include the history available in the original records. Local mode writes copies under `.local/wherewasit/`.

Keep the disk private. Summaries omit the dedicated email and ticket token fields, but free text and photos may still identify people. The original state file contains private data. If manually removing a case, also remove its generated copies. The sync never deletes files.

For a separate recording or test, set `ARCHIL_FOLDER` to a new folder name using letters, numbers, underscores or hyphens. The default is `wherewasit`. Each folder has its own state and generated files. Use a single writer per folder.

## Try both journeys

The desk can assign Sam or Alex even when the visitor provides no location or comment. Leave **Search area** blank for a **General search**. A general search records the worker’s result without marking a specific place as checked. When there are no possible matches, the desk can immediately edit a search update and choose **Open Gmail**. Preparing the message leaves the report open and any assignment in place.

The desk’s **Found items** tab lists finds until staff verify an owner. Rejecting a suggestion keeps the item available. Each possible match has an editable email asking the guest to confirm the item. After verification, the pickup draft uses the verified item’s photo and fresh pickup instructions. **Save Gmail draft** uploads the edited message, recipient and selected find photo to the Google account you authorize. It creates an unsent draft. Check that account’s Drafts folder before retrying an uncertain save. Editing and saving again creates a new draft. **Download email with photo** creates an offline .eml file. **Download photo** saves just the JPEG.

Gmail is optional. For a private test, enable the Gmail API, use an External app in Testing with your own test account, and register the exact loopback origin (for example `http://127.0.0.1:4173`) on a web OAuth client. Put only its public client ID in `.local/gmail-client-id`, then reload Desk. Never put a client secret in the app. Google Identity Services loads on a configured desk. The `gmail.compose` permission also allows sending. The app keeps access tokens in memory and calls only the draft creation endpoint.

Keep the server on loopback. Anyone with local access can read desk reports, contact details and photos. Use fictional data. Messages without photos open Gmail compose with recipient and text in the URL, which may remain in browser history. Keep contacts, URLs, credentials, downloaded messages and console screens out of recordings and source control.

- In Desk, log a find with `samples/blue-bottle.jpg`. In Guest, attach `samples/blue-bottle-alternate.jpg` and choose Café Hyperion on the map. These are lookalikes. Compare and reject the suggestion.
- Report a dark blue backpack with yellow cords without a picture. Choose **Last seen** and drop a pin on a path near Le Carrousel de Lancelot, or choose **Unsure** to continue without a location. Assign Sam a search area. In Worker, choose **Not found**. The desk receives the case and an editable search update. Reassign the case, choose **Found item** in Worker and upload `samples/green-backpack.png`. Review the **Worker-reported find** at the desk. After verifying a private detail, edit the pickup email and save a Gmail draft or download the email with its photo. Mark returned after handover.

The search update uses [Flan-T5 Small](https://huggingface.co/Xenova/flan-t5-small) locally for the opening sentence, with standard wording if the model is unavailable. The app adds the item description and the follow-up message. The desk reviews drafts before opening its email app.

The carousel illustration was generated for this demo with OpenAI image generation. See [photo credits and licenses](samples/README.md) for the sample images.

The first image comparison downloads about 152 MB of pinned CLIP weights. Transformers.js runs quantized image and text encoders on the local CPU. The server excludes automatic suggestions when the recognized item types conflict, using the photo to infer a type when the description names none. It ranks the remaining candidates using visual similarity, description overlap and location/time clues. Workers can still flag a specific find for desk review. Scores are heuristic. Text matching remains available when vision fails. See [sample licenses](samples/README.md) and [CLIP model](https://huggingface.co/Xenova/clip-vit-base-patch16).
