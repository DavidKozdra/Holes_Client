const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createGameContext, Vec } = require('./helpers/gameContext.cjs');

function setup() {
    const game = createGameContext({ files: ['classes/brain.js', 'diggingFunctions.js'] });
    const chunk = game.makeChunk();
    game.context.curPlayer = { id: 'a', name: 'Tester', pos: new Vec(304, 304) };
    const brain = game.run('new Brain(200, "aggressive")');
    brain.giveBody({ pos: new Vec(304, 304), hp: 100, mhp: 100, objName: 'Ant', size: { w: 32, h: 32 }, rot: 0, z: 2, id: '', direction: 'right' });
    brain._lastMoveEmit = 10000;
    return { ...game, brain, chunk };
}

test('movement points toward the target in all eight directions under degree mode', () => {
    for (const [dx, dy] of [[1,0], [0,1], [-1,0], [0,-1], [1,1], [-1,1], [-1,-1], [1,-1]]) {
        const { brain } = setup();
        brain.moveObjTowards(304 + dx * 100, 304 + dy * 100, 6);
        const scale = 6 / Math.hypot(dx, dy);
        assert.ok(Math.abs(brain.obj.pos.x - (304 + dx * scale)) < 1e-8);
        assert.ok(Math.abs(brain.obj.pos.y - (304 + dy * scale)) < 1e-8);
    }
});

test('smoothed chase momentum cannot cross an unbreakable wall', () => {
    const { brain, chunk, context } = setup();
    for (let y = 0; y < 50; y++) for (let x = 10; x < 50; x++) chunk.data[x + y * 50] = -1;
    brain.obj.pos.x = 318;
    brain.state = 'Chasing';
    brain._velocity = Vec.fromAngle(0).setMag(6);
    context.deltaTime = 1000 / 60;
    brain.moveObjTowards(700, 304, 6);
    assert.ok(brain.obj.pos.x < 320);
    assert.equal(brain._isSolidAt(brain.obj.pos.x, brain.obj.pos.y), false);
});

test('movement cannot enter a placed wall', () => {
    const { brain, chunk } = setup();
    chunk.objects.push({ objName: 'Wall', z: 2, pos: new Vec(336,304), size: { w: 32, h: 32 } });
    brain.obj.pos.x = 311;
    brain.state = 'Chasing';
    brain._velocity = Vec.fromAngle(0).setMag(6);
    brain.moveObjTowards(700,304,6);
    assert.equal(brain._isBlockedByObject(brain.obj.pos.x, brain.obj.pos.y), false);
});

test('digging down uses radians independently of p5 degree headings', () => {
    const { brain, chunk } = setup();
    brain.target = new Vec(304,500);
    chunk.data[9 + 10 * 50] = 1.3;
    assert.equal(brain.target.copy().sub(brain.obj.pos).heading(), 90);
    brain._digOut();
    assert.ok(Math.abs(chunk.data[9 + 10 * 50] - 0.6) < 1e-8);
});

for (const state of ['Space', 'Flee']) {
    test(`${state} digs the blocked escape direction instead of toward the opponent`, () => {
        const { brain, chunk } = setup();
        brain.state = state;
        brain.obj.pos.x = 318;
        brain.target = new Vec(260,304);
        brain.targetEntity = { pos: new Vec(260,304), hp: 100 };
        brain._retreatTarget = new Vec(424,304);
        brain._lastPos = brain.obj.pos.copy();
        brain._stuckFrames = 19;
        chunk.data.fill(1.3);
        for(let x = 0; x < 10; x++) chunk.data[x + 9 * 50] = 0;
        brain.update();
        assert.ok(chunk.data[10 + 9 * 50] < 1.3);
        assert.ok(brain._moveTarget.x > brain.obj.pos.x);
    });
}

test('iron-only digging clears iron and queues its server update', () => {
    const { brain, chunk, context, events } = setup();
    const index = 9 + 9 * 50;
    chunk.iron_data[index] = 1.3;
    assert.equal(brain._digTileAt(304,304,0.7), true);
    assert.ok(Math.abs(chunk.iron_data[index] - 0.6) < 1e-8);
    assert.ok(context._predictedIronNodes[`0,0:${index}`]);
    context._flushNodeUpdates();
    assert.equal(events.length, 1);
    assert.equal(events[0].event, 'update_iron_node');
    assert.equal(events[0].data.index, index);
});

