const test = require('node:test');
const assert = require('node:assert/strict');
const { createGameContext } = require('./helpers/gameContext.cjs');

function setupNetwork({ projectiles = false } = {}) {
    const files = projectiles ? ['classes/flightPath.js', 'classes/projectiles.js', 'socket.js'] : ['socket.js'];
    const game = createGameContext({ files });
    const udpHandlers = {};
    game.context.socket = {
        on: (event, fn) => game.handlers[event] = fn,
        emit: (event, data) => game.events.push({ event, data }),
    };
    game.context.udpTransport = { on: (event, fn) => udpHandlers[event] = fn, isReady: () => false };
    game.context.addEventListener = () => {};
    game.run('socketSetup()');
    return { ...game, udpHandlers };
}

test('different enemies of the same species each send their latest movement', () => {
    const game = setupNetwork();
    game.run(`
        eventQueue.enqueue('update_obj', {cx:0,cy:0,objName:'Hostile Gnome',id:'',brainID:41,update_name:'pos',update_value:{x:100,y:100}});
        eventQueue.enqueue('update_obj', {cx:0,cy:0,objName:'Hostile Gnome',id:'',brainID:42,update_name:'pos',update_value:{x:300,y:100}});
        eventQueue.enqueue('update_obj', {cx:0,cy:0,objName:'Hostile Gnome',id:'',brainID:41,update_name:'pos',update_value:{x:110,y:100}});
        eventQueue.flushNow();
    `);
    const updates = game.events.filter(e => e.event === 'update_obj');
    assert.equal(updates.length, 2);
    assert.equal(updates.find(e => e.data.brainID === 41).data.update_value.x, 110);
    assert.equal(updates.find(e => e.data.brainID === 42).data.update_value.x, 300);
});

test('queued terrain deltas preserve chunk identity and accumulate repeated digs', () => {
    const game = setupNetwork();
    game.run(`
        eventQueue.enqueue('update_node', {chunkPos:'0,0',index:51,amt:0.2});
        eventQueue.enqueue('update_node', {chunkPos:'1,0',index:51,amt:0.4});
        eventQueue.enqueue('update_node', {chunkPos:'0,0',index:51,amt:0.3});
        eventQueue.enqueue('update_iron_node', {chunkPos:'0,0',index:51,amt:0.1});
        eventQueue.enqueue('update_iron_node', {chunkPos:'0,0',index:51,amt:0.2});
        eventQueue.flushNow();
    `);
    assert.equal(game.events.length, 3);
    const nodes = game.events.filter(e => e.event === 'update_node');
    assert.equal(nodes.find(e => e.data.chunkPos === '0,0').data.amt, 0.5);
    assert.equal(nodes.find(e => e.data.chunkPos === '1,0').data.amt, 0.4);
    assert.ok(Math.abs(game.events.find(e => e.event === 'update_iron_node').data.amt - 0.3) < 1e-10);
});

for (const transport of ['socket', 'udp']) {
    test(`${transport} wander replies preserve combat and active travel targets`, () => {
        const game = setupNetwork();
        const handler = transport === 'socket' ? game.handlers.WANDER_TARGET : game.udpHandlers.WANDER_TARGET;
        const brain = { id: 42, obj: { pos: new game.Vec(100, 100) }, target: new game.Vec(200, 100) };
        game.context.testMap.brains.push(brain);
        const reply = { id: 42, target: { x: 900, y: 900 } };
        for (const state of ['Chasing', 'Space', 'Flee', 'Alert', 'Wander']) {
            brain.state = state;
            handler(reply);
            assert.equal(brain.target.x, 200, state);
        }
        brain.target = new game.Vec(110, 100);
        handler(reply);
        assert.equal(brain.target.x, 900);
        brain.state = 'Idle';
        brain.target = null;
        handler({ id: 42, target: { x: 120, y: 100 } });
        assert.equal(brain.target.x, 120);
    });
}

