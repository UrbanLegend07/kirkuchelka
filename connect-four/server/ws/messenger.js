import { WebSocket } from 'ws';
import { ServerMessageType, createMessage } from '../../shared/protocol.js';

export class Messenger {
  send(player, type, payload) {
    this.sendToSocket(player?.socket, type, payload);
  }

  sendToSocket(socket, type, payload) {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(createMessage(type, payload));
    }
  }

  sendError(socket, { code, message }, relatesTo = null) {
    this.sendToSocket(socket, ServerMessageType.ERROR, { code, message, relatesTo });
  }

  broadcast(players, type, payload) {
    players.forEach((player) => this.send(player, type, payload));
  }
}
