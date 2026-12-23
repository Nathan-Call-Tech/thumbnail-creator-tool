# Thumbnail Creator Tool

The first tool in a church media kit. Give it one profile photo, type a title, pick a
template and a style, and export a finished 1280 × 720 video thumbnail.

It is a Windows desktop app and works offline. Photos never leave your computer.

## Download

Get the latest version from the
[Releases page](https://github.com/Nathan-Call-Tech/thumbnail-creator-tool/releases/latest):

- **Setup** installs the app and opens `.thumbproj` files on double-click.
- **Portable** runs without installing, for example from a USB drive.

The app is not code-signed yet, so Windows may show "Windows protected your PC".
Choose **More info**, then **Run anyway**. Each release lists SHA-256 checksums if you want
to check your download first.

## Make a thumbnail

1. Drop a photo onto the window. A still from the service video works well, and so does a portrait
   or a PNG with a transparent background.
2. Fill in the title, series, speaker and date. Put `*stars*` around words to show them in the accent colour,
   and press Enter to choose where the title breaks.
3. Pick a template on the left. Your words and pictures carry over. To build your own standard
   look, add your logo and colours, then choose **Save as template**.
4. Under **Style**, pick a look or change its colours, fonts and photo treatment.
5. Choose **Export thumbnail**. JPEG files are kept under 2 MB.

Click anything on the canvas to move or resize it. Hold **Shift** to keep its proportions
and **Alt** to turn off snapping. The **Layers** tab has every other setting.

## Files

| File | Holds |
|---|---|
| `.thumbproj` | One thumbnail, ready to reopen: layout, words, style and pictures |
| `.thumbtpl` | A reusable layout with its style, background and logo. No profile photo or words |
| `.thumbstyle` | Colours, fonts and photo treatment |

Saved templates and styles live in `Documents\Thumbnail Creator Tool`. Copy that folder to
back them up or share them with your team. All three are plain JSON.

**These files contain your pictures.** `.gitignore` keeps them out of this repository, along
with a `private/` folder. Please don't commit an organisation's logo, photos or templates here.

## Develop

Needs Node.js 22 or later.

```
npm install
npm start          # run the app
npm test           # document model tests
npm run test:app   # drives the real app
npm run dist       # build the Windows files (run on Windows)
```

| Path | Purpose |
|---|---|
| `src/main` | Desktop process: windows, dialogs and files |
| `src/renderer/model.js` | Document format, template switching and file checks |
| `src/renderer/render.js` | The one drawing engine behind preview, gallery and export |
| `src/renderer/builtin` | Built-in templates and styles |
| `src/renderer/fonts` | Bundled fonts, copied in by `npm run vendor-fonts` |

To release, raise `version` in `package.json` and merge to `main`. GitHub Actions tests it,
builds it and publishes the release. A version that is already published is left alone.

## Licence

Code is [MIT](LICENSE). Bundled fonts are under the SIL Open Font License 1.1, with each
licence next to its font in `src/renderer/fonts`.
