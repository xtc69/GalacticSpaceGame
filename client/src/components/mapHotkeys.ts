export type MapHotkeyAction =
  | "panUp" | "panDown" | "panLeft" | "panRight"
  | "rotateLeft" | "rotateRight" | "zoomIn" | "zoomOut"
  | "selectShip1" | "selectShip2" | "selectShip3" | "selectShip4"
  | "target" | "warp" | "fire"
  | "systemFlight" | "systemMining" | "systemCargo" | "systemInventory" | "systemDesign";

export type MapHotkeys = Record<MapHotkeyAction, string>;

export const DEFAULT_MAP_HOTKEYS: MapHotkeys = {
  panUp: "ArrowUp",
  panDown: "ArrowDown",
  panLeft: "ArrowLeft",
  panRight: "ArrowRight",
  rotateLeft: "A",
  rotateRight: "D",
  zoomIn: "+",
  zoomOut: "-",
  selectShip1: "1",
  selectShip2: "2",
  selectShip3: "3",
  selectShip4: "4",
  target: "T",
  warp: "W",
  fire: "Space",
  systemFlight: "F1",
  systemMining: "F2",
  systemCargo: "F3",
  systemInventory: "F4",
  systemDesign: "F5",
};
