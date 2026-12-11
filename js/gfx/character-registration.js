import { frontierCell, STARWARS_CELL } from '../starwars-animation.js';
import { FACTION_CHARACTER_ART_SPECS, MILITARY_ART_SPECS } from './art-assets.js';

// Registration measured in source pixels on the character paintings.
// A row supplies a uniform world scale; each pose gives [left, top, right,
// bottom, body centre, ground contact]. Weapon tips, cloth and feet often
// extend outside the nominal cells. Keep the pose centred on its bearer.
const sheets = {
  witchBroomFlight: [
    { scale: 0.125, poses: [
      [126, 19, 467, 378, 320, 376],
      [755, 10, 1176, 356, 960, 376],
      [1333, 10, 1793, 336, 1600, 376],
      [1986, 54, 2484, 311, 2240, 376],
    ] },
    { scale: 0.125, poses: [
      [111, 471, 540, 751, 320, 808],
      [772, 472, 1145, 761, 960, 808],
      [1373, 449, 1799, 759, 1600, 808],
      [2005, 450, 2458, 776, 2240, 808],
    ] },
    { scale: 0.125, poses: [
      [190, 905, 464, 1244, 320, 1240],
      [838, 897, 1108, 1246, 960, 1240],
      [1489, 897, 1726, 1243, 1600, 1240],
      [2075, 900, 2433, 1246, 2240, 1240],
    ] },
  ],
  musketeers: [
    { scale: 0.101, poses: [
      [82, 60, 388, 450, 156, 446],
      [455, 71, 662, 450, 559, 446],
      [837, 71, 1033, 451, 937, 447],
      [1100, 82, 1511, 449, 1188, 445],
    ] },
    { scale: 0.096, poses: [
      [67, 515, 367, 939, 154, 935],
      [443, 531, 666, 939, 552, 935],
      [805, 533, 1019, 939, 913, 935],
      [1078, 553, 1517, 937, 1175, 933],
    ] },
  ],
  musketeersWalk: [
    { scale: 0.114, poses: [
      [86, 81, 265, 432, 174, 428],
      [319, 81, 497, 429, 406, 425],
      [558, 81, 733, 430, 652, 426],
      [794, 80, 983, 430, 879, 426],
      [1027, 80, 1211, 428, 1108, 424],
      [1259, 80, 1434, 432, 1340, 428],
    ] },
    { scale: 0.117, poses: [
      [91, 543, 251, 887, 172, 883],
      [321, 542, 483, 884, 406, 880],
      [553, 544, 728, 887, 646, 883],
      [789, 543, 978, 886, 880, 882],
      [1035, 544, 1209, 888, 1115, 884],
      [1256, 545, 1433, 891, 1345, 887],
    ] },
  ],
  partisans: [
    { scale: 0.1, poses: [
      [115, 15, 271, 449, 206, 445],
      [348, 68, 612, 455, 512, 451],
      [699, 89, 964, 458, 886, 454],
      [1081, 118, 1504, 441, 1199, 437],
    ] },
    { scale: 0.097, poses: [
      [115, 463, 281, 920, 200, 916],
      [350, 531, 607, 917, 509, 913],
      [691, 530, 993, 918, 889, 914],
      [1072, 572, 1514, 913, 1199, 909],
    ] },
  ],
  partisansWalk: [
    { scale: 0.105, poses: [
      [101, 33, 260, 448, 176, 444],
      [332, 35, 480, 449, 398, 445],
      [573, 33, 719, 449, 638, 445],
      [828, 34, 968, 449, 897, 445],
      [1076, 36, 1217, 449, 1141, 445],
      [1295, 34, 1451, 449, 1366, 445],
    ] },
    { scale: 0.105, poses: [
      [102, 516, 257, 928, 177, 924],
      [342, 516, 480, 928, 406, 924],
      [569, 516, 718, 929, 636, 925],
      [821, 515, 970, 930, 887, 926],
      [1077, 516, 1217, 932, 1135, 928],
      [1295, 516, 1448, 930, 1364, 926],
    ] },
  ],
  englishVillager: [
    { scale: 0.099, poses: [
      [86, 53, 301, 392, 216, 388],
      [455, 67, 660, 396, 569, 392],
      [828, 70, 1028, 400, 940, 396],
      [1189, 25, 1435, 395, 1335, 391],
    ] },
  ],
  ottomanVillager: [
    { scale: 0.109, poses: [
      [88, 71, 243, 371, 190, 367],
      [443, 69, 636, 377, 552, 373],
      [832, 80, 1027, 378, 938, 374],
      [1208, 40, 1410, 369, 1310, 365],
    ] },
  ],
  englishWomanVillager: [
    { scale: 0.091, poses: [
      [121, 52, 262, 421, 197, 417],
      [478, 65, 674, 422, 569, 418],
      [864, 59, 1056, 421, 949, 417],
      [1237, 2, 1450, 422, 1346, 418],
    ] },
  ],
  ottomanWomanVillager: [
    { scale: 0.091, poses: [
      [124, 53, 260, 422, 197, 418],
      [480, 59, 672, 421, 564, 417],
      [859, 59, 1061, 421, 949, 417],
      [1232, 4, 1456, 421, 1340, 417],
    ] },
  ],
  englishVillagerCarry: [
    { scale: 0.084, poses: [
      [66, 31, 317, 432, 203, 428],
      [455, 27, 696, 432, 584, 428],
      [844, 20, 1075, 432, 966, 428],
      [1214, 34, 1474, 432, 1358, 428],
    ] },
    { scale: 0.084, poses: [
      [64, 484, 320, 880, 203, 876],
      [463, 474, 689, 880, 575, 876],
      [849, 469, 1071, 880, 962, 876],
      [1214, 484, 1473, 880, 1358, 876],
    ] },
  ],
  ottomanVillagerCarry: [
    { scale: 0.084, poses: [
      [59, 28, 323, 432, 194, 428],
      [454, 21, 698, 432, 582, 428],
      [840, 30, 1078, 432, 963, 428],
      [1214, 26, 1473, 432, 1340, 428],
    ] },
    { scale: 0.084, poses: [
      [65, 475, 319, 880, 190, 876],
      [463, 468, 689, 879, 576, 875],
      [841, 475, 1078, 880, 960, 876],
      [1214, 475, 1473, 880, 1338, 876],
    ] },
  ],
  villagerMuskets: [
    { scale: 0.093, poses: [
      [63, 118, 321, 482, 153, 478],
      [437, 122, 715, 482, 542, 478],
      [781, 140, 1139, 482, 874, 478],
      [1287, 98, 1505, 482, 1355, 478],
    ] },
    { scale: 0.093, poses: [
      [63, 630, 320, 994, 159, 990],
      [434, 632, 717, 993, 525, 989],
      [786, 649, 1133, 994, 874, 990],
      [1227, 622, 1460, 994, 1298, 990],
    ] },
  ],
  womanVillagerCannon: [
    { scale: 0.103, poses: [
      [39, 130, 319, 424, 156, 420],
      [369, 161, 690, 436, 539, 432],
      [704, 138, 1142, 448, 855, 444],
      [1151, 129, 1437, 456, 1284, 452],
    ] },
    { scale: 0.103, poses: [
      [41, 544, 319, 837, 160, 833],
      [359, 579, 690, 850, 525, 846],
      [701, 556, 1142, 862, 868, 858],
      [1142, 554, 1435, 874, 1274, 870],
    ] },
  ],
};

