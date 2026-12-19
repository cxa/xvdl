# XVDL v261219.0

## What's Changed

- Adds `XVDL.shortcut` for iPhone and iPad to download and share X videos directly from **Share via…**.
- Supports posts with multiple videos (with a multi-select picker) and videos in quoted posts.
- Downloads selected MP4s into memory and opens the Open In app picker without saving to Photos.
- Uses guarded flat dictionary lookups to avoid key-path errors when posts have no quote or missing metadata fields.

## Install

### Homebrew

```sh
brew tap cxa/xvdl https://github.com/cxa/xvdl
brew install --cask xvdl
open -a XVDL
```

Then enable XVDL in `Safari > Settings > Extensions` and grant website access for `x.com` and `twitter.com`.

### Manual

1. Download `XVDL-261219.0-macos.zip` from this release.
2. Unzip it and move `XVDL.app` to `/Applications`.
3. Open `XVDL.app` once.
4. Enable XVDL in `Safari > Settings > Extensions`.
5. Grant website access for `x.com` and `twitter.com`.

For Safari web apps created with Add to Dock, open the web app, choose the app name in the menu bar, then `Settings > Extensions`, enable XVDL, and grant website access.

### iPhone & iPad (Shortcut)

1. Download `XVDL.shortcut` from this release and tap **Add Shortcut**.
2. In X, tap Share → **Share via…** → **XVDL**.
3. On first run, tap **Always Allow** for `api.fxtwitter.com`, `api.vxtwitter.com`, `pbs.twimg.com`, and `video.twimg.com`.
4. Pick one or more videos (including quoted posts); XVDL downloads them into memory and opens the Open In app picker without saving to Photos.
