import boardData from '../public/board.json';

export interface Env {
  GAME_ROOM: DurableObjectNamespace;
}

interface Player {
  id: string;
  name: string;
  color: string;
  position: number;
  eightCount: number;
}

interface GameState {
  players: Player[];
  currentPlayerIndex: number;
  logs: string[];
  winner: string | null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/ws/')) {
      const parts = url.pathname.split('/');
      const roomId = parts[2];
      if (!roomId) return new Response("Missing room ID", { status: 400 });

      const id = env.GAME_ROOM.idFromName(roomId);
      const room = env.GAME_ROOM.get(id);
      return room.fetch(request);
    }
    return new Response("Not Found", { status: 404 });
  }
};

export class GameRoom {
  state: DurableObjectState;
  sessions: Map<WebSocket, string>;
  gameState: GameState;

  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.sessions = new Map();
    this.gameState = {
      players: [],
      currentPlayerIndex: 0,
      logs: [],
      winner: null
    };

    this.state.blockConcurrencyWhile(async () => {
      const stored = await this.state.storage.get<GameState>("gameState");
      if (stored) this.gameState = stored;
    });
  }


  async fetch(request: Request) {
    const upgradeHeader = request.headers.get("Upgrade");
    if (!upgradeHeader || upgradeHeader !== "websocket") {
      return new Response("Expected Upgrade: websocket", { status: 426 });
    }

    const webSocketPair = new WebSocketPair();
    const [client, server] = Object.values(webSocketPair);

    this.state.acceptWebSocket(server);

    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    try {
      const data = JSON.parse(message as string);

      switch (data.type) {
        case 'join':
          this.handleJoin(ws, data);
          break;
        case 'roll':
          this.handleRoll(ws);
          break;
        case 'reset':
          this.handleReset();
          break;
      }
    } catch (err) {
      console.error(err);
    }
  }

  webSocketClose(ws: WebSocket, code: number, reason: string, wasClean: boolean) {
    const attachment = ws.deserializeAttachment();
    if (attachment && attachment.playerId) {
      const playerId = attachment.playerId;
      // Remove player
      this.gameState.players = this.gameState.players.filter(p => p.id !== playerId);
      this.addLog(`A player disconnected.`);

      if (this.gameState.currentPlayerIndex >= this.gameState.players.length) {
         this.gameState.currentPlayerIndex = 0;
      }
      this.saveAndBroadcast();
    }
  }

  handleJoin(ws: WebSocket, data: any) {
    if (this.gameState.players.length >= 10) {
      ws.send(JSON.stringify({ type: 'error', message: 'Room is full (max 10 players)' }));
      return;
    }

    const { name, color } = data;
    if (this.gameState.players.some(p => p.color === color)) {
      ws.send(JSON.stringify({ type: 'error', message: 'Color already taken' }));
      return;
    }

    const playerId = crypto.randomUUID();
    ws.serializeAttachment({ playerId });

    this.gameState.players.push({
      id: playerId,
      name: name || `Player ${this.gameState.players.length + 1}`,
      color,
      position: 0,
      eightCount: 0
    });

    this.addLog(`${name} joined the game.`);
    this.saveAndBroadcast();
  }

  handleRoll(ws: WebSocket) {
    if (this.gameState.winner) return;

    const attachment = ws.deserializeAttachment();
    const playerId = attachment ? attachment.playerId : null;

    if (!playerId) return;

    const currentPlayer = this.gameState.players[this.gameState.currentPlayerIndex];

    if (playerId !== currentPlayer.id) {
      ws.send(JSON.stringify({ type: 'error', message: 'Not your turn' }));
      return;
    }

    const possibleRolls = [1, 2, 3, 4, 8];
    const roll = possibleRolls[Math.floor(Math.random() * possibleRolls.length)];

    this.addLog(`${currentPlayer.name} rolled a ${roll}`);

    let extraTurn = false;

    if (roll === 8) {
      currentPlayer.eightCount++;
      if (currentPlayer.eightCount === 3) {
        this.addLog(`${currentPlayer.name} rolled three 8s and is reset to 0!`);
        currentPlayer.position = 0;
        currentPlayer.eightCount = 0;
        this.nextTurn();
        this.saveAndBroadcast();
        return;
      }
    } else {
      currentPlayer.eightCount = 0;
    }

    let nextPos = currentPlayer.position + roll;

    if (nextPos > 138) {
      const overshoot = nextPos - 138;
      nextPos = 138 - overshoot;
      this.addLog(`${currentPlayer.name} overshot 138 and bounced back to ${nextPos}`);
    }

    currentPlayer.position = nextPos;

    const snakes = boardData.snakes as Record<string, number>;
    const ladders = boardData.ladders as Record<string, number>;

    if (ladders[String(currentPlayer.position)]) {
      const to = ladders[String(currentPlayer.position)];
      this.addLog(`${currentPlayer.name} climbed a ladder from ${currentPlayer.position} to ${to}`);
      currentPlayer.position = to;
    } else if (snakes[String(currentPlayer.position)]) {
      const to = snakes[String(currentPlayer.position)];
      this.addLog(`${currentPlayer.name} got bitten by a snake at ${currentPlayer.position} and slid to ${to}`);
      currentPlayer.position = to;
    }

    if (currentPlayer.position === 138) {
      this.gameState.winner = currentPlayer.name;
      this.addLog(`🎉 ${currentPlayer.name} reached Lord Vishnu and won the game!`);
    } else {
      if (roll === 4 || roll === 8) {
        this.addLog(`${currentPlayer.name} gets an extra turn!`);
        extraTurn = true;
      }
    }

    if (!extraTurn && !this.gameState.winner) {
      this.nextTurn();
    }

    this.broadcastRoll(currentPlayer.id, roll);
    this.saveAndBroadcast();
  }

  nextTurn() {
    if (this.gameState.players.length > 0) {
      this.gameState.currentPlayerIndex = (this.gameState.currentPlayerIndex + 1) % this.gameState.players.length;
    }
  }

  handleReset() {
    this.gameState = {
      players: [],
      currentPlayerIndex: 0,
      logs: ["Game reset."],
      winner: null
    };
    // Let's disconnect all existing websockets so they have to rejoin
    for (const ws of this.state.getWebSockets()) {
      ws.close();
    }
    this.saveAndBroadcast();
  }

  addLog(msg: string) {
    this.gameState.logs.push(msg);
    if (this.gameState.logs.length > 50) this.gameState.logs.shift();
  }

  async saveAndBroadcast() {
    await this.state.storage.put("gameState", this.gameState);
    const msg = JSON.stringify({ type: 'state', state: this.gameState });
    for (const ws of this.state.getWebSockets()) {
      ws.send(msg);
    }
  }

  broadcastRoll(playerId: string, roll: number) {
    const msg = JSON.stringify({ type: 'rollAnim', playerId, roll });
    for (const ws of this.state.getWebSockets()) {
      ws.send(msg);
    }
  }

}
