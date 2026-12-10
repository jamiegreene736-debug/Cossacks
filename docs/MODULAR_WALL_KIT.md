# Modular Stone Wall Kit

Production kit for Empires: 1700 fortifications — early-to-mid 18th-century
Eastern/Central European rubble curtains in the spirit of classic RTS stone
walls (Cossacks), implemented on the game's connected Canvas model.

## Pieces

| Piece | Building type | Length | Role |
| --- | --- | --- | --- |
| Straight 4 m | `wall` | 88 wu | Primary drag-placed curtain |
| Straight 2 m | `wall_short` | 44 wu | Filler beside gates and corners |
| Outer / inner corner | topology on `wall` | 88 wu | Classified when two axes bend |
| T-junction | topology on `wall` | 88 wu | Classified when ≥3 ends meet |
| End / terminal | topology on `wall` | 88 wu | Free socket gets dressed quoins |
| Gatehouse | `gate` | 104 wu standalone, 88 wu converted | Arched passage, swinging doors and raised firing deck |
| Ramp / stair | `wall_stairs` | — | Access to the terreplein |

The curtain is 48 world units thick, with 36 units of clear paved walk between the parapets. Gatehouses are 52 units thick. Longitudinal sockets remain on the 22-unit module grid.

## Zero-seam contract

1. Every curtain piece exposes sockets at ±`halfLength` on its module axis.
2. Snap placement seats a new piece so sockets coincide (`WALL_KIT_SOCKET_TOLERANCE`).
3. Joined ends suppress `endPlane` geometry and terminal quoins.
4. Each stamp uses world scale around its socket. The crown has a small splice at joined ends, with extra coverage around a bend.
5. World-space UV (`wallKitWorldUvOrigin`) keeps rubble texture continuous across
   module boundaries — no repeating brick grid on long runs.
6. Collision / pathing stay on `fortificationFrame()`; visual relief never
   changes the walk footprint.

API entry points live in `js/wall-kit.js`:

- `WALL_KIT_PIECES` — canonical catalogue
- `classifyWallKitTopology(building, world)` — straight / corner / T / end
- `snapWallKitPieceToSocket(type, orientation, socket, socketId)`
- `wallKitCollisionProfile(type)` — LOD + walk/parapet box for exporters
- `wallKitExtensionRules()` — how to add a new piece without breaking seams

## Visual rules

- Face masonry is **irregular random rubble** with thick lime mortar, chips,
  tool marks, lichen and water stains — never uniform brick courses.
- Dressed (ashlar) stones appear only at exposed ends, corner/T quoins, the
  coping course, and gate arch / flanking pillars.
- Moss/lichen intensity rises on the settlement-facing side and at inner corners
  (`mossBias` on the masonry detail profile).
- Gate **timber leaves** are a separate animatable layer driven by
  `gateOpenProgress`, independent of the stone shell and iron portcullis.

## LODs

| LOD | Use | Contents |
| --- | --- | --- |
| 0 | Gameplay zoom | Full rubble pack, relief, patina, textured faces, gate hardware |
| 1 | Mid distance | Block shell + textured faces; skip micro cracks |
| 2 | Minimap / far | Silhouette blocks only |

Completed modules draw from a stamp cache keyed by camera-relative orientation, width, damage, join geometry, stone variation and gate opening. A clipped section of the visible parapet also draws in front of a defender's boots.

## Collision / walkability

- The wall footprint uses the oriented `fortificationFrame` box. Opening the gate clears its arch while its side piers remain solid.
- Musketeers and pikemen follow the recessed walkway between parapets and occupy slots
  in two rows, 18 world units apart (4 slots on short modules, 10 on full modules and 8 on gates).
- Outer parapet is visual only for blocking; units stay on the walk elevation
  (`WALL_WALK_ELEVATION` / gate elevation).
- New stairs run parallel to full-length walls. Their 12 treads rise to a level, 24-unit landing where troops turn through an opening onto the 40-unit-high walk. Short modules and previously built stairs keep their transverse flight and eight-unit landing.

## Materials / textures

The Canvas renderer projects stone materials onto the curtain faces and inclined foundations. The gatehouse uses a separate transparent tower sprite so the roof and stone drum remain legible at normal play zoom.

| Game asset | Surface | Source |
| --- | --- | --- |
| `curtain-limestone.webp` | English curtain and gate piers | Coursed limestone sampled from the gate watchtower façade |
| `curtain-ashlar.webp` | Ottoman curtain and gate piers | [Castle Wall Variation](https://polyhaven.com/a/castle_wall_varriation) |
| `rampart-flagstones.webp` | Wall walk, coping and stair treads | [Stone Floor](https://polyhaven.com/a/stone_floor) |
| `gatehouse-watchtower.webp` | Octagonal gatehouse towers | Original artwork with the village center’s service-door detail |

Poly Haven provides the two scanned materials under [CC0](https://polyhaven.com/license). Gameplay loads the processed textures from the game's own assets.

## Extending the kit

Follow `wallKitExtensionRules().howToAddPiece`:

1. Add a `BUILDING_TYPES` entry on the 2 m grid with `fortification` or
   `wallAttachment`.
2. Register it in `WALL_KIT_PIECES`.
3. Teach `isWallSegmentType` / topology if it is walkable curtain.
4. Paint through `bdPaintFortification` (or a dedicated painter) **without**
   changing socket coordinates.
5. Add snap, seam and walkability tests.

## Visual QA

[View the closed gate from outside and the open gate from the village](images/gatehouse-faces.jpg).

[Compare the previous and current walls at gameplay zoom](images/curtain-wall-comparison.jpg).

`?debug=fortification-gallery` on localhost shows both factions with straight
4 m + 2 m filler, bend, staircase, open/closed gate and damaged wall in the
live renderer.
