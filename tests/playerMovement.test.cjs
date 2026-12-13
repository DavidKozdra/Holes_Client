const test = require('node:test');
const assert = require('node:assert/strict');
const { createGameContext, Vec } = require('./helpers/gameContext.cjs');

function setup() {
    const game = createGameContext({ files: ['classes/player.js'] });
    game.context.StatBlock = class { constructor() { this.stats = { runningSpeed: 1 }; } };
    game.context.InvBlock = class {};
    game.context.constrain = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
    game.makeChunk();
    const player = game.run('new Player(304,304,100,"self",0,0,"Test")');
    player.vel.set = function(x, y) { this.x = x; this.y = y; };
    game.context.curPlayer = player;
    player.holding.d = true;
    return { ...game, player };
}

test('one second of movement has the same distance at 20/30/60/120 FPS', () => {
    for (const dash of [false, true]) {
        const distances = [20, 30, 60, 120].map(fps => {
            const { player, context } = setup();
            player.isDashing = dash;
            context.deltaTime = 1000 / fps;
            for (let i = 0; i < fps; i++) player.update();
            return player.pos.x - 304;
        });
        for (const distance of distances) assert.ok(Math.abs(distance - distances[0]) < 1e-8);
        assert.ok(Math.abs(distances[2] - 84.175084175 * (dash ? 2.5 : 1)) < 1e-7);
    }
});

test('diagonal, opposite inputs, and jittered frame intervals preserve movement', () => {
    const { player, context } = setup();
    player.holding.s = true;
    for (let i = 0; i < 20; i++) {
        context.deltaTime = 10; player.update();
        context.deltaTime = 40; player.update();
    }
    assert.ok(Math.abs(player.pos.x - player.pos.y) < 1e-9);
    assert.ok(Math.abs(player.pos.x - 304 - 84.175084175) < 1e-7);
    const before = player.pos.copy();
    player.holding.a = player.holding.w = true;
    player.update();
    assert.equal(player.pos.dist(before), 0);
});

test('terrain, placed objects, and missing chunks still block movement during stalls', () => {
    for (const obstacle of ['terrain', 'object', 'missing']) {
        const { player, context } = setup();
        context.deltaTime = 1000;
        player.isDashing = true;
        const chunk = context.testMap.chunks['0,0'];
        if (obstacle === 'terrain') {
            for (let y = 0; y < 50; y++) chunk.data[10 + y * 50] = -1;
        } else if (obstacle === 'object') {
            chunk.objects.push({ objName: 'Wall', z: 2, pos: new Vec(336,304), size: {w:32,h:32} });
        } else {
            player.pos.x = 1590;
        }
        player.update();
        assert.ok(player.pos.x < (obstacle === 'missing' ? 1600 : 320));
    }
});

test('long stalls and extreme speeds have bounded collision work without long collision steps', () => {
    const { player, context } = setup();
    context.deltaTime = 1000;
    let probes = 0;
    player.collidesAt = pos => { probes++; assert.ok(Math.abs(pos.x - player.pos.x) <= 8); return false; };
    player.update();
    assert.ok(player.pos.x - 304 <= 8.5);
    assert.ok(probes <= 2);
    player.statBlock.stats.runningSpeed = 1e9;
    probes = 0;
    player.update();
    assert.ok(probes <= 32);
    context.deltaTime = NaN;
    const before = player.pos.copy();
    player.update();
    assert.equal(player.pos.dist(before), 0);
});
