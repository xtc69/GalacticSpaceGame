export function createPresence() {
  const connections = new Map();

  return {
    connect(playerId) {
      connections.set(playerId, (connections.get(playerId) ?? 0) + 1);
      return connections.size;
    },
    disconnect(playerId) {
      const count = connections.get(playerId);
      if (count === undefined) throw new Error("Cannot disconnect an unknown player");
      if (count === 1) connections.delete(playerId);
      else connections.set(playerId, count - 1);
      return connections.size;
    },
    get count() {
      return connections.size;
    },
  };
}
