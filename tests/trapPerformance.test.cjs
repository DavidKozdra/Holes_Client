const test = require('node:test');
const assert = require('node:assert/strict');
const { createGameContext } = require('./helpers/gameContext.cjs');

function setup() {
    const game = createGameContext({ files: [
        'classes/map.js', 'classes/flightPath.js', 'classes/projectiles.js',
        'classes/statblock.js', 'classes/objects.js',
    ] });
    game.run(`
        testMap = new Map();
        curPlayer = {name:'Player',id:'player',pos:createVector(800,800),color:0,holding:{},
            statBlock:{stats:{hp:100},takeDamage(damage){this.stats.hp-=damage;}}};
        function loadedChunk(x,y) {
            const chunk = new Chunk(x,y);
            testMap.chunks[getChunkKey(x,y)] = chunk;
            testMap.chunkBools[getChunkKey(x,y)] = true;
            return chunk;
        }
    `);
    return game;
}

test('1,875 world-edge traps inspect each chunk object list once per tick', () => {
    const g = setup();
    g.run(`
        var eligibilityReads = 0;
        for (let cx=-1;cx<=1;cx++) {
            const chunk = loadedChunk(cx,-1);
            for(let x=0;x<50;x+=2) for(let y=0;y<50;y+=2) {
                const trap = createObject('BearTrap',(cx*50+x)*32,(-50+y)*32,0,0,'','');
                Object.defineProperty(trap,'type',{get(){eligibilityReads++;return 'Trap';}});
                chunk.objects.push(trap);
            }
        }
        testMap.update();
    `);
    assert.equal(g.run('eligibilityReads'), 1875);
    assert.equal(g.run('curPlayer.statBlock.stats.hp'), 100);
    assert.equal(g.events.filter(e => e.event === 'delete_obj').length, 0);
    g.run('eligibilityReads=0; testMap.update();');
    assert.equal(g.run('eligibilityReads'), 1875);
});

test('nearby targets match the original tile ordering across negative chunk boundaries', () => {
    const g = setup();
    g.run(`
        loadedChunk(-1,-1); loadedChunk(0,-1); loadedChunk(-1,0); loadedChunk(0,0);
        var expected = [];
        var query = createVector(-2,-2);
        for(let x=-100;x<=100;x+=17) for(let y=-100;y<=100;y+=19) {
            const object={type:'Placeable',pos:createVector(x,y)};
            const cp=testMap.globalToChunk(x,y);
            testMap.chunks[cp.key].objects.push(object);
        }
        const tx=floor(query.x/32),ty=floor(query.y/32);
        for(let ox=-5;ox<=5;ox++) for(let oy=-5;oy<=5;oy++) {
            const cp=testMap.globalToChunk((tx+ox)*32,(ty+oy)*32);
            for(const obj of testMap.chunks[cp.key]?.objects||[]) {
                if(obj.type==='Placeable'&&floor(obj.pos.x/32)===tx+ox&&floor(obj.pos.y/32)===ty+oy&&obj.pos.dist(query)<50) expected.push(obj);
            }
        }
        var actual=testMap.getTrapTargets(query,50);
    `);
    assert.deepEqual(g.run('actual'), g.run('expected'));
});

test('trap damage still prefers the player and triggers only once', () => {
    const g = setup();
    g.run(`
        var chunk=loadedChunk(0,0);
        curPlayer.pos=createVector(200,200);
        var trap=createObject('BearTrap',210,200,0,0,'','');
        var wall=createObject('Wall',210,200,0,0,'','');
        chunk.objects.push(wall,trap);
        trap.update();trap.update();
    `);
    assert.equal(g.run('curPlayer.statBlock.stats.hp'), 85);
    assert.equal(g.run('wall.hp'), 200);
    assert.equal(g.run('trap.deleteTag'), true);
    assert.equal(g.events.filter(e => e.event === 'delete_obj').length, 1);
});

test('owner, color immunity, and exact trigger radius remain unchanged', () => {
    for (const fixture of [
        "trap.ownerName='Player'",
        'trap.color=curPlayer.color=2',
        'curPlayer.pos=createVector(250,200)',
    ]) {
        const g = setup();
        g.run(`loadedChunk(0,0);curPlayer.pos=createVector(200,200);var trap=createObject('BearTrap',200,200,0,0,'','');${fixture};trap.update();`);
        assert.equal(g.run('curPlayer.statBlock.stats.hp'), 100);
        assert.equal(g.run('trap.deleteTag'), false);
    }
});

test('candidate caches refresh every tick and skip removed objects', () => {
    const g = setup();
    g.run(`
        var chunk=loadedChunk(0,0);
        var query=createVector(200,200);
        testMap.getTrapTargets(query,50);
        var wall=createObject('Wall',200,200,0,0,'','');
        chunk.objects.push(wall);
        testMap.update();
    `);
    assert.equal(g.run('testMap.getTrapTargets(query,50).length'), 1);
    g.run('wall.deleteTag=true');
    assert.equal(g.run('testMap.getTrapTargets(query,50).length'), 0);
});