test('bedrock is never mined even when it has an iron layer', () => {
    const { brain, chunk, events, context } = setup();
    const index = 9 + 9 * 50;
    chunk.data[index] = -1;
    chunk.iron_data[index] = 1.3;
    assert.equal(brain._digTileAt(304,304,0.7), false);
    context._flushNodeUpdates();
    assert.equal(chunk.data[index], -1);
    assert.equal(chunk.iron_data[index], 1.3);
    assert.equal(events.length, 0);
});

test('server echoes do not apply AI dirt or iron digging twice', () => {
    const game = setup();
    const { brain, chunk, context, run, handlers } = game;
    const source = fs.readFileSync(path.join(__dirname, '../game/socket.js'), 'utf8');
    const start = source.indexOf('    socket.on("UPDATE_NODE", (data) => {');
    const end = source.indexOf('    socket.on("UPDATE_NODES", (data) => {', start);
    assert.ok(start >= 0 && end > start);
    run(source.slice(start, end));
    const index = 9 + 9 * 50;
    chunk.data[index] = chunk.iron_data[index] = 1.3;
    brain._digTileAt(304,304,0.7);
    handlers.UPDATE_NODE({chunkPos:'0,0',index,amt:0.7});
    handlers.UPDATE_IRON_NODE({chunkPos:'0,0',index,amt:0.7});
    assert.ok(Math.abs(chunk.data[index] - 0.6) < 1e-8);
    assert.ok(Math.abs(chunk.iron_data[index] - 0.6) < 1e-8);
    assert.equal(context._predictedNodes[`0,0:${index}`], undefined);
    assert.equal(context._predictedIronNodes[`0,0:${index}`], undefined);
});

test('digging only perpendicular neighbors still observes its cooldown', () => {
    const { brain, chunk } = setup();
    brain.target = new Vec(500,304);
    const index = 10 + 10 * 50;
    chunk.data[index] = 1.3;
    brain._digOut();
    const remaining = chunk.data[index];
    brain._digOut();
    assert.ok(remaining < 1.3);
    assert.equal(chunk.data[index], remaining);
});

test('blocked retreat eventually returns to chasing even with a nearby opponent', () => {
    const { brain } = setup();
    brain.state = 'Space';
    brain.targetEntity = { pos: new Vec(344,304), hp: 100 };
    brain.moveObjTowards = () => {};
    for(let i = 0; i < 61 && brain.state === 'Space'; i++) { brain.stateTimer++; brain._updateSpace(); }
    assert.equal(brain.state, 'Chasing');
});

test('movement packets carry position and heading without resending health', () => {
    const { brain, events, setNow } = setup();
    setNow(10200);
    brain.moveObjTowards(500,304,6);
    const packet = events.find(e => e.event === 'update_obj').data;
    assert.equal(packet.update_name, 'pos');
    assert.equal(packet.brainID, brain.id);
    assert.equal(packet.pos.x, brain.obj.pos.x);
    assert.equal(packet.rot, brain.obj.rot);
});

test('equidistant clients elect a single owner and ignore dead players', () => {
    const { context, run, brain } = setup();
    context.brain = brain;
    context.curPlayer = { id:'b', pos:new Vec(204,304) };
    context.players = { a:{ id:'a', pos:new Vec(404,304) } };
    assert.equal(run('_shouldOwnBrain(brain)'), false);
    context.curPlayer.id = 'a';
    context.players = { b:{id:'b',pos:new Vec(404,304)} };
    run('_brainOwnership.clear()');
    assert.equal(run('_shouldOwnBrain(brain)'), true);
    context.players.b.pos = new Vec(304,304);
    context.players.b.statBlock = {stats:{hp:0}};
    run('_brainOwnership.clear()');
    assert.equal(run('_shouldOwnBrain(brain)'), true);
});
