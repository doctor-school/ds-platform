# `@ds/product-model`: the 3D model of Doctor.School

Holds the Academy page `/model`: its text, its views, its static files and the
WebGL scene. Spec: `apps/docs/content/specs/features/053-product-model-page/`.

| File                | Holds                                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/copy.ts`       | every text of the page, the only place for it (design §8)                                                                                                    |
| `src/model/view.ts` | the views, the changes a press and a key make, the `view` parameter of the address; no DOM                                                                   |
| `src/assets.ts`     | the names of the files in `apps/portal/public/model/`, each with the hash of its content, and the blue of the scene                                          |
| `src/scene/`        | `framing.ts` (what a view shows, where the names go; no `three`), `unpack.ts` and the worker it runs in, `clock.ts`, `shaders.ts`, `world.ts`                |
| `src/ui/`           | the page: the poster and the story as text, the stage with its names, card and switch, the life of the scene (`use-scene.ts`), the input (`use-gestures.ts`) |
| `src/route/`        | the mount for `apps/portal/app/model/page.tsx`                                                                                                               |

## How the stage drives the scene

1. Import `scene/world.ts` dynamically, on the open page only: it brings
   `three`. `scene/framing.ts` may be imported statically.
2. `loadSceneAssets(assetsPath, signal)` fetches and unpacks the files;
   `new World(options)` builds the scene. Both throw when the page has to stay
   with its text: no WebGL, no `DecompressionStream`, a refused or damaged file.
3. `show(view, boxes, { orbit, instant })` on every change of the view, of the
   boxes of the overlay, of the turn and of the zoom. `boxes` are measured by the
   caller, in pixels from the corner of the stage.
4. `start()` and `stop()` as the stage comes into view and leaves it. The time of
   the scene is the time of its drawn frames, so a pause makes no jump.
5. `onFrame` gives the centre of every visible name. `src/ui/name-tags.ts`
   measures the names and puts them clear of one another and of the overlay:
   `placeNames` for the places, `circleSpot` for the circles, `schoolFits` and
   `hasRoom` for the schools.
6. `dispose()` frees everything and gives the WebGL context up, so every scene
   needs a canvas element of its own.

## A new build of the model

Name the file by the first 16 characters of the SHA-256 of its content, change
the name in `src/assets.ts` and delete the old file in the same change.
`src/assets.test.ts` fails on a name that does not match. The format of the file
is described by `src/scene/unpack.ts`.

`three` and `@types/three` stay at 0.160.0: the look was approved on it, and
another version needs a comparison with that look (design §5).
