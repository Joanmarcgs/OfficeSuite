export type PageSizeName = 'Letter' | 'Legal' | 'Tabloid' | 'A3' | 'A4' | 'A5'
export type Orientation = 'portrait' | 'landscape'

export interface Margins {
  top: number
  right: number
  bottom: number
  left: number
}

export interface PageSettings {
  pageSize: PageSizeName
  orientation: Orientation
  margins: Margins
}

// Dimensions in inches, portrait orientation (width x height).
export const PAGE_SIZES: Record<PageSizeName, { width: number; height: number }> = {
  Letter: { width: 8.5, height: 11 },
  Legal: { width: 8.5, height: 14 },
  Tabloid: { width: 11, height: 17 },
  A3: { width: 11.69, height: 16.54 },
  A4: { width: 8.27, height: 11.69 },
  A5: { width: 5.83, height: 8.27 },
}

// Sizes that conventionally use centimeters for on-screen rulers/margins.
const METRIC_SIZES: ReadonlySet<PageSizeName> = new Set(['A3', 'A4', 'A5'])

export function rulerUnit(pageSize: PageSizeName): 'in' | 'cm' {
  return METRIC_SIZES.has(pageSize) ? 'cm' : 'in'
}

export const PX_PER_INCH = 96
export const CM_PER_INCH = 2.54

export function inchesToPx(inches: number): number {
  return inches * PX_PER_INCH
}

export function pxToInches(px: number): number {
  return px / PX_PER_INCH
}

export function inchesToCm(inches: number): number {
  return inches * CM_PER_INCH
}

export function cmToInches(cm: number): number {
  return cm / CM_PER_INCH
}

export const DEFAULT_MARGINS: Margins = { top: 1, right: 1, bottom: 1, left: 1 }

export const DEFAULT_PAGE_SETTINGS: PageSettings = {
  pageSize: 'A4',
  orientation: 'portrait',
  margins: DEFAULT_MARGINS,
}

export function pageDimensionsIn(settings: Pick<PageSettings, 'pageSize' | 'orientation'>): {
  width: number
  height: number
} {
  const { width, height } = PAGE_SIZES[settings.pageSize]
  return settings.orientation === 'landscape' ? { width: height, height: width } : { width, height }
}

// Find the closest standard page size (within tolerance) for a width/height
// read back from a docx's sectPr — different producers round slightly
// differently (e.g. 11.69in vs 11.693in for A4), so exact equality is unsafe.
export function matchPageSize(widthIn: number, heightIn: number): { pageSize: PageSizeName; orientation: Orientation } {
  const TOLERANCE = 0.05
  for (const name of Object.keys(PAGE_SIZES) as PageSizeName[]) {
    const { width, height } = PAGE_SIZES[name]
    if (Math.abs(widthIn - width) < TOLERANCE && Math.abs(heightIn - height) < TOLERANCE) {
      return { pageSize: name, orientation: 'portrait' }
    }
    if (Math.abs(widthIn - height) < TOLERANCE && Math.abs(heightIn - width) < TOLERANCE) {
      return { pageSize: name, orientation: 'landscape' }
    }
  }
  return { pageSize: 'Letter', orientation: widthIn > heightIn ? 'landscape' : 'portrait' }
}
