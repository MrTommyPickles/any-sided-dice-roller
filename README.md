# Any-Sided Dice Roller

A three.js + cannon-es dice roller for any number of sides from 1 to 120, using only fair dice (plus one novelty d1).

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
| 2 | A **coin** (a thin 40-sided prism). If it lands on its rim, it is flipped again. |
| 1 | A novelty **d1**: a cylinder with its ends cut at opposite 45° slants, weighted toward its long side, so it rolls to rest with the 1 (on the short side) on top. This is simulated: it rolls on its round side, has rolling resistance, and is helped off a dead balance with the long side up. If it stands on an end, it is tipped over. |
| Other input | Advice plus suggested numbers (the maximum is 120). |

Shapes are filtered out when two faces would show their number in the same place, such as
odd-sided bipyramids, which have a vertex on top.

A single die is always full size. As more are added, they all shrink just enough that together
they cover about 12% of the table (never below 45% size), so a full set of eight isn't crowded.
Ordinary dice stay full size up to three or four.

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

## Controls

- Roll with the button, Space, or by dragging a die and flicking it. The button throws the dice in
  low over the rim on your side, with some forward roll, so they tumble across the table.
- Each die locks in place as soon as it lands on a value and shows its number right away. Locked
  dice can't be knocked by the others. Dragging one die after a roll re-rolls just that die.
- Zoom by pinching or scrolling (or +, -, and 0 to reset). Once zoomed, drag the table to pan. Double-tap or press "Reset view" to see the whole table again.
- Pick a table: rectangle, hexagon (the bestagon), octagon, or round. All have about the same
  area, so dice are the same size on each. The choice is remembered.
- Size sets the dice larger or smaller than the automatic size (100%). The range depends on the
  dice: never so small their shape is hard to make out, never so large they crowd the table.

## Layout

- `src/math`: vectors and point groups
- `src/dice`: polyhedra, shape catalog, numbering and label placement, fairness verifier
- `src/render`: mesh and number-atlas texture
- `src/sim`: physics table and table shapes (headless-testable)
- `src/main.ts`: scene, UI, drag-to-fling, history
