# XVDL v261003.0

## What's Changed

- Checks that the XVDL background is ready before submitting a video download.
- Shows a clear connection error when no download has started, instead of the misleading “Download status unavailable” warning in X.app or Safari.
- Keeps uncertain status reporting for downloads that were already submitted, without automatically retrying and creating duplicate downloads.

Quit and reopen X.app or Safari after updating. If the extension cannot connect, the message now asks you to reopen the app and confirms that no download was started.

## Install

### Homebrew

```sh
brew tap cxa/xvdl https://github.com/cxa/xvdl
brew install --cask xvdl
open -a XVDL
```

Then enable XVDL in `Safari > Settings > Extensions` and grant website access for `x.com` and `twitter.com`.

### Manual

1. Download `XVDL-261003.0-macos.zip` from this release.
2. Unzip it and move `XVDL.app` to `/Applications`.
3. Open `XVDL.app` once.
4. Enable XVDL in `Safari > Settings > Extensions`.
5. Grant website access for `x.com` and `twitter.com`.

For Safari web apps created with Add to Dock, open the web app, choose the app name in the menu bar, then `Settings > Extensions`, enable XVDL, and grant website access.
