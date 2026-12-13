const test = require('node:test');
const assert = require('node:assert/strict');
const { createGameContext } = require('./helpers/gameContext.cjs');

function setup() {
    const game=createGameContext();
    const listeners=new Set();
    let toggles=0, display='none';
    const panel={style:()=>display,show(){display='block';toggles++;},hide(){display='none';toggles++;}};
    Object.assign(game.context,{
        localStorage:{getItem:()=>null},updateMoveHotbarDOM(){},
        document:{activeElement:{matches:()=>false,isContentEditable:false}},
        addEventListener:(event,fn)=>{if(event==='keydown')listeners.add(fn);},
        width:1280,height:720,isMobileDevice:false,gameState:'playing',
    });
    game.load('ui.js');
    // Keep the real setupUI and renderPlayerCardUI; only unrelated UI builders
    // are stubbed so the actual listener-registration path is exercised.
    const builders=['defineSpaceBarUI','defineInvUI','definePauseUI','defineBuildUI','togglePlayerStatusTable','defineTeamPickUI','defineSwapInvUI','defineCraftingUI','defineDeathUI','defineTutorialUI','defineKeyBindingUI','defineSignUI','defineStatsPanel','defineRacePortrait','setupRaceSelectionUI'];
    for(const name of builders) game.context[name]=()=>{};
    const element={id(){},style(){},padding(){},mousePressed(){},hide(){},position(){}};
    Object.assign(game.context,{createButton:()=>element,createDiv:()=>element,deathDiv:element,
        statsPanel:panel,curPlayer:{},updateStatsPanel(){}});
    return {...game,listeners,press:e=>{for(const listener of listeners)listener(e);},toggles:()=>toggles};
}

test('repeated setup and 36,000 frames leave one handler and one toggle per V press', () => {
    const game=setup();
    game.context.setupUI(); game.context.setupUI();
    for(let i=0;i<36000;i++) game.context.renderPlayerCardUI();
    assert.equal(game.listeners.size,1);
    game.press({key:'v'}); assert.equal(game.toggles(),1);
    game.press({key:'V'}); assert.equal(game.toggles(),2);
});

test('typing, repeat events, unrelated keys, and the menu do not toggle the stats panel', () => {
    const game=setup(); game.context.setupUI();
    game.press({key:'w'}); game.press({key:'v',repeat:true});
    game.context.document.activeElement.matches=()=>true;
    game.press({key:'v'});
    game.context.document.activeElement.matches=()=>false;
    game.context.document.activeElement.isContentEditable=true;
    game.press({key:'v'});
    game.context.document.activeElement.isContentEditable=false;
    game.context.gameState='initial'; game.press({key:'v'});
    assert.equal(game.toggles(),0);
});
