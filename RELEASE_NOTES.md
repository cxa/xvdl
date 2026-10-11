# XVDL v261011.0

## What's Changed

- Fixes multi-video posts downloading only the first video. Each video now has its own XVDL button and downloads its own highest-quality MP4.
- Matches videos by their poster or attachment route, including when switching videos or opening a video directly.
- Keeps videos in quoted posts separate from videos attached to the quoting post.
- Adds attachment numbers to filenames so videos from the same post are easy to distinguish.

Quit and reopen X.app or Safari after updating to load the new extension.

## Install

### Homebrew

```sh
brew tap cxa/xvdl https://github.com/cxa/xvdl
brew install --cask xvdl
open -a XVDL
```

Then enable XVDL in `Safari > Settings > Extensions` and grant website access for `x.com` and `twitter.com`.

### Manual

1. Download `XVDL-261011.0-macos.zip` from this release.
2. Unzip it and move `XVDL.app` to `/Applications`.
3. Open `XVDL.app` once.
4. Enable XVDL in `Safari > Settings > Extensions`.
5. Grant website access for `x.com` and `twitter.com`.

For Safari web apps created with Add to Dock, open the web app, choose the app name in the menu bar, then `Settings > Extensions`, enable XVDL, and grant website access.
