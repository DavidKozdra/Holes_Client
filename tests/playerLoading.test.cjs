const test = require('node:test');
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { createGameContext } = require('./helpers/gameContext.cjs');

function setup() {
    const game = createGameContext({ files: [
        'classes/flightPath.js', 'classes/projectiles.js', 'classes/statblock.js',
        'classes/items.js', 'classes/invblock.js', 'classes/player.js', 'socket.js',
    ] });
    const { context: c } = game;
    const timers = new Map();
    let timerId = 0;
    const listeners = {};
    const udpHandlers = {};
    c.udpTransport = { on: (event, callback) => { udpHandlers[event] = callback; }, isReady: () => false };
    c.updatePlayerCount = () => {};
    c.setTimeout = callback => { timers.set(++timerId, callback); return timerId; };
    c.clearTimeout = id => timers.delete(id);
    c.localStorage = { getItem: () => null, setItem() {} };
    c.document = { getElementById: () => ({ style: {} }) };
    c.addEventListener = (event, callback) => { listeners[event] = callback; };
    c.alert = message => game.events.push({ event: 'alert', message });
    c.socket.connected = true;
    c.socket.id = 'test-player';
    c.socket.disconnect = () => { c.socket.connected = false; };
    c.socket.emit = (event, data, ack) => game.events.push({ event, data, ack });
    c.tutorialDiv = { show() {}, hide() {} };
    c.testMap.getChunk = (x, y) => {
        game.events.push({ event: 'get_chunk', data: `${x},${y}`, level: c.curPlayer.statBlock.level });
    };
    game.load('mainMenu.js');
    game.load('devFunctions.js');
    game.run(`
        socketSetup();
        selectedServer = { ip: 'test' };
        raceSelected = nameEntered = true;
        curID = 'test-player'; curRace = 2;
        gameState = 'race_selection';
        nameInput = { value: () => 'Veteran' };
        goButton = { attribute() {}, removeAttribute() {}, html() {} };
        hideMainMenuUI = hideRaceSelect = () => {};
    `);
    return { ...game, timers, listeners, udpHandlers };
}

function savedCharacter() {
    return {
        hasOldItems: true, name: 'Veteran', race: 0, color: 3,
        pos: { x: 16200, y: -7800 }, teamId: 'team1', maxDirtInv: 1500,
        statBlock: { race: 0, level: 10000, xp: 789, stats: { hp: 1234, mhp: 100110, attack: 50000 } },
        invBlock: { items: {
            'Old Wand': { amount: 2, durability: 17, maxDurability: 30 },
            'Basic Sword': { amount: 4, durability: 40 }, Rock: 50000,
        }, hotbar: ['', '', '', '', '', '', '', '', '', 'Basic Sword'], selectedHotBar: 9,
        equiped: {}, movesSlots: [null, 'dash', null, null, null, null, null, null, null, 'meditate'] },
    };
}

test('join restores the character before requesting chunks or allowing gameplay', () => {
    const g = setup();
    g.run('startGame(); startGame();');
    assert.equal(g.events.filter(e => e.event === 'new_player').length, 1);
    assert.equal(g.events.filter(e => e.event === 'get_chunk').length, 0);
    assert.equal(g.run('playerJoined'), false);
    assert.equal(g.run('gameState'), 'race_selection');
    assert.equal(g.context.curPlayer, null);
    const ack = g.events.find(e => e.event === 'new_player').ack;
    g.context.mouseIsPressed = true;
    ack({ ok: true, isReturning: true, playerSnapshot: savedCharacter() });
    assert.equal(g.context.mouseIsPressed, false);
    assert.equal(g.run('playerJoined'), true);
    assert.equal(g.run('gameState'), 'playing');
    assert.equal(g.run('joinInProgress'), false);
    assert.equal(g.context.curPlayer.race, 0);
    assert.equal(g.context.curPlayer.statBlock.stats.hp, 1234);
    assert.equal(g.context.curPlayer.statBlock.stats.attack, 50000);
    assert.equal(g.context.curPlayer.statBlock.xp, 789);
    assert.equal(g.context.curPlayer.statBlock.xpNeeded, 200060002);
    assert.equal(g.context.curPlayer.statBlock.stats.mmp, 10099);
    assert.equal(g.context.curPlayer.maxDirtInv, 1500);
    assert.equal(g.context.curPlayer.movesSlots[9], 'meditate');
    assert.equal(g.context.curPlayer.invBlock.hotbar.length, 10);
    assert.equal(g.context.curPlayer.invBlock.hotbar[9], 'Basic Sword');
    assert.equal(g.context.curPlayer.invBlock.selectedHotBar, 9);
    assert.equal(g.context.curPlayer.invBlock.items['Old Wand'].amount, 2);
    assert.equal(g.context.curPlayer.invBlock.items['Old Wand'].durability, 17);
    assert.equal(typeof g.context.curPlayer.invBlock.items['Basic Sword'].use, 'function');
    const chunks = g.events.filter(e => e.event === 'get_chunk');
    assert.equal(chunks.length, 9);
    assert.equal(chunks[0].data, '10,-5');
    assert.ok(chunks.every(e => e.level === 10000));
    assert.equal(g.events.filter(e => e.event === 'request_my_items').length, 0);
    g.run('eventQueue.flushNow()');
    const digs = g.events.filter(e => e.event === 'update_nodes');
    assert.equal(digs[0].data.pos.x, 16200);
    // A delayed/duplicate legacy response cannot duplicate items or move us back.
    g.handlers.receive_my_items(savedCharacter());
    ack({ ok: true, playerSnapshot: savedCharacter() });
    assert.equal(g.context.curPlayer.invBlock.items['Basic Sword'].amount, 4);
    assert.equal(g.events.filter(e => e.event === 'get_chunk').length, 9);
    assert.equal(g.events.filter(e => e.event === 'update_player').length, 0);
});

