const colors = ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#9b59b6', '#e67e22', '#1abc9c', '#34495e', '#ecf0f1', '#95a5a6'];

let ws;
let myColor = null;
let boardMapping = null;
let gameState = null;
let originalBoardWidth = 1359;
let originalBoardHeight = 1652;

const setupScreen = document.getElementById('setup-screen');
const gameScreen = document.getElementById('game-screen');
const colorPicker = document.getElementById('color-picker');
const joinBtn = document.getElementById('join-btn');
const errorMsg = document.getElementById('setup-error');
const rollBtn = document.getElementById('roll-btn');
const capsLayer = document.getElementById('caps-layer');
const boardImg = document.getElementById('board-img');

async function init() {
    // Load board mapping
    const res = await fetch('board.json');
    boardMapping = await res.json();

    // Render color picker
    colors.forEach(color => {
        const div = document.createElement('div');
        div.className = 'color-swatch';
        div.style.backgroundColor = color;
        div.dataset.color = color;
        div.addEventListener('click', () => {
            if (div.classList.contains('disabled')) return;
            document.querySelectorAll('.color-swatch').forEach(el => el.classList.remove('selected'));
            div.classList.add('selected');
            myColor = color;
        });
        colorPicker.appendChild(div);
    });

    joinBtn.addEventListener('click', joinGame);
    rollBtn.addEventListener('click', rollGavvalu);
    document.getElementById('play-again-btn').addEventListener('click', () => {
        ws.send(JSON.stringify({ type: 'reset' }));
        document.getElementById('winner-modal').classList.remove('active');
    });

    // Auto resize handling
    window.addEventListener('resize', renderBoard);
    boardImg.onload = renderBoard;
}

function connectWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    // Using a default room id "main" for simplicity
    ws = new WebSocket(`${protocol}//${window.location.host}/ws/main`);

    ws.onopen = () => {
        const name = document.getElementById('player-name').value.trim();
        ws.send(JSON.stringify({ type: 'join', name, color: myColor }));
    };

    ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        if (data.type === 'error') {
            errorMsg.textContent = data.message;
            ws.close();
        } else if (data.type === 'state') {
            gameState = data.state;
            if (setupScreen.classList.contains('active')) {
                setupScreen.classList.remove('active');
                gameScreen.classList.add('active');
            }
            updateUI();
        } else if (data.type === 'rollAnim') {
            const diceResult = document.getElementById('dice-result');
            diceResult.textContent = `Rolled: ${data.roll}`;
            diceResult.style.animation = 'none';
            diceResult.offsetHeight; /* trigger reflow */
            diceResult.style.animation = 'bounce 0.5s';
        }
    };

    ws.onclose = () => {
        console.log("WebSocket closed");
    };
}

function joinGame() {
    if (!myColor) {
        errorMsg.textContent = "Please select a color.";
        return;
    }
    errorMsg.textContent = "";
    connectWebSocket();
}

function rollGavvalu() {
    ws.send(JSON.stringify({ type: 'roll' }));
    rollBtn.disabled = true;
}

function updateUI() {
    if (!gameState) return;

    // Update Player List
    const playerList = document.getElementById('player-list');
    playerList.innerHTML = '';

    // Update color picker in case we are still in lobby
    const takenColors = gameState.players.map(p => p.color);
    document.querySelectorAll('.color-swatch').forEach(el => {
        if (takenColors.includes(el.dataset.color) && el.dataset.color !== myColor) {
            el.classList.add('disabled');
        } else {
            el.classList.remove('disabled');
        }
    });

    gameState.players.forEach((player, index) => {
        const li = document.createElement('li');
        if (index === gameState.currentPlayerIndex) li.classList.add('active');

        const dot = document.createElement('div');
        dot.className = 'player-color-dot';
        dot.style.backgroundColor = player.color;

        li.appendChild(dot);
        li.appendChild(document.createTextNode(`${player.name} (Pos: ${player.position}) ${player.eightCount > 0 ? '[8s: ' + player.eightCount + ']' : ''}`));
        playerList.appendChild(li);

        // Check if it's my turn
        if (player.color === myColor && index === gameState.currentPlayerIndex && !gameState.winner) {
            rollBtn.disabled = false;
        } else if (player.color === myColor) {
            rollBtn.disabled = true;
        }
    });

    // Logs
    const logList = document.getElementById('log-list');
    logList.innerHTML = '';
    [...gameState.logs].reverse().forEach(log => {
        const li = document.createElement('li');
        li.textContent = log;
        logList.appendChild(li);
    });

    // Winner
    if (gameState.winner) {
        document.getElementById('winner-modal').classList.add('active');
        document.getElementById('winner-text').textContent = `${gameState.winner} Wins!`;
    } else {
        document.getElementById('winner-modal').classList.remove('active');
    }

    renderBoard();
}

function renderBoard() {
    if (!gameState || !boardMapping) return;

    capsLayer.innerHTML = '';

    // Calculate scaling factors
    const displayedWidth = boardImg.clientWidth;
    const displayedHeight = boardImg.clientHeight;

    // Fallback if image isn't loaded yet
    if (displayedWidth === 0) return;

    const scaleX = displayedWidth / originalBoardWidth;
    const scaleY = displayedHeight / originalBoardHeight;

    gameState.players.forEach((player, index) => {
        if (player.position === 0) return; // not on board yet

        const posObj = boardMapping.squares[player.position];
        if (!posObj) return; // Just in case

        // Create cap element
        const cap = document.createElement('div');
        cap.className = 'player-cap';
        if (index === gameState.currentPlayerIndex) cap.classList.add('current-turn');
        cap.style.backgroundColor = player.color;

        // Apply coordinates with scaling
        const scaledX = posObj.x * scaleX;
        const scaledY = posObj.y * scaleY;

        // Offset slightly based on player index to prevent exact overlapping
        const offsetX = (index % 3 - 1) * 5;
        const offsetY = (Math.floor(index / 3) - 1) * 5;

        cap.style.left = `${scaledX + offsetX}px`;
        cap.style.top = `${scaledY + offsetY}px`;

        capsLayer.appendChild(cap);
    });
}

init();
