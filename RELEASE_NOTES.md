# XVDL v261228.0

## What's Changed

- Fixes a Safari issue where the XVDL button could float over a blank area of X. In the video detail view, the button now appears only when a visible video has a matching MP4.
- Removes the button when X hides or removes the video, or when you leave the post.
- Includes “XVDL” in the download button’s accessible name for voice control.

## Install

### Homebrew

```sh
brew tap cxa/xvdl https://github.com/cxa/xvdl
brew install --cask xvdl
open -a XVDL
```

Then enable XVDL in `Safari > Settings > Extensions` and grant website access for `x.com` and `twitter.com`.

### Manual

1. Download `XVDL-261228.0-macos.zip` from this release.
2. Unzip it and move `XVDL.app` to `/Applications`.
3. Open `XVDL.app` once.
4. Enable XVDL in `Safari > Settings > Extensions`.
5. Grant website access for `x.com` and `twitter.com`.

For Safari web apps created with Add to Dock, open the web app, choose the app name in the menu bar, then `Settings > Extensions`, enable XVDL, and grant website access.

### iPhone & iPad (Shortcut)

1. Download `XVDL.shortcut` from this release and tap **Add Shortcut**.
2. In X, tap Share → **Share via…** → **XVDL**.
3. On first run, tap **Always Allow** for `api.fxtwitter.com`, `api.vxtwitter.com`, `pbs.twimg.com`, and `video.twimg.com`.
4. Pick one or more videos from the post or a quoted post. XVDL opens the Open In app picker without saving to Photos.
