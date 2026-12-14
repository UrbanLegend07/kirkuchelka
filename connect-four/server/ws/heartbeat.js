import { ServerMessageType } from '../../shared/protocol.js';

export function runHeartbeat({ registry, messenger, pongTimeoutMs, now = Date.now, logger = console }) {
  for (const player of registry.getOnlinePlayers()) {
    if (now() - player.lastPongAt > pongTimeoutMs) {
      logger.info(`[heartbeat] ${player.playerId} did not answer, closing the connection`);
      player.socket.terminate();
    } else {
      messenger.send(player, ServerMessageType.PING);
    }
  }
}
