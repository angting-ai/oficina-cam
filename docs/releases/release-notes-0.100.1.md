Oficina CAM 0.100.1 fixes a “stock sources unavailable” error that could prevent simulation and G-code export in multi-depth 2D Roughing when the cut extended beyond the flute length. Shank and tool holder collision checks remain active.

## What changed

- 2D Roughing now distinguishes material removed by earlier layers of the same operation from stock left by earlier operations in the project. This works both by pocket and by depth.
- Missing stock from a required operation, insufficient reach and unsafe tool clearance still block the program.

## Using the fix

Recalculate the affected operation after upgrading, then review the simulation and exported program. Keep the actual tool dimensions and verify the setup before machining.

[Details and regression tests](https://github.com/gitalexcampos/oficina-cam/pull/69) · [Illustrated manual](https://app.oficinacam.com/manual-en.html)
