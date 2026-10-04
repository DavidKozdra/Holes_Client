const test = require('node:test');
const assert = require('node:assert/strict');
const { createGameContext } = require('./helpers/gameContext.cjs');

function combatContext() {
    const game = createGameContext({ files: [
        'classes/flightPath.js', 'classes/projectiles.js', 'classes/statblock.js',
        'classes/brain.js', 'classes/objects.js',
    ] });
    game.makeChunk();
    game.run(`curPlayer = {
        id:'observer', name:'Observer', pos:createVector(700,700), color:1,
        statBlock:{stats:{hp:100},takeDamage:damage=>damage}, vel:createVector(0,0)
    };`);
    return game;
}

test('created NPCs can acquire a hostile NPC without a player candidate', () => {
    const game = combatContext();
    game.run(`
        curPlayer = null;
        const ant = createObject('Ant',100,100,0,0,'','Server',11);
        const gnome = createObject('Hostile Gnome',200,100,0,0,'','Server',22);
        testMap.chunks['0,0'].objects.push(ant,gnome);
        const brain = testMap.brains.find(b => b.id === 11);
        globalThis.result = { antType:ant.type, gnomeType:gnome.type, found:brain.findTarget(), target:brain.targetEntity };
    `);
    assert.equal(game.context.result.antType, 'Entity');
    assert.equal(game.context.result.gnomeType, 'Entity');
    assert.equal(game.context.result.found, true);
    assert.equal(game.context.result.target.objName, 'Hostile Gnome');
});

test('melee hitbox matches degree angles at entry, wraparound, and after sweeping', () => {
    const game = combatContext();
    game.run(`
        const slash = createProjectile('Ant Slash','Ant',0,100,100,0);
        const targetAt = angle => createVector(100+cos(angle)*60,100+sin(angle)*60);
        globalThis.result = {
            inside:slash.isPointInSwingArc(targetAt(20),30),
            behind:slash.isPointInSwingArc(targetAt(170),30)
        };
        slash.flightPath.a=179;
        result.wraparound=slash.isPointInSwingArc(targetAt(-179),30);
        slash.flightPath.a=0;
        slash.lifespan=slash.initialLifespan/2;
        result.sweptInside=slash.isPointInSwingArc(targetAt(92),30);
        result.sweptBehind=slash.isPointInSwingArc(targetAt(170),30);
    `);
    assert.equal(game.context.result.inside, true);
    assert.equal(game.context.result.behind, false);
    assert.equal(game.context.result.wraparound, true);
    assert.equal(game.context.result.sweptInside, true);
    assert.equal(game.context.result.sweptBehind, false);
});

test('received ranged shots skip the shooter by brain identity but hit another NPC', () => {
    const game = combatContext();
    game.run(`
        const shooter=createObject('Hostile Gnome',100,100,0,0,'','Server',0);
        const victim=createObject('Hostile Gnome',150,100,0,0,'','Server',22);
        testMap.chunks['0,0'].objects.push(shooter,victim);
        const sent=createProjectile('Gnome Shot','brain:0',0,100,100,0,shooter);
        const payload=JSON.parse(JSON.stringify(sent));
        const received=createProjectile(payload.name,payload.ownerName,payload.color,payload.pos.x,payload.pos.y,payload.flightPath.a);
        received.ownerBrainID=payload.ownerBrainID;
        for(let i=0;i<3 && !received.deleteTag;i++) received.update();
        globalThis.result={shooterHP:shooter.hp,victimHP:victim.hp,deleted:received.deleteTag,ownerRef:received.ownerEntity,brainID:received.ownerBrainID};
    `);
    assert.equal(game.context.result.ownerRef, null);
    assert.equal(game.context.result.brainID, 0);
    assert.equal(game.context.result.shooterHP, 120);
    assert.equal(game.context.result.victimHP, 105);
    assert.equal(game.context.result.deleted, true);
    const damage = game.events.find(e => e.event === 'update_obj' && e.data.update_name === 'hp');
    assert.equal(damage.data.brainID, 22);
});

