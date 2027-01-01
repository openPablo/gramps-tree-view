# Stamboom

A fast, visual frontend for [Gramps Web](https://www.grampsweb.org/). It talks to an existing
[gramps-web-api](https://github.com/gramps-project/gramps-web-api) server and does not replace it.

- **Tree explorer**: the whole tree is laid out once, with every person in a fixed place, and drawn
  with WebGL so hundreds of people stay smooth. Selecting someone only moves the camera; long jumps
  zoom out, fly over and zoom back in. A minimap shows where you are.
- **Bloodline**: the selected person's ancestors, descendants and their partners stay bright and
  their lines turn green; the rest of the tree fades (toggle with `L`). The minimap shows where the
  bloodline sits.
- **Portals**: a parent, child or partner placed far away is linked by a label ("↑ Joseph … &
  Maria …", "↓ 5 children") instead of a line across the map; click it to fly there.
- **Keyboard**: ↑ ↓ go to a parent or child, ← → move along the row through partners, brothers and
  sisters, and going back retraces your steps. Small arrows on the cards show where each key goes,
  and the selected person's family lines are highlighted. `/` searches, `+` `−` zoom, `C` centres,
  `H` returns to the home person, and `?` lists the shortcuts.
- **Person sheet**: life events, family, notes and photos beside the tree.
- **Editing**: change names, sex, and birth and death dates and places; add a parent, partner or child.

## How it works

The whole family graph (people and families, a few fields each) is loaded once and cached in
IndexedDB, revalidated with ETags. Moving through the tree never waits on the network. Person
details load when a sheet opens and are prefetched on hover.

| Part | Where |
| --- | --- |
| API client, login, token refresh | `src/api.ts` |
| Graph loading and queries | `src/graph.ts` |
| Whole-tree layout (generations, tidy trees) | `src/layout.ts` |
| WebGL2 renderer: springs, pan and zoom, connectors | `src/tree/TreeView.ts`, `src/tree/shaders.ts` |
| Card texture atlas (names, portraits) | `src/tree/atlas.ts` |
| Saving edits | `src/edit.ts`, `src/dates.ts` |
| UI (SolidJS 2) | `src/App.tsx`, `src/components/` |

## Develop

You need Node 22+ and a Gramps Web API to talk to. A throwaway local one with podman or docker:

```sh
podman run -d --name stamboom-dev-api -p 127.0.0.1:5055:5000 \
  -e GRAMPSWEB_TREE=Stamboom -e GRAMPSWEB_SECRET_KEY=dev-only \
  -e GRAMPSWEB_USER_DB_URI=sqlite:////app/users/users.sqlite \
  ghcr.io/gramps-project/grampsweb:latest
podman exec stamboom-dev-api python3 -m gramps_webapi user add --role 4 dev devpass
# import a GEDCOM: POST it to /api/importers/ged/file with a token
```

Then:

```sh
npm install
npm run dev          # proxies /api to http://127.0.0.1:5055; set GRAMPS_API to change it
npm run build        # static files in dist/
```

## Deploy

`dist/` is static. Either serve it from the same origin as the API (simplest: no CORS), or serve
it anywhere and set `GRAMPSWEB_CORS_ORIGINS` on the API to Stamboom's address. Users can enter the
API address on the login screen under "Server".

The `Dockerfile` builds an nginx image that serves the app and proxies `/api/` to `API_UPSTREAM`
(default `http://grampsweb:5000`).

## Licence

AGPL-3.0, like Gramps Web.
