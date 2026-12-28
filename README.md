<h1>
  <img src="extension/icons/icon-128.png" alt="XVDL icon" width="40" height="40" align="left">
  XVDL
</h1>

XVDL is a macOS Safari extension and an iPhone/iPad Apple Shortcut for downloading videos from X/Twitter posts. On Mac, it adds an `XVDL` button to videos in Safari (including Safari web apps created with Add to Dock) and saves available MP4 variants to your Downloads folder. On iPhone and iPad, `XVDL.shortcut` lets you pick videos from a post or quoted post via `Share via…` and share them directly through the Open In app picker without saving to Photos.

## Install

### Homebrew

```sh
brew tap cxa/xvdl https://github.com/cxa/xvdl
brew install --cask xvdl
open -a XVDL
```

Then open `Safari > Settings > Extensions`, enable XVDL, and grant website access for `x.com` and `twitter.com`.

### Manual

1. Download `XVDL-261228.0-macos.zip` from GitHub Releases.
2. Unzip it.
3. Move `XVDL.app` to `/Applications`.
4. Open `XVDL.app` once.
5. Open `Safari > Settings > Extensions`.
6. Enable XVDL.
7. Grant website access for `x.com` and `twitter.com`.

For Safari web apps created with Add to Dock, open the web app, choose the app name in the menu bar, then `Settings > Extensions`, enable XVDL, and grant website access.

### iPhone & iPad (Shortcut)

1. Download [`XVDL.shortcut`](https://github.com/cxa/xvdl/releases/latest/download/XVDL.shortcut) on your iPhone or iPad and tap **Add Shortcut**.
2. In the X app, tap the share icon on a post, choose **Share via…**, and select **XVDL**.
3. On first run, tap **Always Allow** when Shortcuts asks to access `api.fxtwitter.com`, `api.vxtwitter.com`, `pbs.twimg.com`, and `video.twimg.com`.
4. If the post (or its quoted post) contains multiple videos, pick one or more from the list. XVDL downloads them into memory and opens the Open In app picker directly without saving to Photos.

Tip: to use the XVDL image icon on your Home Screen, save `extension/icons/icon-256.png` to Photos, open **XVDL** in Shortcuts, tap **… → Share → Add to Home Screen**, and choose that image.

To rebuild and re-sign the shortcut from source on macOS:

```sh
python3 shortcuts/build-shortcut.py
shortcuts sign --mode anyone --input shortcuts/XVDL.unsigned.shortcut --output shortcuts/XVDL.shortcut
```

## Usage

Open a post on X/Twitter that contains a video. When XVDL can find a downloadable MP4 variant, the `XVDL` button appears on the video. Click it to save the video to Downloads.

For posts with multiple videos, each video has its own button and downloads its own highest-quality MP4. Filenames include the attachment number to distinguish the videos.

The button only appears when the page exposes downloadable video data for that post.

When an update is available, XVDL shows an **Update / Later** prompt near a visible video at most once a day. It waits until downloads and their status messages finish. **Update** opens XVDL, where Sparkle verifies and installs the release. You can also open XVDL and choose **XVDL > Check for Updates…**.

Versions before 260907.1 need one manual or Homebrew upgrade to get the built-in updater.

## Privacy and Use

- Only download videos that you own, have permission to save, or are otherwise authorized to download.
- XVDL does not collect, store, sell, or transmit user data.
- XVDL does not upload downloaded media or video metadata to any server.
- On iPhone and iPad, `XVDL.shortcut` fetches public post metadata from `api.fxtwitter.com` (with `api.vxtwitter.com` fallback) and downloads media directly from `video.twimg.com` into memory before opening the Open In app picker.
- Update checks contact GitHub for the public release feed; they do not include your X account, posts, or downloaded media.

## Build From Source

```sh
git clone https://github.com/cxa/xvdl.git
cd xvdl
npm run validate
npm run package:safari
open Safari/XVDL/XVDL.xcodeproj
```

In Xcode, select your signing team, build and run `XVDL`, then enable the extension in Safari settings.

## Release Maintenance

`npm run release:prepare` updates the package, extension manifest, README, release notes, and Homebrew cask version, and increments the numeric build version used by Sparkle. Run `npm run package:safari` to sync the Xcode project before building.

Tag pushes and manual releases use the ARM runner (`macos-15`) first. If GitHub reports that no runner picked up the job, **Retry macOS release on Intel** automatically retries the same tag once on `macos-15-intel`. The original run stays marked as failed. Check the retry workflow for the final result. Manual cancellations and failures after a runner starts do not trigger a retry.

The release workflow signs and notarizes the app, then signs `appcast.xml` and the update archive with the `SPARKLE_PRIVATE_KEY` repository secret. Keep that key backed up; its public key is pinned in `tools/safari/Info.plist`. After the GitHub Release is published, run `npm run homebrew:cask -- --fetch-release-sha` to pin the cask checksum to the released zip.

---

Vibed with 💖 by [realazy](https://x.com/_c_x_a_). No copyright reserved.
