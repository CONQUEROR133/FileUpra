// Glyphs printed by the schedule template. Match their shape as well as their width:
// fill colours alone do not identify a shift (for example, both blue and grey can mean 8).
const glyphs = [
  { label: '8', value: 8, rows: ['.###.', '#...#', '#...#', '##.##', '.###.', '#...#', '#...#', '.###.'] },
  { label: '8', value: 8, rows: ['.####.', '##..##', '.#..#.', '.####.', '.####.', '##..#.', '##..#.', '.####.'] },
  { label: '10', value: 10, rows: ['.#....####', '###..##..#', '##...#...#', '.#...#...#', '.##..#...#', '.#...#...#', '.##..##..#', '.#....####'] },
  { label: '10', value: 10, rows: ['.##...####.', '###...#..##', '.##..##..##', '..#..##...#', '..#..##..##', '..#..##..##', '.##...#..#.', '..#...####.'] },
  { label: '10М', value: 10, rows: ['.##...####.##....#', '###..##..#.##...##', '##...#...#.###..##', '.#...#...#.###..##', '.#...#...#.##..#.#', '.##..#...#.##.##.#', '.##..##..#.##.##.#', '.##...###..##.##..'] },
]

function unknown() {
  return { value: null, label: '', confident: false }
}

// Count enclosed white regions at a lighter threshold, where thin strokes are continuous.
// An 8 has two counters; 10 and 10М have one tall counter inside the zero.
/** @param {Uint8Array} ink @param {number} width @param {number} height */
function counters(ink, width, height) {
  const heights = []
  for (let i = 0; i < ink.length; i++) {
    if (ink[i]) continue
    const region = [i]
    ink[i] = 1
    let minY = height, maxY = 0, exterior = false
    for (let j = 0; j < region.length; j++) {
      const pixel = region[j]
      const x = pixel % width, y = Math.floor(pixel / width)
      minY = Math.min(minY, y)
      maxY = Math.max(maxY, y)
      exterior ||= x === 0 || y === 0 || x === width - 1 || y === height - 1
      for (const next of [x > 0 ? pixel - 1 : -1, x + 1 < width ? pixel + 1 : -1, pixel - width, pixel + width]) {
        if (next < 0 || next >= ink.length || ink[next]) continue
        ink[next] = 1
        region.push(next)
      }
    }
    if (!exterior) heights.push(maxY - minY + 1)
  }
  return heights
}

/** @param {Uint8Array} mask @param {number} stride @param {{left:number,right:number,top:number,bottom:number}} box @param {string[]} rows */
function matchError(mask, stride, box, rows) {
  const width = rows[0].length
  const height = rows.length
  const rowCount = box.bottom - box.top + 1
  const columnCount = box.right - box.left + 1
  let distance = 0
  // Integrate over each reference pixel so JPEG antialiasing and fractional scaling
  // contribute proportionally instead of moving a whole digit stroke.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0
      for (let sy = 0; sy < 3; sy++) {
        const row = box.top + Math.floor((y + (sy + 0.5) / 3) * rowCount / height)
        for (let sx = 0; sx < 3; sx++) {
          const col = box.left + Math.floor((x + (sx + 0.5) / 3) * columnCount / width)
          sum += mask[row * stride + col]
        }
      }
      distance += Math.abs((rows[y][x] === '#' ? 1 : 0) - sum / 9)
    }
  }
  return distance / (width * height)
}

/** @param {Pick<ImageData,'data'|'width'|'height'>} image @param {{x:number,y:number,width:number,height:number}} bounds */
export function readScheduleShift(image, bounds) {
  const { x, y, width, height } = bounds
  if (width < 4 || height < 5 || x < 0 || y < 0 || x + width > image.width || y + height > image.height) return unknown()
  /** @type {number[][]} */
  const channels = [[], [], []]
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const offset = ((y + row) * image.width + x + col) * 4
      for (let i = 0; i < 3; i++) channels[i].push(image.data[offset + i])
    }
  }
  const background = channels.map(values => [...values].sort((a, b) => a - b)[Math.floor(values.length * 0.7)])
  const mask = new Uint8Array(width * height)
  const strokeMask = new Uint8Array(mask.length)
  const padX = Math.max(1, Math.round(width * 0.045))
  const padY = Math.max(1, Math.round(height * 0.1))
  const box = { left: width, top: height, right: -1, bottom: -1 }
  const rowInk = new Uint32Array(height)
  let ink = 0
  let redInk = 0
  let faint = 0
  for (let row = padY; row < height - padY; row++) {
    for (let col = padX; col < width - padX; col++) {
      const pixel = row * width + col
      let contrast = 0
      for (let c = 0; c < 3; c++) contrast = Math.max(contrast, (background[c] - channels[c][pixel]) / Math.max(background[c], 60))
      if (contrast > 0.23) faint++
      if (contrast > 0.3) strokeMask[pixel] = 1
      if (contrast < 0.43) continue
      mask[pixel] = 1
      rowInk[row]++
      ink++
      if (channels[0][pixel] - Math.max(channels[1][pixel], channels[2][pixel]) > 25) redInk++
      box.left = Math.min(box.left, col)
      box.right = Math.max(box.right, col)
      box.top = Math.min(box.top, row)
      box.bottom = Math.max(box.bottom, row)
    }
  }
  if (!ink) {
    if (faint > width * height * 0.015 || Math.min(...background) < 225) return unknown()
    return { value: '', label: '', confident: true }
  }
  const inkWidth = box.right - box.left + 1
  if (inkWidth > 3 && rowInk[box.top] <= inkWidth * 0.21) box.top++
  if (inkWidth > 3 && rowInk[box.bottom] <= inkWidth * 0.21) box.bottom--
  const inkHeight = box.bottom - box.top + 1
  const ratio = (box.right - box.left + 1) / inkHeight
  if (inkHeight < height * 0.28 || inkHeight > height * 0.85) return unknown()
  if (ratio < 0.55 && redInk > ink * 0.65 && Math.min(...background) > 200) {
    return { value: '!', label: '!', confident: true }
  }

  const holes = counters(strokeMask, width, height)
  for (const glyph of glyphs) {
    if (glyph.value === 8 ? holes.length !== 2 : holes.length !== 1 || holes[0] < inkHeight * 0.45) continue
    const aspect = ratio / (glyph.rows[0].length / glyph.rows.length)
    if (aspect < 0.72 || aspect > 1.33 || matchError(mask, width, box, glyph.rows) > 0.36) continue
    return { value: glyph.value, label: glyph.label, confident: true }
  }
  return unknown()
}
