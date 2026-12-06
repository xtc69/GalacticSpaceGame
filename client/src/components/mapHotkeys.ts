export type MapHotkeyAction =
  | "panUp" | "panDown" | "panLeft" | "panRight"
  | "rotateLeft" | "rotateRight" | "zoomIn" | "zoomOut"
  | "selectShip1" | "selectShip2" | "selectShip3" | "selectShip4"
  | "target" | "warp" | "fire"
  | "systemFlight" | "systemMining" | "miningLaser" | "systemForge" | "systemArchive" | "systemTrade"
  | "toggleFleet" | "toggleScanner" | "inventory";

export type MapHotkeys = Record<MapHotkeyAction, string>;
export type HotbarAction = "fleet" | "scanner" | "ship" | "mine" | "laser" | "inventory";

export const HOTBAR_ITEMS: Array<{
  id: HotbarAction;
  label: string;
  shortcut: MapHotkeyAction;
}> = [
  { id: "fleet", label: "Fleet", shortcut: "toggleFleet" },
  { id: "scanner", label: "Scan", shortcut: "toggleScanner" },
  { id: "ship", label: "Ship", shortcut: "selectShip1" },
  { id: "mine", label: "Mine", shortcut: "systemMining" },
  { id: "laser", label: "Laser", shortcut: "miningLaser" },
  { id: "inventory", label: "Inventory", shortcut: "inventory" },
];

export const DEFAULT_HOTBAR_ORDER: HotbarAction[] = HOTBAR_ITEMS.map(({ id }) => id);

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
  miningLaser: "L",
  systemForge: "F3",
  systemArchive: "F4",
  systemTrade: "F5",
  toggleFleet: "F",
  toggleScanner: "S",
  inventory: "I",
};
