// Shared shapes of the CAM engine for files that opt in with `// @ts-check`.
// Describe a field here when a checked module starts to depend on it.

export type Vector2 = [number, number];
export type Vector3 = [number, number, number];

/** A line, or a circular arc when `c` is present. `t` is its start and `s` its signed sweep, in radians. */
export interface PlanarEdge {
  a: number[];
  b: number[];
  c?: number[];
  r?: number;
  t?: number;
  s?: number;
  full?: boolean;
  /** Index of the first edge of a closed entity. */
  ring?: number;
}

/** Parameters of one operation, in millimetres and mm/min. Heights are in model coordinates. */
export interface MachiningParameters {
  operation: string;
  tool: string;
  diameter: number;
  flute: number;
  reach?: number | null;
  feed: number;
  plunge: number;
  rpm: number;
  safe: number;
  step: number;
  depth: number;
  top: number;
  allowance: number;
  resolution: number;
  meshTolerance?: number;
  areaMode?: string;
  assemblyIds?: string[];
  pathControl?: 'continuous' | 'exact';
  [key: string]: unknown;
}

export interface WorkOrigin {
  position: Vector3;
  axes?: Vector3[];
  [key: string]: unknown;
}

/** Result of `generate()`. Every row of `paths` is one continuous cut of the tool tip. */
export interface MachiningResult {
  p: MachiningParameters;
  modelSize: Vector3;
  origin: WorkOrigin;
  paths: Vector3[][];
  pathArcs?: object[][];
  pathEntryHeights?: number[];
  pathRetractHeights?: number[];
  links?: {
    /** Binds shortened transfers to the parameters and rows that proved them. */
    transferProof?: {safe: number; key: string};
    [key: string]: unknown;
  };
  [key: string]: unknown;
}
