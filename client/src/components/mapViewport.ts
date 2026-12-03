export interface MapViewport {
  zoom: number;
  x: number;
  y: number;
}

export const DEFAULT_MAP_VIEWPORT: MapViewport = { zoom: 1, x: 0, y: 0 };
export const GALAXY_MIN_ZOOM = 0.5;
export const GALAXY_MAP_HALF_EXTENT = 100;
export const MAX_ZOOM = 5;

function clampOffset(value: number, zoom: number, halfExtent: number): number {
  const limit = zoom * halfExtent;
  return Math.max(-limit, Math.min(limit, value));
}

export function zoomMap(view: MapViewport, factor: number, anchorX = 50, anchorY = 50, minZoom = 1, halfExtent = 50): MapViewport {
  const zoom = Math.max(minZoom, Math.min(MAX_ZOOM, view.zoom * factor));
  const ratio = zoom / view.zoom;
  return {
    zoom,
    x: clampOffset(anchorX - 50 - (anchorX - 50 - view.x) * ratio, zoom, halfExtent),
    y: clampOffset(anchorY - 50 - (anchorY - 50 - view.y) * ratio, zoom, halfExtent),
  };
}

export function panMap(view: MapViewport, dx: number, dy: number, halfExtent = 50): MapViewport {
  return {
    ...view,
    x: clampOffset(view.x + dx, view.zoom, halfExtent),
    y: clampOffset(view.y + dy, view.zoom, halfExtent),
  };
}

export function mapPosition(value: number, zoom: number, offset: number): number {
  return 50 + (value - 50) * zoom + offset;
}

export function centerMapOn(view: MapViewport, x: number, y: number, minZoom: number, halfExtent = 50): MapViewport {
  const zoom = Math.max(view.zoom, minZoom);
  return {
    zoom,
    x: clampOffset(-(x - 50) * zoom, zoom, halfExtent),
    y: clampOffset(-(y - 50) * zoom, zoom, halfExtent),
  };
}
