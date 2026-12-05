# Soap Boat Studio

A browser tool for designing a 3D-printable **soap-powered boat**. It calculates the boat's dimensions and generates a matching **test tank** and a **water-surface insert**. You can download all three as STL files.

- **Boat tab:** set the hull, wall and soap-well sizes, or press **Optimize**. The calculator shows predicted draft, freeboard, trim, stability, thrust and top speed. You can download `soap-boat.stl`.
- **Tank & water insert tab:** set the tank size. The tab builds an insert that drops into the dry tank. The insert has a wave-textured top, an optional Kelvin wake and a pocket the boat sits in at its real waterline. It shows a live preview and lets you download `soap-boat-tank.stl`, `soap-boat-water-insert.stl` or a zip of all three.
- **How it works:** explains the physics model and gives printing tips.

Everything runs client-side. Geometry comes from [Manifold](https://github.com/elalish/manifold) (WASM), so every STL is a watertight, manifold solid, and the preview uses [three.js](https://threejs.org). Both libraries are vendored in `vendor/`, so there is no build step and no CDN.

## Hosting on GitHub Pages

1. Push this repo to GitHub.
2. Go to **Settings → Pages → Build and deployment**, set **Source: Deploy from a branch**, and pick **Branch: `main` / `(root)`**.
3. The site appears at `https://<your-user>.github.io/<repo-name>/` after a minute or two.

## Running locally

ES modules and WASM need a web server, so `file://` won't work:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Licences

The app code is MIT. three.js (MIT) and manifold-3d (Apache-2.0) keep their own licences, found in `vendor/*/LICENSE`.
