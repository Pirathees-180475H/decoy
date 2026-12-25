# Decoy: API mocks for the browser

Fakes API replies, headers, errors and slow networks on the sites you choose. No account, no server.

Works in Chrome, Edge, Brave and Chromium on Windows, Linux and macOS.

![The workspace, editing a faked JSON reply](docs/response.png)

## Install

1. Download this repository (**Code**, then **Download ZIP**) and unzip it, or clone it with `git`.
2. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`).
3. Turn on **Developer mode**, at the top right.
4. Click **Load unpacked** and choose the `extension` folder.
5. Pin the Decoy icon to the toolbar.

![The extensions page with Developer mode on and Decoy loaded](docs/install.png)

Keep the folder where it is, because the browser runs the extension from it. After changing the code, press the reload arrow on the extension's card and refresh your site.

**On Linux:** if your browser came from Snap or Flatpak, it may not be able to open every folder. Put Decoy in a normal, non-hidden folder in your home, such as `~/decoy`.

## How to use it

### 1. Turn it on for your site

Open your website, click the Decoy icon, then **Turn on for this site**. Say yes when the browser asks, and the page reloads.

<img src="docs/popup-turn-on.png" width="320" alt="The Decoy popup with the Turn on for this site button">

### 2. Pick a request to mock

Click **Open workspace**, then **Live requests**. Use your site, and its API calls appear here. Click **Mock this** next to one to copy it into a new mock. A yellow label means a mock is already handling that call.

![The list of live requests](docs/live.png)

You can also start from nothing with **New mock**.

### 3. Change the reply

The yellow line always says in words what the mock does. On the **Response** tab, choose one:

- **Mock the reply:** send your own status and body. The real server is never called.
- **Edit the real reply:** let the server answer, then change some fields, the status or the headers.
- **Redirect:** send the request to another address.
- **Block:** stop the request.

**Insert fake data** adds a random name, email, ID or date that changes on every call. Changes save by themselves.

### 4. Change headers

Set, add or remove headers on the request or the response. The dashed buttons fill in common ones.

![The Headers tab](docs/headers.png)

If your site calls an API on another address and you want to change its headers or redirect it, allow that address under **Sites** too.

### 5. Choose which requests it applies to

Match on the site, query, a header, the body or a GraphQL operation.

![The Matching tab](docs/matching.png)

### 6. Try slow and broken networks

Add a delay, pretend to be offline, or fail first and then succeed to test retries.

![The Behaviour tab](docs/behaviour.png)

### 7. Switch things on and off

The popup turns single mocks, or everything, on and off, and switches between scenarios (separate sets of mocks).

<img src="docs/popup.png" width="320" alt="The Decoy popup listing the mocks that are on">

### 8. Import and share

Paste a cURL command, or open a HAR, OpenAPI (JSON), Postman or Decoy file. **Export scenario** saves your mocks to share, with tokens and cookies in headers left out unless you tick the box.

![The Import page](docs/import.png)

### 9. See where it can run

**Sites** lists every address Decoy may work on. Remove one to stop it there.

![The Sites page](docs/sites.png)

## Good to know

- Faked bodies, delays and failures cover `fetch`, `XMLHttpRequest`, `EventSource` and `sendBeacon` calls made by the page. Page loads, images, web workers, service workers, WebSocket messages and synchronous XHR get real replies.
- Plain header, redirect and block mocks cover all request types.
- A fully mocked request never reaches the network, so it is not in the DevTools Network tab. See **Live requests**.
- "Reply in order" and "Stop after this many uses" start again when the page reloads.
- Mocks are saved in this browser profile. Live requests are held in memory only.
- A page can detect that its requests are being mocked, and can read the mocks active on it.

## Tests

`python3 test/run_tests.py` (`python` on Windows) runs everything in a hidden Chrome with a temporary profile. It needs only Python and Chrome or Chromium. If the browser isn't found, set `CHROME` to its full path. GitHub runs the same tests on Linux and Windows after every push.

`python3 test/run_tests.py docs` takes the screenshots above again.
