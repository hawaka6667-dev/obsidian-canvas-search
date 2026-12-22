# Canvas Search

A maintained Obsidian Canvas search plugin focused on reliable searching and
visible result highlighting. It searches the current Canvas without replacing
Obsidian internals or requiring Electron APIs.

## Features

- Searches text, Markdown file content, file paths, URLs, group labels, and edge
  labels.
- Highlights every visible text occurrence and every matching node or edge.
- Distinguishes the current result when navigating.
- Supports case-sensitive and regular-expression searches.
- Supports scoped replacement of text cards, link URLs, group labels, and edge
  labels.
- Lets users include or exclude groups and edges.
- Works on desktop and mobile.
- Cleans up event handlers, DOM nodes, and text highlights when a Canvas closes
  or the plugin unloads.

## Usage

1. Open a Canvas.
2. Run **Open search in Canvas** (`Ctrl/Cmd+F` by default) or use the search
   button in the Canvas toolbar.
3. Press `Ctrl/Cmd+H`, use **Open replace in Canvas**, or click the down-arrow
   button to expand the collapsed replace controls.
4. Type a query and press `Enter` / `Shift+Enter` to move to the next / previous
   result.
5. Use **Replace** for the current match or **Replace all** for all editable
   Canvas matches. Embedded Markdown file content is searched but not rewritten.
6. Press `Escape` to close the panel and clear highlights.

Regular-expression mode uses JavaScript regular-expression syntax. Invalid
expressions are reported in the panel instead of silently running a different
search.

## Development

```powershell
npm install
npm test
npm run build
```

The build creates `main.js`. Copy `main.js`, `manifest.json`, and `styles.css`
into `.obsidian\plugins\canvas-search` to install manually.

## Releases

GitHub Releases attach `main.js`, `manifest.json`, and `styles.css` to a tag
that exactly matches `manifest.json`'s version. Do not install the source
archive for a plugin update; Obsidian loads the three attached files.

## Compatibility notes

Canvas runtime controls are not exposed by Obsidian's public type definitions.
The plugin uses a narrow runtime adapter for selection and DOM highlighting,
then falls back to reading the open Canvas data when a runtime item is missing.
It does not monkey-patch Canvas methods or keyboard scopes.