test('replicated enemy movement retains vector methods and facing; stale damage does not move it', () => {
    const game = setupNetwork();
    const chunk = game.makeChunk();
    const enemy = { objName: 'Hostile Gnome', brainID: 42, z: 2, hp: 120, rot: 0, direction: 'right', pos: new game.Vec(100, 100) };
    chunk.objects.push(enemy);
    const position = enemy.pos;
    game.handlers.UPDATE_OBJ({ cx: 0, cy: 0, brainID: 42, z: 2, update_name: 'pos',
        update_value: { x: 250, y: 100 }, pos: { x: 250, y: 100 }, rot: Math.PI / 2 });
    assert.equal(enemy.pos, position);
    assert.equal(enemy.pos.dist(new game.Vec(250, 100)), 0);
    assert.equal(enemy.rot, Math.PI / 2);
    assert.equal(enemy.direction, 'down');
    game.handlers.UPDATE_OBJ({ cx: 0, cy: 0, brainID: 42, z: 2, update_name: 'hp', update_value: 100,
        pos: { x: 100, y: 100 }, rot: 0 });
    assert.equal(enemy.hp, 100);
    assert.equal(enemy.pos.x, 250);
    assert.equal(enemy.rot, Math.PI / 2);
});

function projectileFixture(game) {
    game.run(`
        var original = createProjectile('Gnome Shot', 'brain:42', 0, 100, 100, 0);
        original.ownerBrainID = 42;
        original.ownerTeamId = 'red';
        original.ownerRace = 0;
        original.ownerObjName = 'Hostile Gnome';
        original.flightPath.p = 0.2;
        original.pos = original.flightPath.calc(original.flightPath.p);
        original.lifespan = 3;
        original.damage = 17;
    `);
    return JSON.parse(game.run('JSON.stringify(original)'));
}

for (const transport of ['socket', 'udp', 'chunk']) {
    test(`${transport} projectile reconstruction preserves shooter identity and flight progress`, () => {
        const game = setupNetwork({ projectiles: true });
        const chunk = game.makeChunk();
        const data = projectileFixture(game);
        if (transport === 'chunk') {
            game.context.Chunk = class {
                constructor() { this.data = []; this.iron_data = []; this.objects = []; this.projectiles = []; }
            };
            game.context.testMap.chunkBools = {};
            game.handlers.GIVE_CHUNK({ x: 0, y: 0, data: {}, iron_data: {}, objects: [], projectiles: [data] });
        } else {
            const handler = transport === 'socket' ? game.handlers.NEW_PROJECTILE : game.udpHandlers.NEW_PROJECTILE;
            handler(data);
        }
        const restored = game.context.testMap.chunks['0,0'].projectiles[0];
        assert.equal(restored.ownerBrainID, 42);
        assert.equal(restored.ownerTeamId, 'red');
        assert.equal(restored.ownerRace, 0);
        assert.equal(restored.ownerObjName, 'Hostile Gnome');
        assert.equal(restored.id, data.id);
        assert.equal(restored.lifespan, 3);
        assert.equal(restored.damage, 17);
        assert.equal(restored.flightPath.p, 0.2);
        assert.equal(restored.flightPath.s.x, 100);
        assert.equal(restored.flightPath.calc(0.2).x, data.pos.x);
        assert.equal(typeof restored.flightPath.update, 'function');
        assert.equal(typeof restored.flightPath.s.copy, 'function');
        assert.equal(restored.ownerEntity, null);
    });
}

test('received AI shot cannot damage its shooter when the local owner reference is unavailable', () => {
    const game = setupNetwork({ projectiles: true });
    const chunk = game.makeChunk();
    const shooter = { objName: 'Hostile Gnome', ownerName: 'Server', brainID: 42, hp: 120,
        z: 2, pos: new game.Vec(100, 100), size: { w: 66, h: 88 } };
    chunk.objects.push(shooter);
    game.context.curPlayer = { id: 'player', name: 'User', color: 0, pos: new game.Vec(1000, 1000) };
    const data = projectileFixture(game);
    game.handlers.NEW_PROJECTILE(data);
    const proj = chunk.projectiles[0];
    assert.equal(proj.ownerEntity, null);
    proj.checkCollision();
    assert.equal(shooter.hp, 120);
    assert.equal(proj.deleteTag, false);
});