test('an older server response is awaited without sending placeholder state', () => {
    const g = setup();
    g.run('startGame()');
    g.events.find(e => e.event === 'new_player').ack({ ok: true, isReturning: true });
    assert.equal(g.run('playerJoined'), false);
    assert.equal(g.context.curPlayer, null);
    assert.equal(g.events.filter(e => e.event === 'get_chunk').length, 0);
    g.listeners.beforeunload();
    assert.equal(g.events.filter(e => e.event === 'save_player_state').length, 0);
    g.handlers.receive_my_items(savedCharacter());
    assert.equal(g.run('gameState'), 'playing');
    assert.equal(g.context.curPlayer.statBlock.level, 10000);
});

test('new players receive the starter kit exactly once', () => {
    const g = setup();
    g.run('startGame()');
    const ack = g.events.find(e => e.event === 'new_player').ack;
    ack({ ok: true, playerSnapshot: { hasOldItems: false } });
    ack({ ok: true, playerSnapshot: { hasOldItems: false } });
    g.handlers.receive_my_items({ hasOldItems: false });
    assert.equal(g.context.curPlayer.invBlock.items['Basic Sword'].amount, 1);
    assert.equal(g.context.curPlayer.movesSlots[0], 'forceField');
});

test('timed-out loads stop cleanly and ignore late acknowledgements', () => {
    const g = setup();
    g.run('startGame()');
    const ack = g.events.find(e => e.event === 'new_player').ack;
    [...g.timers.values()].at(-1)();
    ack({ ok: true, playerSnapshot: savedCharacter() });
    assert.equal(g.run('joinInProgress'), false);
    assert.equal(g.run('playerJoined'), false);
    assert.equal(g.context.socket.connected, false);
    assert.equal(g.events.filter(e => e.event === 'get_chunk').length, 0);
});

test('snapshot replay replaces inventory, preserves level and recovers legacy race 0', () => {
    const g = setup();
    g.run('curPlayer = new Player(0, 0, undefined, "test", 0, 2, "Veteran")');
    const snap = savedCharacter();
    snap.race = null;
    g.context.snapshot = snap;
    g.run('applyPlayerSnapshot(snapshot); applyPlayerSnapshot(snapshot);');
    assert.equal(g.context.curPlayer.race, 0);
    assert.equal(g.context.curPlayer.invBlock.items['Basic Sword'].amount, 4);
    assert.equal(g.context.curPlayer.invBlock.items.Rock.amount, 50000);
    assert.equal(g.context.curPlayer.statBlock.level, 10000);
    assert.equal(g.events.length, 0);
});

test('enemy initialization is bounded even at very high levels and matches level growth', () => {
    const g = setup();
    g.load('classes/objects.js');
    g.context.Brain = class { giveBody(body) { this.obj = body; } };
    const start = performance.now();
    // The old per-level loop cannot complete this fixture within the VM timeout.
    const vm = require('node:vm');
    vm.runInContext(`
        var enemy = new Entity('Ant', 0, 0, 34, 26, 0, 2, 0, 100, 0, '', '', 'Ant Shot', -1, 100000000, 0, 0);
    `, g.context, { timeout: 1000 });
    assert.equal(g.run('enemy.statBlock.stats.attack'), 200000000);
    assert.equal(g.run('enemy.statBlock.stats.hp'), 1000000090);
    assert.ok(performance.now() - start < 1000);
});

