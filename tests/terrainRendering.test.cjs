const test = require('node:test');
const assert = require('node:assert/strict');
const { createGameContext, Vec } = require('./helpers/gameContext.cjs');

function setup() {
    const game = createGameContext({ files: ['classes/map.js'] });
    Object.assign(game.context, {
        width:1280, height:720, Debuging:false, dirtFloorImg:{}, chunkDirtImg:{}, chunkIronImg:{},
        camera:{pos:new Vec(800,800)},
        curPlayer:{pos:new Vec(800,800),invBlock:{hotbar:[''],selectedHotBar:0}},
        lerp:(a,b,n)=>a+(b-a)*n,
    });
    for (const name of ['push','pop','beginClip','endClip','image','fill','rect','beginShape','endShape','vertex']) game.context[name]=()=>{};
    game.run('testMap = new Map(); var cells=0; const state=getState; getState=(...args)=>{cells++;return state(...args);}');
    for(let y=-1;y<=1;y++) for(let x=-1;x<=1;x++) {
        const c=game.run(`new Chunk(${x},${y})`);
        c.data=Array(2500).fill(1); c.iron_data=Array(2500).fill(0);
        game.context.testMap.chunks[`${x},${y}`]=c;
        game.context.testMap.chunkBools[`${x},${y}`]=true;
    }
    return game;
}

test('terrain work scales with viewport tile count, not the nine loaded chunks', () => {
    const game=setup();
    game.context.testMap.render();
    assert.equal(game.run('cells'),2184);
    game.context.width=320; game.context.height=240;
    game.run('cells=0'); game.context.testMap.render();
    assert.equal(game.run('cells'),240);
});

test('offscreen chunks still render overhanging sprites and effects in their original order', () => {
    const {context}=setup();
    const chunk=context.testMap.chunks['-1,-1'];
    const calls=[];
    chunk.objects=[{z:1,render:()=>calls.push('under')},{z:2,render:()=>calls.push('over')}];
    chunk.projectiles=[{render:()=>calls.push('projectile')}];
    chunk.explosions=[{render:()=>calls.push('explosion')}];
    chunk.floatingTexts=[{render:()=>calls.push('text')}];
    chunk.renderTerrain=()=>calls.push('terrain');
    chunk.render();
    assert.deepEqual(calls,['under','projectile','explosion','text','terrain','over']);
});

test('camera movement across negative and positive chunk boundaries visits visible terrain', () => {
    const game=setup();
    for(const x of [-1,0,1599,1600]) {
        game.context.camera.pos.x=x;
        game.context.curPlayer.pos.x=x;
        game.run('cells=0'); game.context.testMap.render();
        assert.ok(game.run('cells')>0);
        assert.ok(game.run('cells')<3000);
    }
});
