const test = require('node:test');
const assert = require('node:assert/strict');
const { createGameContext } = require('./helpers/gameContext.cjs');

function setup(hostname = 'muddygame.net', saved = null) {
    const g = createGameContext();
    g.context.location = { hostname };
    g.context.localStorage = { getItem: () => saved };
    g.load('mainMenu.js');
    return g;
}

test('hosted games do not add or probe a localhost server by default', () => {
    const g = setup();
    assert.deepEqual(JSON.parse(g.run('JSON.stringify(serverList.map(s=>s.ip))')), ['muddygame.net']);
});

test('local development retains its default localhost server', () => {
    const g = setup('127.0.0.1');
    assert.deepEqual(JSON.parse(g.run('JSON.stringify(serverList.map(s=>s.ip))')), ['muddygame.net', 'localhost']);
});

test('old built-in localhost entries are migrated while user-added servers survive', () => {
    const g = setup('muddygame.net', JSON.stringify([
        { ip: 'muddygame.net' }, { ip: 'localhost', name: 'Local Server' },
        { ip: 'localhost', name: 'Local Server', addedByUser: true },
        { ip: '127.0.0.1', name: 'My server' }, { ip: 'example.org' }, null,
    ]));
    assert.deepEqual(JSON.parse(g.run('JSON.stringify(serverList.map(s=>s.ip))')),
        ['muddygame.net', 'localhost', '127.0.0.1', 'example.org']);
});

test('invalid saved server lists fall back to a usable official server', () => {
    for (const saved of ['{bad JSON', 'false', '{}']) {
        assert.equal(setup('muddygame.net', saved).run('serverList[0].ip'), 'muddygame.net');
    }
});

test('unavailable servers and HTTP errors report Offline through the callback', async () => {
    for (const response of [() => Promise.reject(new TypeError('Failed to fetch')),
        () => Promise.resolve({ ok: false, status: 503 })]) {
        const g = setup();
        g.context.fetch = response;
        let result;
        g.context.callback = value => { result = value; };
        g.run("fetchServerStatus({ip:'example.org'},callback)");
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(result.status, 'Offline');
        assert.equal(result.playerCount, 0);
    }
});
