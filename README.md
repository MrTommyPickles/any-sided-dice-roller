# Any-Sided Dice Roller

A three.js + cannon-es dice roller for any number of sides from 3 to 120, using only fair dice.

```sh
npm install
npm run dev      # http://localhost:5173
npm test         # geometry, fairness, labelling and physics tests
npm run build
```

## Which dice exist

A die is fair by symmetry when it is **isohedral**: every face can be carried onto every other by
a symmetry of the solid. Every convex isohedral polyhedron has an even number of faces, so:

| Sides | What you get |
| --- | --- |
| Even, 4–120 | A closed isohedral die. The default is the roundest choice: a Platonic solid if one exists, else a Catalan solid, else a trapezohedron, else a bipyramid. The dropdown lists the rest. |
| Odd, 3–119 | A **long die**: an n-sided prism with pointed ends that it can't rest on. Read the number along the top edge. The app explains why, and offers n−1 / n+1. |
| Other input | Advice plus suggested numbers (2 is a coin; the maximum is 120). |

Shapes are filtered out when two faces would show their number in the same place, such as
odd-sided bipyramids, which have a vertex on top.

## How fairness is ensured

- **Construction:** every closed die is the intersection of half-spaces whose normals form one
  orbit of a point group, all at the same distance from the centre (`src/dice/shapes.ts`).
- **Independent check:** `src/dice/verify.ts` finds an explicit symmetry of the finished solid
  taking face 0 to every other numbered face. The tests run it for every shape offered for
  every n.
- **Physics:**
  - Each die's exact inertia tensor replaces cannon-es's bounding-box approximation.
  - Start orientations come from a uniform random rotation (CSPRNG).
  - Damping is isotropic, so it can't favour a face.
  - Cocked dice are re-tossed.

## Performance

- The scene is only drawn while dice move (or the view changes), so an idle table costs nothing.
- `src/sim/watchdog.ts` watches frame and physics times. Slow frames lower graphics quality
  (resolution, then shadows). Physics that can't keep up, mostly many dice with many faces
  colliding, pauses the roll and offers fewer dice, a reset, or to keep going.
- If the page dies mid-roll, the next load says so and starts on low graphics.

## Layout

- `src/math`: vectors and point groups
- `src/dice`: polyhedra, shape catalog, numbering and label placement, fairness verifier
- `src/render`: mesh and number-atlas texture
- `src/sim`: physics table (headless-testable)
- `src/main.ts`: scene, UI, drag-to-fling, history
