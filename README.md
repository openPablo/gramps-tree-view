# Gramps Tree View

A different frontend for [Gramps Web](https://www.grampsweb.org/). It uses your existing Gramps Web
server for data and logins, and replaces only the part you look at: a family tree you can move
through quickly, even with thousands of people.

![The tree with a person selected](docs/desktop.png)

## What it does

- Shows the whole tree at once. Everyone keeps a fixed place, so clicking someone moves the view,
  not the people.
- Arrow keys walk the family: up to a parent, down to a child, left and right to partners and
  siblings. Going back takes you the way you came.
- Highlights the selected person's ancestors and descendants and fades the rest.
- A list of everyone, with a filter (name, place, year or ID) and sorting by name, birth, death or ID.
  Switch between tree and list with the buttons at the top or the V key.
- Relatives who end up far apart on the map get a label you can click instead of a long line.
- A side panel with life events, family, notes and photos. Names, dates and places can be edited,
  and parents, partners and children added, with the same permissions as Gramps Web.
- Sign in with a Gramps Web account or with Google (or any OIDC provider your server has set up).
- Works on phones: tap people, pinch to zoom, pull up the panel for details.

<img src="docs/phone.png" alt="The same tree on a phone" width="260">

The tree is drawn with WebGL and stays at 60 fps with 20,000 people on a laptop.

## Run it

Build the image and run it next to your Gramps Web server:

```sh
docker build -t gramps-tree-view .
docker run -p 8080:80 -e API_UPSTREAM=http://your-gramps-web:5000 gramps-tree-view
```

Open http://localhost:8080 and sign in with your Gramps Web account.

The container serves the app and forwards `/api/` to `API_UPSTREAM`. Serving both from the same
address avoids CORS and is needed for OIDC sign-in. To use Google sign-in, set
`GRAMPSWEB_BASE_URL` on the Gramps Web server to the address people use to open this app.

Settings:

| Variable | Default | |
| --- | --- | --- |
| `API_UPSTREAM` | `http://grampsweb:80` | Where the Gramps Web API runs |
| `HOME_PERSON` | empty | Gramps ID of the person shown first, for example `I0001`. Without it the tree's home person is used. |

Visitors who come back start at the last person they looked at.

## Develop

You need Node 22 or newer and a Gramps Web API. A throwaway local one:

```sh
podman run -d --name gramps-dev -p 127.0.0.1:5055:5000 \
  -e GRAMPSWEB_TREE=Dev -e GRAMPSWEB_SECRET_KEY=dev-only \
  -e GRAMPSWEB_USER_DB_URI=sqlite:////app/users/users.sqlite \
  ghcr.io/gramps-project/grampsweb:latest
podman exec gramps-dev python3 -m gramps_webapi user add --role 4 dev devpass
```

Import a GEDCOM through the normal Gramps Web interface or the API, then:

```sh
npm install
npm run dev     # http://localhost:5173, forwards /api to 127.0.0.1:5055 (change with GRAMPS_API)
npm run build   # static files in dist/
```

Built with TypeScript, [Solid](https://www.solidjs.com/) and plain WebGL2. The interesting parts
are `src/layout.ts` (where everyone goes) and `src/tree/` (drawing).

## Not there yet

Gramps Web has much more than this: media browsing, maps, charts, reports, places and sources
lists, and admin pages. None of that is here, and neither are the pages behind Gramps Web's
password reset and registration emails. Keep the regular Gramps Web interface around if you need
them.

## Licence

AGPL-3.0, the same as Gramps Web.
