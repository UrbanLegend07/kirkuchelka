import { ClientMessageType, ServerMessageType, ProtocolErrorCode, createMessage } from '/shared/protocol.js';

const RECONNECT_TOKEN_STORAGE_KEY = 'connectFour.reconnectToken';
const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000];

export const ConnectionStatus = Object.freeze({
  DISCONNECTED: 'DISCONNECTED',
  CONNECTING: 'CONNECTING',
  CONNECTED: 'CONNECTED',
  RECONNECTING: 'RECONNECTING',
});

export class GameConnection {
  constructor(serverUrl, { onMessage, onStatusChange }) {
    this.serverUrl = serverUrl;
    this.onMessage = onMessage;
    this.onStatusChange = onStatusChange;

    this.socket = null;
    this.playerName = null;
    this.failedReconnectAttempts = 0;
    this.reconnectTimerId = null;
    this.shouldStayConnected = false;
  }

  hasSavedSession() {
    return readStoredToken() !== null;
  }

  connectWithName(playerName) {
    this.playerName = playerName;
    clearStoredToken();
    this.openSocket();
  }

  connectWithSavedSession() {
    this.openSocket();
  }

  disconnectAndForgetSession() {
    this.shouldStayConnected = false;
    clearTimeout(this.reconnectTimerId);
    clearStoredToken();
    this.socket?.close();
    this.setStatus(ConnectionStatus.DISCONNECTED);
  }

  send(type, payload = {}) {
    if (this.socket?.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.socket.send(createMessage(type, payload));
    return true;
  }

  openSocket() {
    this.shouldStayConnected = true;
    const isReconnect = this.failedReconnectAttempts > 0;
    this.setStatus(isReconnect ? ConnectionStatus.RECONNECTING : ConnectionStatus.CONNECTING);

    const previousSocket = this.socket;
    clearTimeout(this.reconnectTimerId);

    const newSocket = new WebSocket(this.serverUrl);
    this.socket = newSocket;
    previousSocket?.close();

    const isCurrentSocket = () => this.socket === newSocket;
    newSocket.addEventListener('open', () => isCurrentSocket() && this.handleOpen());
    newSocket.addEventListener('message', (event) => isCurrentSocket() && this.handleRawMessage(event.data));
    newSocket.addEventListener('close', () => isCurrentSocket() && this.handleClose());
  }

  handleOpen() {
    const storedToken = readStoredToken();
    if (storedToken) {
      this.send(ClientMessageType.AUTH, { reconnectToken: storedToken });
    } else {
      this.send(ClientMessageType.AUTH, { name: this.playerName });
    }
  }

  handleRawMessage(rawText) {
    let message;
    try {
      message = JSON.parse(rawText);
    } catch {
      console.warn('Ignoring a message that is not JSON:', rawText);
      return;
    }
    const type = message.type;
    const payload = message.payload ?? {};

    if (type === ServerMessageType.PING) {
      this.send(ClientMessageType.PONG);
      return;
    }

    if (type === ServerMessageType.AUTH_OK) {
      storeToken(payload.reconnectToken);
      this.playerName = payload.name;
      this.failedReconnectAttempts = 0;
      this.setStatus(ConnectionStatus.CONNECTED);
    }

    if (type === ServerMessageType.ERROR && payload.relatesTo === ClientMessageType.AUTH) {
      if (payload.code === ProtocolErrorCode.INVALID_RECONNECT_TOKEN) {
        clearStoredToken();
      }
      this.shouldStayConnected = false;
      this.failedReconnectAttempts = 0;
      this.socket.close();
    }

    this.onMessage(type, payload);
  }

  handleClose() {
    if (!this.shouldStayConnected) {
      this.setStatus(ConnectionStatus.DISCONNECTED);
      return;
    }
    const delayIndex = Math.min(this.failedReconnectAttempts, RECONNECT_DELAYS_MS.length - 1);
    const delayMs = RECONNECT_DELAYS_MS[delayIndex];
    this.failedReconnectAttempts++;
    this.setStatus(ConnectionStatus.RECONNECTING);
    this.reconnectTimerId = setTimeout(() => this.openSocket(), delayMs);
  }

  setStatus(status) {
    this.status = status;
    this.onStatusChange(status);
  }
}

function readStoredToken() {
  try {
    return localStorage.getItem(RECONNECT_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeToken(token) {
  try {
    localStorage.setItem(RECONNECT_TOKEN_STORAGE_KEY, token);
  } catch {
  }
}

function clearStoredToken() {
  try {
    localStorage.removeItem(RECONNECT_TOKEN_STORAGE_KEY);
  } catch {
  }
}