test('melee self-immunity survives body replacement and brain ID zero', () => {
    const game = combatContext();
    game.run(`
        const replacedBody=createObject('Ant',100,100,0,0,'','Server',0);
        testMap.chunks['0,0'].objects.push(replacedBody);
        defineMeleeProjectile('Wide Test Slash',0,100,0,90,10,0,0.5,false);
        const swing=createProjectile('Wide Test Slash','brain:0',0,100,100,0);
        swing.ownerBrainID='0';
        swing.checkCollision();
        globalThis.result={hp:replacedBody.hp};
    `);
    assert.equal(game.context.result.hp, 100);
    assert.equal(game.events.some(e => e.event === 'update_obj'), false);
});

test('projectile pooling clears shooter metadata before reuse', () => {
    const game = combatContext();
    game.run(`
        const shooter=createObject('Hostile Gnome',100,100,0,0,'','Server',22);
        shooter.teamId='red';
        const old=createProjectile('Gnome Shot','brain:22',0,100,100,0,shooter);
        projectilePool.release(old);
        const reused=createProjectile('Arrow','Observer',1,100,100,0);
        globalThis.result={sameObject:old===reused,ownerBrainID:reused.ownerBrainID,ownerTeamId:reused.ownerTeamId,ownerRace:reused.ownerRace,ownerObjName:reused.ownerObjName,ownerEntity:reused.ownerEntity};
    `);
    assert.equal(game.context.result.sameObject, true);
    for (const field of ['ownerBrainID','ownerTeamId','ownerRace','ownerObjName','ownerEntity']) {
        assert.equal(game.context.result[field], null);
    }
});

test('chunk migration preserves shooter identity, trajectory, damage, and remaining lifetime', () => {
    const game = combatContext();
    game.makeChunk(1, 0);
    game.run(`
        const shooter=createObject('Hostile Gnome',1598,100,0,0,'','Server',22);
        shooter.teamId='red';
        const shot=createProjectile('Gnome Shot','brain:22',0,1598,100,0,shooter);
        const originalPath=shot.flightPath;
        shot.id=1234; shot.lifespan=0.75; shot.damage=99; shot.overlayImgIndex=7;
        shot.update();
        const migrated=testMap.chunks['1,0'].projectiles[0];
        globalThis.result={id:migrated.id,life:migrated.lifespan,initialLife:migrated.initialLifespan,
            brainID:migrated.ownerBrainID,teamId:migrated.ownerTeamId,owner:migrated.ownerEntity,
            pathPreserved:migrated.flightPath===originalPath,originX:migrated.flightPath.origin.x,
            progress:migrated.flightPath.p,damage:migrated.damage,overlay:migrated.overlayImgIndex,
            oldDeleted:shot.deleteTag,chunkX:migrated.cPos.x};
    `);
    const result = game.context.result;
    assert.equal(result.id, 1234);
    assert.ok(Math.abs(result.life - (0.75 - 1/60)) < 1e-9);
    assert.equal(result.initialLife, 8);
    assert.equal(result.brainID, 22);
    assert.equal(result.teamId, 'red');
    assert.equal(result.owner.brainID, 22);
    assert.equal(result.pathPreserved, true);
    assert.equal(result.originX, 1598);
    assert.ok(result.progress > 0);
    assert.equal(result.damage, 99);
    assert.equal(result.overlay, 7);
    assert.equal(result.oldDeleted, true);
    assert.equal(result.chunkX, 1);
});

test('stable shooter identity grants XP on only the owning client', () => {
    const game = combatContext();
    game.run(`
        const shooter=createObject('Hostile Gnome',100,100,0,0,'','Server',0);
        const shot=createProjectile('Gnome Shot','brain:0',0,100,100,0);
        shot.ownerBrainID=0;
        players={other:{name:'Other',pos:createVector(100,100)}};
        grantEntityCombatXP(shot);
    `);
    assert.equal(game.events.some(e => e.event === 'entity_combat_xp'), false);
    game.setNow(11000);
    game.run(`curPlayer.pos=createVector(100,100); players={}; grantEntityCombatXP(shot);`);
    const xp = game.events.filter(e => e.event === 'entity_combat_xp');
    assert.equal(xp.length, 1);
    assert.equal(xp[0].data.brainID, 0);
    assert.equal(xp[0].data.cx, 0);
});