// Fit each cached bitmap to the actual pose and its ground shadow instead of
// padding every walk frame to the width of a levelled musket or swinging tool.
export function characterBakeBox(def, pose, tool = false) {
  if (!pose) return { x: 0, y: 0, w: def.w, h: def.h };
  const rx = def.baseRadiusX || 8;
  const ry = def.baseRadiusY || 2;
  const gutter = tool ? 4 : 1;
  const x = Math.floor(Math.min(pose.destX - gutter, def.ax - rx - 1));
  const y = Math.floor(pose.destY - gutter);
  return {
    x, y,
    w: Math.ceil(Math.max(pose.destX + pose.destW + gutter, def.ax + rx + 1)) - x,
    h: Math.ceil(Math.max(pose.destY + pose.destH + gutter, def.ay + ry + 1)) - y,
  };
}

// Map the complete, undistorted painting to its persistent body anchor.
// Only the cached atlas builder calls this. Battle frames never scan alpha.
export function getRegisteredCharacterPose(key, row, frame, anchorX, anchorY) {
  const circus = FACTION_CHARACTER_ART_SPECS.nightmare_circus;
  if (key === circus.key && row >= 0 && row < circus.rows && frame >= 0 && frame < circus.columns) {
    const scale = [0.16, 0.184, 0.188, 0.192, 0.194, 0.208][row];
    return {
      sourceX: frame * circus.sourceW, sourceY: row * circus.sourceH,
      sourceW: circus.sourceW, sourceH: circus.sourceH,
      destX: anchorX - 128 * scale, destY: anchorY - 237 * scale,
      destW: circus.sourceW * scale, destH: circus.sourceH * scale, scale,
    };
  }
  if (key === 'starwarsCitizens') {
    // Preserve the design-space ground line across the worker extension rows.
    const cell = frontierCell(row, frame);
    const size = [42.5, 42.5, 47, 47, 69, 74][row];
    return {
      sourceX: cell.column * STARWARS_CELL, sourceY: cell.row * STARWARS_CELL,
      sourceW: STARWARS_CELL, sourceH: STARWARS_CELL,
      destX: anchorX - size / 2, destY: anchorY - 235 * size / 256,
      destW: size, destH: size, scale: size / STARWARS_CELL,
    };
  }
  // Both horse atlases are baked on the same saddle centre and hoof line.
  if (key === 'cavalry' || key === 'cavalryWalk') {
    const spec = key === 'cavalry' ? MILITARY_ART_SPECS.cav : MILITARY_ART_SPECS.cav.walk;
    if (frame < 0 || frame >= spec.columns || row < 0 || row >= spec.rows) return null;
    const { sourceW, sourceH } = spec;
    const scale = 0.18;
    return {
      sourceX: frame * sourceW, sourceY: row * sourceH, sourceW, sourceH,
      destX: anchorX - 149 * scale, destY: anchorY - 318 * scale,
      destW: sourceW * scale, destH: sourceH * scale, scale,
    };
  }
  const record = sheets[key]?.[row];
  const pose = record?.poses[frame];
  if (!pose) return null;
  const [left, top, right, bottom, bodyX, groundY] = pose;
  const { scale } = record;
  return {
    sourceX: left, sourceY: top, sourceW: right - left, sourceH: bottom - top,
    destX: anchorX + (left - bodyX) * scale,
    destY: anchorY + (top - groundY) * scale,
    destW: (right - left) * scale, destH: (bottom - top) * scale,
    scale,
  };
}
