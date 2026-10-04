# Baked lighting data

These are linear RGBA float16 data textures, not pictures of the cards. Geometry,
refraction, reflection, lights, hover and tilt are still rendered by WebGL.

- `rough-glass-relief.bin.gz`: 128 × 192; height, X/Y gradient and curvature.
- `environment-pmrem.bin.gz`: Three.js CubeUV atlas, baked from the existing light panels.
- `environment-cube.bin.gz`: six 64 × 64 faces used by the custom reflection shaders.

The files have a 12-byte little-endian header (width, height, face count as uint32),
then RGBA float16 pixels in GL row order. The complete file is gzip compressed.

Regenerate after editing the wave formula/defaults, environment panels, blue band
color or upgrading Three.js (the CubeUV layout is version-specific):

```sh
node --experimental-strip-types scripts/bake-material-lighting.mjs
```

Use Node 22.12+ and an existing Playwright installation. If Playwright is supplied
by a workspace runtime, set `MATERIAL_BAKE_PLAYWRIGHT` to its absolute `index.mjs`.
The generator uses installed Chrome by default; `MATERIAL_BAKE_BROWSER` can select
another installed Playwright channel. It serves only Three.js on a temporary
loopback port, uses a separate headless profile and software rendering, and closes
both the browser and server afterward. It does not start the site's dev server.

The source settings are `src/scripts/materials/config.ts` and
`src/scripts/materials/rough-glass-relief.ts`. The environment's band color in
the baker matches `home-hero.css`. Development `?roughGlassControls` retains the
procedural wave shader for tuning; normal visits use baked data.

The production default is capped at DPR 1 / 800,000 pixels. Quality only decreases
after multiple actual frames with all cards ready; it never increases based on a
single CPU submission time. GPU timing is optional and queried without waiting.
