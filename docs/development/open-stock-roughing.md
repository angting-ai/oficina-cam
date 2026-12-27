# Stock openings in roughing (#39)

## Eligibility and proof

The shared detector in `src/cam/2d/open-ends.js` uses the existing #21 rectangular floor test. It pairs oppositely directed floor and descending end-face edges by exact mesh endpoints over the entire opening. It also requires a continuous rectangular selection, physical floor area, no higher obstruction inside that rectangle and no stock margin across the opening. A STEP loop, silhouette or missing triangle alone cannot authorize an extension.

This first extension covers flat-end cutting on one XYZ part, X or Y aligned slots and verified flat floors. The cutting depth must fit the flutes and stickout so that the shank and holder stay above the material. A fixture, user-defined lead, prior-stock job, unregistered G54 relationship to configured XY parking limits or ambiguous geometry declines the extension. Actual machine travel at the chosen work offset still needs operator verification. The original #33 side approach remains available under its own checks.

- Adaptive and trochoidal fronts use the real blank for engagement. Only a verified outlet extends the selection. An orbit or seed in air starts the existing stock simulation. Coverage is checked at the stock boundary using intervals of the rounded cutter sweeps, in addition to the discovery grid. An orbit too wide for the slot cannot be credited as a trochoidal cut.
- Conventional 3D traverses the slot from air in steps bounded by the programmed lateral pitch on the NC lattice. The return strokes follow the banks to remove cusps. The blind wall stays compensated. The strategy can cost more than a contained path that leaves the two ends unfinished.
- Rejected alternatives are discarded before the original planning pass starts. Internal corners at blind ends can retain material when the extra bite would exceed the engagement limit. Irregular or multi-level selections retain their usual 3D strategy. Multiple independent planar slots can be processed separately in the same 2D operation.

## Reproduction

Run `node scripts/benchmark-open39.mjs` with baseline `04831e4` available. To limit the run, append case IDs or strategy names, e.g. `both one 3d-pure 2d-auto`. The benchmark privately extracts that revision, generates synthetic parts, decodes the Mach3 program and writes calculation medians, nominal and simulated times, contacts, engagement, outlets and stock residuals under `artifacts/qa39`. The 30 × 8 mm reference uses a Ø4 mm flat mill, 1.2 mm stepover, 1.5 mm stepdown, 0.2 mm stock to leave and 0.1 mm tolerance. The 66.42° targeting applies only to engagement-controlled cutting. A sampled check is not physical CNC validation.

The 63-case matrix crosses seven modes with one or two open ends, closed, positive stock margin, missing mesh cap, raised obstacle, fixture, stepped floor and two separate channels. The two open channels and the three multi-slot 2D cases changed, totalling 17 programs. The other 46 retained the same NC digest. For the blind 3D cases, the estimated stock outside tolerance at the closed corners was 0.19–0.68 mm² per level in controlled modes. Open ends were covered within tolerance. Regular 3D with two outlets took 36.11 s instead of 31.65 s to remove a further 36.51 mm² per level. These figures are specific to the reference inputs.