test('dense chunks are sorted once and tolerate unloaded brains with no target', () => {
    const g = setup();
    g.run(`
        var sortCalls = 0;
        const originalSort = Array.prototype.sort;
        Array.prototype.sort = function(compare) { sortCalls++; return originalSort.call(this, compare); };
        var Chunk = class { constructor() { this.data = []; this.iron_data = []; this.objects = []; this.projectiles = []; } };
        function createObject(name, x, y, rot, color) { return { objName: name, pos: { x, y }, z: color }; }
        testMap.chunkBools = {};
        testMap.brains.push({ obj: null, target: null });
    `);
    g.handlers.GIVE_CHUNK({ x: 0, y: 0, data: [], iron_data: [], objects: Array.from({ length: 625 }, (_, i) => ({
        objName: 'BearTrap', pos: { x: 0, y: 625 - i }, color: i % 3,
    })) });
    const objects = g.context.testMap.chunks['0,0'].objects;
    assert.equal(objects.length, 625);
    assert.equal(g.run('sortCalls'), 1);
    for (let i = 1; i < objects.length; i++) {
        assert.ok(objects[i].z > objects[i - 1].z ||
            (objects[i].z === objects[i - 1].z && objects[i].pos.y >= objects[i - 1].pos.y));
    }
});

test('a selected bomb cannot crash or consume ammunition before the spawn chunk loads', () => {
    const g = setup();
    g.load('classes/objects.js');
    g.context.LEFT = 'left';
    g.run(`
        curPlayer = new Player(200, 200, undefined, 'test', 0, 0, 'Veteran');
        curPlayer.invBlock.addItem('Bomb', 3, false);
        var bomb = curPlayer.invBlock.items.Bomb;
        var initialBullets = bomb.bulletsLeft;
        bomb.use(300, 200, LEFT);
    `);
    assert.equal(g.run('bomb.amount'), 3);
    assert.equal(g.run('bomb.bulletsLeft'), g.run('initialBullets'));
    assert.equal(g.run('curPlayer.invBlock.useTimer'), 0);
    assert.equal(g.events.length, 0);
    const chunk = g.makeChunk();
    g.run('bomb.use(300, 200, LEFT); eventQueue.flushNow();');
    assert.equal(chunk.projectiles.length, 1);
    assert.equal(g.run('bomb.amount'), 2);
    assert.equal(g.events.filter(e => e.event === 'new_proj').length, 1);
});

for (const event of ['OLD_DATA', 'NEW_PLAYER', 'PLAYERS_SYNC', 'UDP_PLAYERS_SYNC']) {
    test(`${event} tolerates missing stats and legacy races without dropping valid players`, () => {
        const g = setup();
        const records = {
            missing: { id: 'missing', name: 'Missing', race: null, pos: { x: 0, y: 0 }, statBlock: { level: 9, stats: null } },
            partial: { id: 'partial', name: 'Partial', race: 99, pos: { x: 5, y: 5 }, statBlock: { race: 1, level: 5 } },
            fresh: { id: 'fresh', name: 'Fresh', race: 0, pos: { x: 10, y: 10 } },
            valid: { id: 'valid', name: 'Valid', race: 2, pos: { x: 20, y: 20 },
                statBlock: { level: 5, stats: { hp: 35, mhp: 210, attack: 12 } }, teamId: 'blue' },
        };
        if (event === 'NEW_PLAYER') {
            for (const record of Object.values(records)) g.handlers.NEW_PLAYER(record);
        } else if (event === 'UDP_PLAYERS_SYNC') {
            g.udpHandlers.PLAYERS_SYNC({ players: records });
        } else {
            g.handlers[event]({ players: records });
        }
        for (const id of Object.keys(records)) {
            assert.ok(Number.isFinite(g.context.players[id].statBlock.stats.hp), id);
            assert.equal(typeof g.context.players[id].pos.dist, 'function');
        }
        assert.equal(g.context.players.partial.race, 1);
        assert.equal(g.context.players.missing.race, 0);
        assert.equal(g.context.players.valid.statBlock.stats.hp, 35);
        assert.equal(g.context.players.valid.statBlock.stats.mhp, 210);
        assert.equal(g.context.players.valid.teamId, 'blue');
        g.handlers.YOUR_ID({ id: 'joined-id' });
        assert.equal(g.run('curID'), 'joined-id');
    });
}
